<script setup>
import { computed, nextTick, onUnmounted, ref, reactive, shallowRef, watch } from 'vue'
import { NButton, NInput, NSelect, NModal, NPopconfirm, useMessage } from 'naive-ui'
import { getBaseUrl, getMockMode } from '../../api/client'
import { getRobot } from '../../api/robots'
import { getMap } from '../../api/maps'
import { createMission, supportsMissionLoads } from '../../api/missions'
import { useBackendHealth } from '../../composables/useBackendHealth'
import { canRequestRobot } from '../../lib/robotMaps'
import { registrationOf, sameRegistration } from '../../lib/fleet'
import { destinationsUnchanged, reviewDestinations } from '../../lib/reviewedDestinations'
import { useMapsStore } from '../../stores/maps'
import { useRobotsStore } from '../../stores/robots'
import { PRIORITIES, missionDraft, toCreateRequest, stepErrors } from '../../lib/missions'
import { missionDestinations } from '../../lib/missionDestinations'
import { loadErrors, loadFlow, needsLoadSupport } from '../../lib/missionLoads'
import StationConditions from './StationConditions.vue'
import MissionMap from './MissionMap.vue'
import MissionReview from './MissionReview.vue'
import StepActions from './StepActions.vue'

const props = defineProps({ source: Object })
const emit = defineEmits(['close', 'created'])
const maps = useMapsStore()
const robots = useRobotsStore()
const { robotMapAssignment, missionLoadRequirements } = useBackendHealth()
const msg = useMessage()
const form = reactive(missionDraft(props.source, maps.maps[0]?.id))
const priorities = Object.entries(PRIORITIES).map(([value, p]) => ({ value, label: p.label }))
const mapOptions = computed(() => maps.maps.map(m => ({ label: m.name, value: m.id })))
const robotOptions = computed(() => robots.robots.filter(r => canRequestRobot(r, form.mapId, robotMapAssignment.value))
  .map(r => ({ label: r.id, value: r.id })))
const published = shallowRef(null)
const destinations = computed(() => published.value && missionDestinations(published.value))
const nodes = computed(() => destinations.value?.items.filter(p => !p.problem)
  .map(p => ({ label: p.name, value: p.id })) || [])
const reviewing = ref(false)
const panel = ref(null)
const fullMap = ref(false)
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
const loads = computed(() => loadFlow(form.steps, form.steps.indexOf(editing.value)))
const unsupported = computed(() => !missionLoadRequirements.value && needsLoadSupport(retry.value || payload.value))
const supportMessage = 'FMS has not confirmed support for mass, dimensions, load position or required equipment. The mission cannot be sent with these requirements.'
let approval = null
let closed = false
onUnmounted(() => { closed = true })

// Keep the exact accepted-or-unknown request across a lost response and a reload.
function remember(body) {
  if (!body) retry.value = null
  try {
    if (body) sessionStorage.setItem(attemptKey, JSON.stringify({ body, approval }))
    else sessionStorage.removeItem(attemptKey)
  } catch { /* The open dialog can still retry without browser storage. */ }
}
try {
  const saved = JSON.parse(sessionStorage.getItem(attemptKey))
  const body = saved?.body || saved
  if (body?.id && Array.isArray(body.steps)) {
    retry.value = body
    approval = saved.approval
    Object.assign(form, missionDraft(body))
    if (!approval) error.value = 'This older request has no verification data. Check the queue before discarding it.'
  }
} catch { /* No pending request. */ }

