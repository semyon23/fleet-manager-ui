<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { NButton, NInput, NSelect, NModal, NPopconfirm, useMessage } from 'naive-ui'
import { registerRobot, updateRobot, deleteRobot, getRobot } from '../../api/robots'
import { useMapsStore } from '../../stores/maps'
import { useBackendHealth } from '../../composables/useBackendHealth'
import { assignmentLocked, mapChoices } from '../../lib/robotMaps'
import { useRobotsStore } from '../../stores/robots'
import { useRobotMqtt } from '../../composables/useRobotMqtt'
import { useRiskyAction } from '../../composables/useRiskyAction'
import { connectionErrorText, sameRegistration } from '../../lib/fleet'

const props = defineProps({ robot: Object })
const emit = defineEmits(['close', 'registered', 'deleted'])
const store = useRobotsStore()
const mqtt = useRobotMqtt()
const risky = useRiskyAction()
const msg = useMessage()
const busy = ref(false)
const error = ref('')
// Опрос не должен перезаписать ввод оператора.
const original = props.robot && { ...props.robot }
let closed = false
onUnmounted(() => { closed = true })

function currentRegistration() {
  return !closed && sameRegistration(original, props.robot) && sameRegistration(original, store.byId.get(original.id))
}

function registrationChanged() {
  if (closed) return
  msg.warning('Robot registration changed. Check the fleet before continuing.')
  emit('close')
}

const maps = useMapsStore()
const { robotMapAssignment } = useBackendHealth()
const assignedMapId = ref(original?.assignedMapId || null)
const mapOptions = computed(() => mapChoices(maps.maps))
const mapLocked = computed(() => assignmentLocked(props.robot) || !!store.lastPollError)
const mapError = ref('')
onMounted(async () => {
  try { await maps.load() }
  catch { mapError.value = 'Cannot refresh maps. Reopen configuration to retry.' }
})
const id = ref(original?.id || '')
const name = ref(original?.name || '')
const manufacturer = ref(original?.manufacturer || '')
const serial = ref(original?.serialNumber || '')
const labels = ref(Object.entries(original?.labels || {}).map(([key, value]) => ({ key, value })))
const locked = computed(() => busy.value || props.robot?.lifecycle === 'PENDING_DELETE')
const topic = computed(() => [mqtt.topicPrefix(), manufacturer.value.trim(), serial.value.trim()].join('/'))

function requestError(e, fallback) {
  if (e.code === 'ROBOT_BUSY') return 'The robot is busy. Wait before changing its map.'
  if (e.code === 'MAP_NOT_FOUND') return 'This map no longer exists. Reopen configuration.'
  if (e.code === 'ALREADY_EXISTS') return 'This ID or manufacturer and serial number is already registered.'
  if (e.code === 'NOT_FOUND') return 'This robot is no longer registered.'
  if (e.code === 'INVALID_INPUT' && e.details) return Object.entries(e.details).map(([field, why]) => field + ': ' + why).join(' · ')
  return connectionErrorText(e) || fallback
}

function assignmentIssue(mapId, reports) {
  if (!robotMapAssignment.value || mapError.value || (original && store.lastPollError)) {
    return 'Map assignment is unavailable. Reopen configuration and try again.'
  }
  if (!maps.saved(mapId)) return 'Select an assigned map.'
  if (reports.some(r => r.assignedMapId !== original.assignedMapId)) {
    return 'Assignment changed. Reopen configuration before editing.'
  }
  if (reports.some(assignmentLocked)) return 'The robot is busy. Wait before changing its map.'
  return ''
}

// Check the direct read and the fleet poll at the last possible point before each write.
async function writeForRegistration(write, newMapId) {
  if (!currentRegistration()) return registrationChanged()
  let fresh
  try {
    fresh = await getRobot(original.id)
  } catch (e) {
    // A failed read must never trigger the confirmation flow for DELETE.
    error.value = requestError(e, 'Could not verify the robot. No changes were sent.')
    return
  }
  if (!currentRegistration() || !sameRegistration(original, fresh)) {
    store.pollOnce()
    return registrationChanged()
  }
  const reports = [fresh, store.byId.get(original.id)]
  if (reports.some(r => r.lifecycle === 'PENDING_DELETE')) {
    error.value = 'Deletion is already pending for this robot.'
    return
  }
  if (newMapId) {
    error.value = assignmentIssue(newMapId, reports)
    if (error.value) return
  }
  return write()
}

