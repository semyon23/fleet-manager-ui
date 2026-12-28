<script setup>
import { computed, ref, reactive, shallowRef, watch } from 'vue'
import { NButton, NInput, NSelect, NModal, NPopconfirm, useMessage } from 'naive-ui'
import { getBaseUrl, getMockMode } from '../../api/client'
import { getMap } from '../../api/maps'
import { createMission } from '../../api/missions'
import { useMapsStore } from '../../stores/maps'
import { useRobotsStore } from '../../stores/robots'
import { PRIORITIES, missionDraft, toCreateRequest, stepErrors } from '../../lib/missions'
import { routeNetwork } from '../../lib/editor/routeCheck'
import StepActions from './StepActions.vue'

const props = defineProps({ source: Object })
const emit = defineEmits(['close', 'created'])
const maps = useMapsStore()
const robots = useRobotsStore()
const msg = useMessage()
const form = reactive(missionDraft(props.source, maps.maps[0]?.id))
const priorities = Object.entries(PRIORITIES).map(([value, p]) => ({ value, label: p.label }))
const mapOptions = computed(() => maps.maps.map(m => ({ label: m.name, value: m.id })))
const robotOptions = computed(() => robots.robots.filter(r => r.mapId === form.mapId && r.lifecycle === 'ACTIVE')
  .map(r => ({ label: r.id, value: r.id })))
const nodes = shallowRef([])
const loading = ref(false)
const mapError = ref('')
const error = ref('')
const fields = ref({})
const editing = ref(null)
const sending = ref(false)
const retry = shallowRef(null)
const attemptKey = 'fm.mission.pending.' + (getMockMode() ? 'mock' : getBaseUrl())
const createdAt = new Date()
const payload = computed(() => toCreateRequest(form, createdAt))

// Keep the exact accepted-or-unknown request across a lost response and a reload.
function remember(body) {
  if (!body) retry.value = null
  try {
    if (body) sessionStorage.setItem(attemptKey, JSON.stringify(body))
    else sessionStorage.removeItem(attemptKey)
  } catch { /* The open dialog can still retry without browser storage. */ }
}
try {
  const saved = JSON.parse(sessionStorage.getItem(attemptKey))
  if (saved?.id && Array.isArray(saved.steps)) {
    retry.value = saved
    Object.assign(form, missionDraft(saved))
  }
} catch { /* No pending request. */ }

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return 'm-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}
function changeMap(id) {
  if (id === form.mapId) return
  form.mapId = id
  form.requestedRobotId = null
  editing.value = null
}

const network = shallowRef(null)
const version = ref(null)
function readPublished(map) {
  version.value = map.version
  const graph = routeNetwork(map)
  network.value = graph
  nodes.value = [...map.stations, ...map.waypoints].filter(n => !graph.destinationProblem(n.id)).map(n => ({
    value: n.id, label: [n.id, n.name !== n.id && n.name, n.kind && 'Station'].filter(Boolean).join(' · '),
  }))
  mapError.value = graph.invalid?.message || (nodes.value.length ? '' : 'This map has no destinations.')
}
function problem(id) {
  return id && network.value?.destinationProblem(id)
}
const reload = ref(0)
watch([() => form.mapId, reload], async ([id], _, cleanup) => {
  let stopped = false
  cleanup(() => { stopped = true })
  network.value = null
  nodes.value = []
  mapError.value = ''
  if (!id) { loading.value = false; return }
  loading.value = true
  try {
    // Use the published graph, never a local map editor draft.
    const map = await getMap(id)
    if (stopped) return
    readPublished(map)
  } catch (e) {
    if (!stopped) mapError.value = e.message || 'Could not load destinations.'
  } finally {
    if (!stopped) loading.value = false
  }
}, { immediate: true })
watch(form, () => { error.value = ''; fields.value = {} })