const selected = shallowRef(form.steps[0])
const replacing = ref(false)
const active = computed(() => form.steps.indexOf(selected.value))
const target = computed(() => {
  if (replacing.value || !selected.value?.nodeId) return active.value
  return form.steps.findIndex(step => !step.nodeId)
})
function select(step, reveal = false) {
  if (editing.value !== step) editing.value = null
  selected.value = step
  replacing.value = false
  if (reveal) nextTick(() => panel.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
}
function addStep(id = null) {
  form.steps.push({ nodeId: id, actions: [] })
  select(form.steps.at(-1), true)
}
function choose(id) {
  if (!id || problem(id)) return
  if (target.value < 0) return addStep(id)
  const step = form.steps[target.value]
  step.nodeId = id
  select(step, true)
}
function remove(i) {
  const [step] = form.steps.splice(i, 1)
  if (selected.value === step) select(form.steps[i] || form.steps.at(-1))
}
function replace(step) {
  const cancel = replacing.value && selected.value === step
  select(step)
  replacing.value = !cancel
}
function actionLabel(action) {
  const load = action.actionParameters.find(p => p.key === 'loadId')
  return [action.actionType || 'Action', load?.value].filter(Boolean).join(' · ')
}
function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return 'm-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}
function changeMap(id) {
  if (id === form.mapId) return
  form.mapId = id
  form.requestedRobotId = null
  select(form.steps[0])
  editing.value = null
}

function readPublished(map) {
  if (map.id !== form.mapId) throw new Error('The server returned a different map.')
  published.value = map
  mapError.value = destinations.value.invalid || (nodes.value.length ? '' : 'This map has no destinations.')
}
function problem(id) {
  return id && destinations.value?.problem(id)
}
const reload = ref(0)
watch([() => form.mapId, reload], async ([id], _, cleanup) => {
  let stopped = false
  cleanup(() => { stopped = true })
  published.value = null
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
  select(step, true)
}
function validate() {
  const details = loadErrors(form)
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

function review() {
  fullMap.value = false
  fields.value = validate()
  if (Object.keys(fields.value).length) return showErrors()
  error.value = ''
  const robot = robots.byId.get(form.requestedRobotId)
  approval = {
    robot: robot && registrationOf(robot),
    targets: reviewDestinations(published.value, destinations.value.nodes, form.steps.map(s => s.nodeId)),
    payload: JSON.stringify(payload.value),
  }
  reviewing.value = true
}

function robotUnchanged(body, fresh) {
  if (!body.requestedRobotId) return !approval.robot
  if (robotMapAssignment.value && !approval.robot?.registrationId) return false
  const current = robots.byId.get(body.requestedRobotId)
  return [fresh, current].every(robot => sameRegistration(approval.robot, robot) &&
    canRequestRobot(robot, body.mapId, robotMapAssignment.value))
}

async function submit() {
  if (closed || !approval || sending.value || (!retry.value && !reviewing.value)) return
  fields.value = retry.value ? {} : validate()
  if (Object.keys(fields.value).length) return showErrors()
  const body = retry.value || { ...JSON.parse(approval.payload), id: newId() }
  sending.value = true
  error.value = ''
  let submitted = false
  try {
    const [current, freshRobot, supported] = await Promise.all([
      getMap(body.mapId),
      body.requestedRobotId ? getRobot(body.requestedRobotId) : null,
      needsLoadSupport(body) ? supportsMissionLoads().catch(() => false) : true,
    ])
    if (closed || form.mapId !== body.mapId) return
    if (!supported) { error.value = supportMessage; return }
    readPublished(current)
    const issue = mapError.value || body.steps.map(s => problem(s.nodeId)).find(Boolean)
    if (issue) { error.value = issue; return }
    const ids = body.steps.map(step => step.nodeId)
    if (!destinationsUnchanged(approval.targets, current, destinations.value.nodes, ids) ||
        (!retry.value && JSON.stringify(payload.value) !== approval.payload)) {
      error.value = 'Map or steps changed. Review the destinations before sending.'
      return
    }
    if (!robotUnchanged(body, freshRobot)) {
      error.value = 'Robot map changed or registration replaced. Review the robot and its assignment before sending.'
      return
    }
    remember(body)
    submitted = true
    const frame = approval.targets.frame
    const result = await createMission(body, {
      expectedMapInstanceId: frame.mapInstanceId,
      expectedMapVersion: frame.version,
      expectedRegistrationId: body.requestedRobotId ? approval.robot?.registrationId : null,
    })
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
    reviewing.value = false
    sending.value = false
  }
}
function showErrors() {
  reviewing.value = false
  error.value = 'Check the highlighted fields.'
  const path = Object.keys(fields.value).find(k => k.startsWith('steps['))
  if (path) {
    const step = form.steps[Number(path.split('[')[1].split(']')[0])]
    if (step) { select(step, true); editing.value = step }
  }
}
</script>

<template>
  <NModal show preset="card" :title="retry ? 'Confirm submission' : reviewing ? 'Review mission' : source ? 'Create from mission · ' + source.id : 'Create mission'"
          :style="{ width: retry || reviewing ? 'min(660px,96vw)' : 'min(1360px,96vw)' }"
          :closable="!sending" :mask-closable="false" :close-on-esc="!sending"
          @update:show="v => !v && emit('close')">
    <div class="builder" :inert="sending">
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="unsupported && error !== supportMessage" class="notice">{{ supportMessage }}</p>
      <p v-if="mapError" role="alert">{{ mapError }} <button @click="reload++">Retry</button></p>
      <template v-if="retry || reviewing">
        <p v-if="retry">The previous request may have reached FMS. Retry sends the same ID and steps. Check the mission before discarding this request.</p>
        <MissionReview :request="retry || payload" :map="published" :destinations="destinations" />
      </template>
      <div v-else class="workspace" :class="{ enlarged: fullMap && published }">
        <div v-show="!fullMap || !published" ref="panel" class="panel">
          <div class="fields">
            <label>Name<NInput v-model:value="form.name" placeholder="Mission name (optional)" size="small" />
              <span role="alert" v-if="fields.name">{{ fields.name }}</span>
            </label>
            <label>Priority<NSelect v-model:value="form.priority" :options="priorities" size="small" />
              <span role="alert" v-if="fields.priority">{{ fields.priority }}</span>
            </label>
            <label>Map<NSelect :value="form.mapId" :options="mapOptions" placeholder="Select map" size="small" @update:value="changeMap" />
              <span role="alert" v-if="fields.mapId">{{ fields.mapId }}</span>
            </label>
            <label>Robot<NSelect v-model:value="form.requestedRobotId" :options="robotOptions" filterable clearable size="small" placeholder="Automatic · FMS selects" />
              <small v-if="robotMapAssignment">Assigned and current maps must both match.</small>
              <span role="alert" v-if="fields.requestedRobotId">{{ fields.requestedRobotId }}</span>
            </label>
          </div>
          <details class="equipment" :open="!!(form.equipmentText || fields.requiredEquipment)">
            <summary>Required equipment</summary>
            <NInput v-model:value="form.equipmentText" size="small" placeholder="Equipment codes, separated by commas" />
            <span v-if="fields.requiredEquipment" role="alert">{{ fields.requiredEquipment }}</span>
          </details>
          <div class="heading">Steps · {{ form.steps.length }}
            <NButton size="small" :disabled="!nodes.length" @click="addStep()">+ Add step</NButton>
          </div>
          <div v-for="(s,i) in form.steps" :key="i" class="step"
               :class="{ invalid: stepErrors(fields,i).length || problem(s.nodeId), selected: selected === s }">
            <div class="row">
              <button class="number" :aria-label="'Highlight step ' + (i+1)" :aria-pressed="selected === s"
                      @click="select(s)">{{ i + 1 }}</button>
              <NSelect :value="s.nodeId" :loading="loading" :options="nodes" filterable size="small"
                       placeholder="Search node or station" class="destination"
                       @update:value="id => { s.nodeId = id; select(s) }"/>
              <NButton size="tiny" title="Move up" :disabled="!i" @click="move(i,-1)">↑</NButton>
              <NButton size="tiny" title="Move down" :disabled="i === form.steps.length-1" @click="move(i,1)">↓</NButton>
              <NButton size="tiny" title="Remove step" :disabled="form.steps.length === 1" @click="remove(i)">×</NButton>
            </div>
            <div class="row links">
              <button class="edit" :aria-expanded="editing === s" @click="select(s); editing = editing === s ? null : s">
                {{ s.actions.map(actionLabel).join(' → ') || '+ Actions' }}
              </button>
              <button v-if="s.nodeId" :aria-pressed="replacing && selected === s"
                      @click="replace(s)">
                {{ replacing && selected === s ? 'Cancel replacement' : 'Replace on map' }}
              </button>
            </div>
            <p v-if="problem(s.nodeId)" role="alert">{{ problem(s.nodeId) }}. Choose another destination.</p>
            <p v-for="line in stepErrors(fields,i)" :key="line" role="alert">{{ line }}</p>
            <div v-if="editing === s" class="expanded">
              <StationConditions :destination="destinations?.nodes.get(s.nodeId)" />
              <StepActions v-model="s.actions" :rows="loads[i]" />
              <details v-if="s.afterDropMissionId || s.actions.some(a => a.actionType === 'pick')" class="dependency" :open="!!s.afterDropMissionId">
                <summary>Source mission (optional)</summary>
                <label>Wait for a drop from another mission
                  <NInput v-model:value="s.afterDropMissionId" size="small" placeholder="Source mission ID" />
                </label>
              </details>
            </div>
          </div>
          <p v-if="fields.steps || fields.id" role="alert">{{ fields.steps || fields.id }}</p>
        </div>
        <MissionMap v-if="published" :key="published.id + ':' + published.version" :map="published" :destinations="destinations"
                    :steps="form.steps" :active="active" :target="target"
                    v-model:expanded="fullMap" @choose="choose" @select="i => { fullMap = false; select(form.steps[i], true) }"
                    @cancel="replacing = false" />
        <div v-else class="empty">{{ loading ? 'Loading published map…' : 'Map unavailable' }}</div>
      </div>
    </div>
    <template #footer>
      <div class="footer">
        <small>Traffic rules not verified by Control</small>
        <NPopconfirm v-if="retry" positive-text="Discard" negative-text="Keep" @positive-click="remember(null); error = ''">
          <template #trigger><NButton size="small" :disabled="sending">Discard request</NButton></template>
          This does not cancel a mission already created by FMS. Discard the saved request?
        </NPopconfirm>
        <NButton size="small" style="margin-left:auto" :disabled="sending" @click="reviewing ? reviewing = false : emit('close')">
          {{ reviewing ? 'Edit mission' : 'Close' }}
        </NButton>
        <NButton v-if="reviewing || retry" size="small" type="primary" :loading="sending" :disabled="loading || !approval || unsupported" @click="submit">
          {{ retry ? 'Retry request' : 'Queue mission' }}
        </NButton>
        <NButton v-else size="small" type="primary" :disabled="!!(loading || mapError || !nodes.length || form.steps.some(s => problem(s.nodeId)))" @click="review">
          Review mission
        </NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.builder { max-height: 72dvh; overflow-y: auto; overflow-wrap: anywhere; font-size: 13px; }
.workspace { display: grid; grid-template-columns: minmax(365px, 36%) minmax(0, 1fr); gap: 16px; height: min(680px, 68dvh); }
.panel { min-height: 0; overflow-y: auto; padding-right: 5px; }
.empty { display: grid; place-items: center; color: var(--ui-muted); background: var(--ui-canvas); }
.fields { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 12px; }
.notice { color: light-dark(#926010,#eab967); font-size: 12px; }
.equipment, .dependency { margin-top: 9px; font-size: 12px; }
summary { margin-bottom: 5px; cursor: pointer; color: var(--ui-link); }
label { min-width: 0; display: grid; grid-template-columns: minmax(0,1fr); gap: 5px; font-size: 12px; color: var(--ui-muted); }
.heading, .row, .footer { display: flex; align-items: center; gap: 7px; }
.heading { margin: 18px 0 8px; justify-content: space-between; }
.step { border: 1px solid var(--ui-border); border-radius: 4px; margin-bottom: 7px; }
.selected { border-color: var(--ui-link); background: color-mix(in srgb,var(--ui-primary) 5%,var(--ui-surface)); }
.row { padding: 8px; }
.number { width: 23px; height: 23px; border-radius: 50%; font-variant-numeric: tabular-nums; background: var(--ui-raised); cursor: pointer; }
.selected .number { background: #3168ad; color: white; }
.row .destination { flex: 1; min-width: 0; }
.links { padding: 0 10px 8px 39px; font-size: 12px; }
.edit { flex: 1; text-align: left; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.links button, p button { cursor: pointer; color: var(--ui-link); }
.expanded { padding: 9px; border-top: 1px solid var(--ui-border); }
.expanded label { margin-top: 10px; }
p { padding: 7px; }
[role=alert], .builder :deep([role=alert]) { color: color-mix(in srgb, #f05147 72%, var(--ui-text)); font-size: 12px; }
.invalid { border-color: #db5151; }
.footer { flex-wrap: wrap; }
@media (max-width: 850px) {
  .workspace { grid-template-columns: 1fr; grid-template-rows: minmax(180px,1fr) minmax(225px,1.1fr); gap: 8px; }
  .panel { padding-right: 0; }
  .footer small { width: 100%; }
}
@media (max-width: 450px) {
  .workspace { grid-template-columns: minmax(0,1fr); }
  .row { gap: 4px; padding-inline: 5px; }
  .fields { grid-template-columns: minmax(0,1fr) minmax(0,1fr); }
}
.workspace.enlarged { grid-template-columns: minmax(0,1fr); grid-template-rows: minmax(0,1fr); }
</style>