async function save() {
  if (locked.value) return
  if (original && !currentRegistration()) return registrationChanged()
  const robotId = id.value.trim()
  const identity = { manufacturer: manufacturer.value.trim(), serialNumber: serial.value.trim() }
  if (!original) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(robotId)) return error.value = 'ID must contain 1–64 letters, digits, hyphens or underscores.'
    if (!identity.manufacturer || !identity.serialNumber) return error.value = 'Manufacturer and serial number are required.'
    if (Object.values(identity).some(v => /[+#/]/.test(v))) return error.value = 'MQTT identifiers cannot contain +, # or /.'
  }
  const keys = new Set()
  for (const label of labels.value) {
    if (!label.key.trim()) return error.value = 'Enter a key for each label.'
    if (keys.has(label.key)) return error.value = 'Each label key must be unique.'
    keys.add(label.key)
  }
  const changeMap = original ? assignedMapId.value !== (original.assignedMapId ?? null) : robotMapAssignment.value
  if (!robotMapAssignment.value && !original && assignedMapId.value) return error.value = 'Map support changed. Reopen registration.'
  if (!original && robotMapAssignment.value === null) return error.value = 'Waiting for FMS Server capabilities.'
  if (changeMap) {
    error.value = assignmentIssue(assignedMapId.value, original ? [props.robot] : [])
    if (error.value) return
  }
  const assignment = changeMap ? { assignedMapId: assignedMapId.value } : {}
  const next = Object.fromEntries(labels.value.map(l => [l.key, l.value]))
  busy.value = true
  error.value = ''
  try {
    if (original) {
      const patch = { ...assignment }
      if (name.value.trim() !== original.name) patch.name = name.value.trim()
      if (JSON.stringify(next) !== JSON.stringify(original.labels)) patch.labels = next
      if (Object.keys(patch).length) {
        const updated = await writeForRegistration(() => updateRobot(original.id, patch), patch.assignedMapId)
        if (!updated) return
        if (!store.updateConfiguration(updated, original)) return registrationChanged()
        if (closed) return
        if (changeMap && updated.assignedMapId !== assignment.assignedMapId) {
          msg.warning('FMS did not confirm the requested map. Check Robot details.')
        } else msg.success('Configuration saved for ' + robotId)
      }
    } else {
      const created = await registerRobot({ id: robotId, name: name.value.trim(), ...identity, labels: next, ...assignment })
      if (!store.addRobot(created)) return registrationChanged()
      if (closed) return
      if (changeMap && created.assignedMapId !== assignment.assignedMapId) {
        msg.warning('Registered ' + robotId + ' without confirmation of the requested map. Check Configuration.')
      } else msg.success('Registered ' + robotId)
      emit('registered', created.id)
    }
    emit('close')
  } catch (e) {
    error.value = requestError(e, 'Could not save robot configuration.')
  } finally {
    busy.value = false
  }
}

function requestDeletion(force) {
  return writeForRegistration(() => deleteRobot(original.id, { force }))
}

async function remove() {
  if (locked.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await risky(requestDeletion, {
      title: 'Robot ' + original.id + ' is busy',
      positiveText: 'Delete and cancel mission',
      note: 'Deleting it cancels the mission and stops the robot.',
    })
    if (!result) return
    if (!sameRegistration(original, result)) {
      store.pollOnce()
      return registrationChanged()
    }
    if (!store.removeRobot(original.id, original)) return registrationChanged()
    if (closed) return
    msg.success('Deletion requested for ' + original.id)
    emit('deleted')
    emit('close')
  } catch (e) {
    error.value = requestError(e, 'Could not delete the robot.')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <NModal show preset="card" :title="original ? 'Configuration · ' + original.id : 'Register new robot'"
          style="width: min(525px, 96vw)" :bordered="true" :closable="!busy" :mask-closable="false"
          :close-on-esc="!busy" @update:show="v => !v && emit('close')">
    <form class="configuration" @submit.prevent="save">
      <div class="fields">
        <label>Robot ID<NInput v-model:value="id" :disabled="!!original || busy" placeholder="amr-01" /></label>
        <label>Name<NInput v-model:value="name" :disabled="locked" placeholder="Defaults to ID" /></label>
        <label>Manufacturer<NInput v-model:value="manufacturer" :disabled="!!original || busy" placeholder="ktc" /></label>
        <label>Serial number<NInput v-model:value="serial" :disabled="!!original || busy" placeholder="amr1" /></label>
      </div>
      <div class="assignment">
        <template v-if="robotMapAssignment">
          <label>Assigned map{{ original ? '' : ' *' }}
            <NSelect v-model:value="assignedMapId" :options="mapOptions" filterable
                     :disabled="locked || !!mapError || (!!original && mapLocked)"
                     :placeholder="original ? 'Not assigned' : 'Select a map'" />
          </label>
          <p v-if="mapError">{{ mapError }}</p>
          <p v-else-if="!mapOptions.length">Create or import a map in Maps first.</p>
          <p v-else-if="original && mapLocked">Map changes require an idle robot and a current fleet update.</p>
          <p v-else>Assignment does not load a map or set the robot’s position.</p>
        </template>
        <p v-else-if="robotMapAssignment === null">Waiting for FMS Server capabilities…</p>
        <p v-else>Map assignment is unavailable on this server.{{ original ? '' : ' Registration only adds the robot to the fleet.' }}</p>
        <p v-if="original">Current map · {{ robot.mapId || 'No report' }}</p>
      </div>
      <div class="note">
        <p v-if="original">Connection · {{ robot.connection }} · {{ robot.lifecycle }}</p>
        <p v-if="manufacturer.trim() && serial.trim()">MQTT · {{ topic }}/…</p>
        <p v-if="!original">Match the robot’s MQTT settings. ID, manufacturer and serial number are fixed after registration.</p>
      </div>
      <div class="line">Labels <NButton size="tiny" :disabled="locked" @click="labels.push({ key: '', value: '' })">+ Add label</NButton></div>
      <div v-for="(label, i) in labels" :key="i" class="line">
        <NInput v-model:value="label.key" :disabled="locked" placeholder="Key" size="small" />
        <NInput v-model:value="label.value" :disabled="locked" placeholder="Value" size="small" />
        <NButton size="small" :aria-label="'Remove label ' + (i + 1)" :disabled="locked" @click="labels.splice(i, 1)">×</NButton>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="line footer">
        <NPopconfirm v-if="original" positive-text="Delete" negative-text="Cancel" @positive-click="remove">
          <template #trigger><NButton size="small" type="error" secondary :disabled="locked">Delete robot</NButton></template>
          Delete robot "{{ original.id }}" from the fleet?
        </NPopconfirm>
        <NButton size="small" style="margin-left:auto" :disabled="busy" @click="emit('close')">Cancel</NButton>
        <NButton size="small" type="primary" attr-type="submit" :disabled="locked">{{ original ? 'Save' : 'Register' }}</NButton>
      </div>
    </form>
  </NModal>
</template>

<style scoped>
.configuration { max-height: 73dvh; overflow-y: auto; overflow-wrap: anywhere; }
.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.assignment { margin-top: 14px; }
.assignment p { margin-top: 5px; }
label, .note, .assignment { color: var(--ui-muted); font-size: 12px; }
label .n-input { margin-top: 5px; }
.note { margin: 15px 0; padding: 10px 12px; background: var(--ui-canvas); border-radius: 4px; }
.line { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 9px; }
.footer { padding-top: 15px; margin-top: 20px; border-top: 1px solid var(--ui-border); }
[role=alert] { color: color-mix(in srgb, #f05147 72%, var(--ui-text)); margin-top: 14px; }
@media (max-width: 440px) { .fields { grid-template-columns: 1fr; } }
</style>