function move(i, by) {
  const [step] = form.steps.splice(i, 1)
  form.steps.splice(i + by, 0, step)
}
function validate() {
  const details = {}
  if (!form.mapId) details.mapId = 'Select a map.'
  if (!form.steps.length) details.steps = 'Add a step.'
  if (form.requestedRobotId && !robotOptions.value.some(r => r.value === form.requestedRobotId)) {
    details.requestedRobotId = 'Select an available robot on this map or choose Automatic.'
  }
  const ids = new Set(nodes.value.map(n => n.value))
  form.steps.forEach((s, i) => {
    const path = 'steps[' + i + ']'
    if (!ids.has(s.nodeId)) details[path + '.nodeId'] = 'Select a destination on this map.'
    if (s.afterDropMissionId?.trim()) {
      const picks = s.actions.filter(a => a.actionType.trim() === 'pick')
      if (picks.length !== 1 || !picks[0].actionParameters.some(p => p.key.trim() === 'loadId' && String(p.value ?? '').trim())) {
        details[path + '.afterDropMissionId'] = 'Specify one pick with a loadId or clear the source mission.'
      }
    }
    s.actions.forEach((a, j) => {
      const field = path + '.actions[' + j + ']'
      if (!a.actionType.trim()) details[field + '.actionType'] = 'Enter an action type.'
      if (a.actionParameters.some(p => !p.key.trim())) details[field + '.actionParameters'] = 'Each parameter needs a key.'
    })
  })
  return details
}

async function submit() {
  if (sending.value) return
  fields.value = retry.value ? {} : validate()
  if (Object.keys(fields.value).length) return showErrors()
  const snapshot = JSON.stringify(payload.value)
  const body = retry.value || JSON.parse(JSON.stringify({ ...payload.value, id: newId() }))
  sending.value = true
  error.value = ''
  let submitted = false
  try {
    const current = await getMap(body.mapId)
    if (form.mapId !== body.mapId) return
    const previous = version.value
    readPublished(current)
    const issue = mapError.value || body.steps.map(s => problem(s.nodeId)).find(Boolean)
    if (issue) { error.value = issue; return }
    if (previous !== current.version || (!retry.value && JSON.stringify(payload.value) !== snapshot)) {
      error.value = 'Map or steps changed. Review the destinations before sending.'
      return
    }
    remember(body)
    submitted = true
    const result = await createMission(body)
    if (result.id !== body.id) throw new Error('FMS returned a different mission ID. Check the queue before retrying.')
    remember(null)
    msg.success('Mission ' + result.id + ' · ' + result.state)
    emit('created', result)
  } catch (e) {
    if (!submitted) {
      error.value = e.message || 'Could not verify the published map.'
    } else if (e.status === 400 || e.status === 409) {
      remember(null)
      fields.value = e.details || {}
      if (Object.keys(fields.value).length) showErrors()
      else error.value = e.message || 'Mission rejected'
    } else {
      retry.value = body
      error.value = e.message || 'No confirmation received.'
    }
  } finally {
    sending.value = false
  }
}
function showErrors() {
  error.value = 'Check the highlighted fields.'
  const path = Object.keys(fields.value).find(k => k.startsWith('steps['))
  if (path) editing.value = form.steps[Number(path.split('[')[1].split(']')[0])]
}
</script>

<template>
  <NModal show preset="card" :title="retry ? 'Confirm submission' : source ? 'Create from mission · ' + source.id : 'Create mission'"
          style="width:min(850px,96vw)" :closable="!sending" :mask-closable="false" :close-on-esc="!sending"
          @update:show="v => !v && emit('close')">
    <div class="builder" :inert="sending">
      <p v-if="error" role="alert">{{ error }}</p>
      <template v-if="retry">
        <p>{{ retry.name }} · {{ retry.id }}</p>
        <p v-if="!sending">The previous request may have reached FMS. Retry sends the same ID and steps. Check the mission before discarding this request.</p>
        <details>
          <summary>Advanced · Request JSON</summary>
          <pre>{{ JSON.stringify(retry, null, 2) }}</pre>
        </details>
      </template>
      <template v-else>
        <div class="fields">
          <label>Name<NInput v-model:value="form.name" placeholder="Mission name (optional)" />
            <span role="alert" v-if="fields.name">{{ fields.name }}</span>
          </label>
          <label>Priority<NSelect v-model:value="form.priority" :options="priorities" />
            <span role="alert" v-if="fields.priority">{{ fields.priority }}</span>
          </label>
          <label>Map<NSelect :value="form.mapId" :options="mapOptions" placeholder="Select map" @update:value="changeMap" />
            <span role="alert" v-if="fields.mapId">{{ fields.mapId }}</span>
          </label>
          <label>Robot<NSelect v-model:value="form.requestedRobotId" :options="robotOptions" filterable clearable placeholder="Automatic · FMS selects" />
            <span role="alert" v-if="fields.requestedRobotId">{{ fields.requestedRobotId }}</span>
          </label>
        </div>
        <p v-if="mapError" role="alert">{{ mapError }} <button @click="reload++">Retry</button></p>
        <div class="heading">Steps · {{ form.steps.length }}
          <NButton size="small" :disabled="!nodes.length" @click="form.steps.push({nodeId:null,actions:[]})">+ Add step</NButton>
        </div>
        <div v-for="(s,i) in form.steps" :key="i" class="step" :class="{ invalid: stepErrors(fields,i).length }">
          <div class="row">
            <span>{{ i + 1 }}</span>
            <NSelect v-model:value="s.nodeId" :loading="loading" :options="nodes" filterable size="small"
                     placeholder="Search node or station" class="destination" />
            <button class="edit" :aria-expanded="editing === s" @click="editing = editing === s ? null : s">
              {{ s.actions.map(a => a.actionType || 'Action').join(' · ') || '+ Actions' }}
            </button>
            <NButton size="tiny" title="Move up" :disabled="!i" @click="move(i,-1)">↑</NButton>
            <NButton size="tiny" title="Move down" :disabled="i === form.steps.length-1" @click="move(i,1)">↓</NButton>
            <NButton size="tiny" title="Remove step" :disabled="form.steps.length === 1" @click="form.steps.splice(i,1)">×</NButton>
          </div>
          <p v-if="problem(s.nodeId)" role="alert">{{ problem(s.nodeId) }}. Choose another destination.</p>
          <p v-for="line in stepErrors(fields,i)" :key="line" role="alert">{{ line }}</p>
          <div v-if="editing === s" class="expanded">
            <StepActions v-model="s.actions" :path="'steps['+i+']'" :errors="fields" />
            <label v-if="s.afterDropMissionId || s.actions.some(a => a.actionType === 'pick')">After drop · source mission ID (optional)
              <NInput v-model:value="s.afterDropMissionId" size="small" placeholder="Let FMS match the load" />
            </label>
          </div>
        </div>
        <p v-if="fields.steps || fields.id" role="alert">{{ fields.steps || fields.id }}</p>
        <details>
          <summary>Advanced · Request JSON</summary>
          <pre>{{ JSON.stringify(payload, null, 2) }}</pre>
        </details>
      </template>
    </div>
    <template #footer>
      <div class="footer">
        <small>Traffic rules not verified by Control</small>
        <NPopconfirm v-if="retry" positive-text="Discard" negative-text="Keep" @positive-click="remember(null); error = ''">
          <template #trigger><NButton size="small" :disabled="sending">Discard request</NButton></template>
          This does not cancel a mission already created by FMS. Discard the saved request?
        </NPopconfirm>
        <NButton size="small" style="margin-left:auto" :disabled="sending" @click="emit('close')">Close</NButton>
        <NButton size="small" type="primary" :loading="sending" :disabled="loading || (!retry && (mapError || !nodes.length || form.steps.some(s => problem(s.nodeId))))" @click="submit">
          {{ retry ? 'Retry request' : 'Queue mission' }}
        </NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.builder { max-height: 65dvh; overflow-y: auto; overflow-wrap: anywhere; font-size: 13px; }
.fields { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 13px 15px; }
label { display: grid; gap: 5px; font-size: 12px; color: var(--ui-muted); }
.heading, .row, .footer { display: flex; align-items: center; gap: 8px; }
.heading { margin: 20px 0 8px; justify-content: space-between; }
.step { border: 1px solid var(--ui-border); border-radius: 4px; margin-bottom: 7px; }
.row { padding: 9px 10px; }
.row > span { width: 21px; text-align: center; font-variant-numeric: tabular-nums; color: var(--ui-muted); }
.row .destination { flex: 2; min-width: 0; }
.edit { flex: 1; text-align: left; padding-left: 8px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.edit, p button, summary { cursor: pointer; color: var(--ui-link); }
.expanded { padding: 10px; border-top: 1px solid var(--ui-border); }
.expanded label { margin-top: 10px; }
details { margin-top: 18px; font-size: 12px; }
pre { margin-top: 10px; background: var(--ui-canvas); padding: 12px; overflow: auto; max-height: 35dvh; }
p { padding: 7px; }
[role=alert], .builder :deep([role=alert]) { color: color-mix(in srgb, #f05147 72%, var(--ui-text)); font-size: 12px; }
.invalid { border-color: #db5151; }
.footer { flex-wrap: wrap; }
@media (max-width: 570px) {
  .fields { grid-template-columns: 1fr; }
  .row { flex-wrap: wrap; }
  .row .destination { flex: 1 1 calc(100% - 32px); }
  .edit { flex-basis: 45%; }
}
</style>
