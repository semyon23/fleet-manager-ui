<script setup>
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'
import { NButton, NInput, NSelect, NModal, NPopconfirm, useMessage } from 'naive-ui'
import { registerRobot, updateRobot, deleteRobot, getRobot } from '../../api/robots'
import { useMapsStore } from '../../stores/maps'
import { useBackendHealth } from '../../composables/useBackendHealth'
import { assignmentLocked, mapChoices } from '../../lib/robotMaps'
import { useRobotsStore } from '../../stores/robots'
import { useRobotMqtt } from '../../composables/useRobotMqtt'
import { connectionErrorText, sameRegistration } from '../../lib/fleet'
import { addressedMissionIds, mapChangeConfirmation } from '../../lib/robotRegistration'

const props = defineProps({ robot: Object })
const emit = defineEmits(['close', 'registered', 'deleted'])
const store = useRobotsStore()
const mqtt = useRobotMqtt()
const msg = useMessage()
const busy = ref(false)
const error = ref('')
const warning = shallowRef(null)
const missionIds = ref([])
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
const { robotMapAssignment, registrationAvailable } = useBackendHealth()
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
const locked = computed(() => busy.value || !!warning.value ||
  props.robot?.lifecycle === 'PENDING_DELETE' || (!!original && !original.registrationId))
const topic = computed(() => [mqtt.topicPrefix(), manufacturer.value.trim(), serial.value.trim()].join('/'))

function requestError(e, fallback) {
  if (e.code === 'ROBOT_BUSY') return e.message || 'The robot is busy. Check its mission first.'
  if (e.code === 'ADDRESSED_MISSIONS') return 'Finish or cancel these addressed missions before deleting the robot.'
  if (e.code === 'MAP_NOT_FOUND') return 'This map no longer exists. Reopen configuration.'
  if (e.code === 'ALREADY_EXISTS') return 'This ID or manufacturer and serial number is already registered.'
  if (e.code === 'NOT_FOUND') return 'This robot is no longer registered.'
  if (e.code === 'INVALID_INPUT' && e.details) return Object.entries(e.details).map(([field, why]) => field + ': ' + why).join(' · ')
  return connectionErrorText(e) || fallback
}

function assignmentIssue(mapId, reports) {
  if (!registrationAvailable.value || mapError.value || (original && store.lastPollError)) {
    return 'Map assignment is unavailable. Reopen configuration and try again.'
  }
  if (!maps.saved(mapId)) return 'Select an assigned map.'
  if (reports.some(r => original && r.assignedMapId !== original.assignedMapId)) {
    return 'Assignment changed. Reopen configuration before editing.'
  }
  if (reports.some(assignmentLocked)) return 'The robot is busy. Wait before changing its map.'
  return ''
}

async function writeForRegistration(write, newMapId) {
  if (!original.registrationId || !currentRegistration()) return registrationChanged()
  let fresh
  try {
    fresh = await getRobot(original.id)
  } catch (e) {
    if (e.code === 'REGISTRATION_CHANGED') return registrationChanged()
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

function showRequestError(e, fallback) {
  if (e.code === 'REGISTRATION_CHANGED') {
    void store.pollOnce()
    registrationChanged()
    return
  }
  missionIds.value = addressedMissionIds(e)
  error.value = requestError(e, fallback)
}

async function saveConfiguration(patch) {
  if (!Object.keys(patch).length) return emit('close')
  try {
    const updated = await writeForRegistration(
      () => updateRobot(original.id, patch, original.registrationId), patch.assignedMapId)
    if (!updated) return
    if (!store.updateConfiguration(updated, original)) return registrationChanged()
    if (closed) return
    if (patch.assignedMapId && updated.assignedMapId !== patch.assignedMapId) {
      msg.warning('FMS did not confirm the requested map. Check Robot details.')
    } else msg.success('Configuration saved for ' + original.id)
    emit('close')
  } catch (e) {
    if (closed) return
    const details = mapChangeConfirmation(e, original, patch.assignedMapId)
    if (details) {
      const { confirmMapChange, ...originalPatch } = patch
      warning.value = { patch: originalPatch, details }
    } else showRequestError(e, 'Could not save robot configuration.')
  }
}

async function confirmAssignment() {
  const pending = warning.value
  if (!pending || busy.value) return
  busy.value = true
  warning.value = null
  try { await saveConfiguration({ ...pending.patch, confirmMapChange: pending.details }) }
  finally { busy.value = false }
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
  const changeMap = !original || assignedMapId.value !== (original.assignedMapId ?? null)
  if (changeMap) {
    error.value = assignmentIssue(assignedMapId.value, original ? [props.robot] : [])
    if (error.value) return
  }
  const assignment = changeMap ? { assignedMapId: assignedMapId.value } : {}
  const next = Object.fromEntries(labels.value.map(l => [l.key, l.value]))
  busy.value = true
  error.value = ''
  missionIds.value = []
  try {
    if (original) {
      const patch = { ...assignment }
      if (name.value.trim() !== original.name) patch.name = name.value.trim()
      if (JSON.stringify(next) !== JSON.stringify(original.labels)) patch.labels = next
      return await saveConfiguration(patch)
    } else {
      const created = await registerRobot({ id: robotId, name: name.value.trim(), ...identity, labels: next, ...assignment })
      if (created.id !== robotId || created.manufacturer !== identity.manufacturer || created.serialNumber !== identity.serialNumber) {
        void store.pollOnce()
        return registrationChanged()
      }
      if (!store.addRobot(created)) return registrationChanged()
      if (closed) return
      if (!created.registrationId || created.assignedMapId !== assignment.assignedMapId) {
        msg.warning('FMS did not confirm the registration and working map. Check Configuration.')
      } else msg.success('Registered ' + robotId)
      emit('registered', created.id)
    }
    emit('close')
  } catch (e) {
    showRequestError(e, 'Could not save robot configuration.')
  } finally {
    busy.value = false
  }
}

async function remove() {
  if (locked.value) return
  busy.value = true
  error.value = ''
  missionIds.value = []
  try {
    const result = await writeForRegistration(() => deleteRobot(original.id, original.registrationId))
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
    showRequestError(e, 'Could not delete the robot.')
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
                     :disabled="locked || !registrationAvailable || !!mapError || (!!original && mapLocked)"
                     :placeholder="original ? 'Not assigned' : 'Select a map'" />
          </label>
          <p v-if="mapError">{{ mapError }}</p>
          <p v-else-if="!mapOptions.length">Create or import a map in Maps first.</p>
          <p v-else-if="!registrationAvailable">Waiting for the FMS services needed for map assignment.</p>
          <p v-else-if="original && mapLocked">Map changes require an idle robot and a current fleet update.</p>
          <p v-else>Assignment does not load a map or set the robot’s position.</p>
        </template>
        <p v-else-if="robotMapAssignment === null">Waiting for FMS Server capabilities…</p>
        <p v-else>Map assignment is unavailable on this server.</p>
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
      <p v-if="original && !original.registrationId" role="status">FMS did not provide a registration ID.</p>
      <div v-if="missionIds.length" class="mission-links">
        <RouterLink v-for="missionId in missionIds" :key="missionId"
                    :to="{ name: 'missions', query: { missionId } }" @click="emit('close')">{{ missionId }}</RouterLink>
      </div>
      <div v-if="warning" class="map-warning" role="status">
        <p>Working map · {{ warning.details.from || 'Unassigned' }} → {{ warning.details.to }}</p>
        <p>{{ warning.details.count }} addressed missions will stay on the original map.</p>
        <p>{{ warning.details.missionIds.join(', ') }}</p>
        <div class="line">
          <NButton size="small" @click="warning = null">Cancel map change</NButton>
          <NButton size="small" type="warning" @click="confirmAssignment">Confirm map change</NButton>
        </div>
      </div>
      <div class="line footer">
        <NPopconfirm v-if="original" positive-text="Delete" negative-text="Cancel" @positive-click="remove">
          <template #trigger><NButton size="small" type="error" secondary :disabled="locked">Delete robot</NButton></template>
          Delete robot "{{ original.id }}" from the fleet?
        </NPopconfirm>
        <NButton size="small" style="margin-left:auto" :disabled="busy" @click="emit('close')">Cancel</NButton>
        <NButton size="small" type="primary" attr-type="submit" :disabled="locked || (!original && !registrationAvailable)">
          {{ original ? 'Save' : 'Register' }}
        </NButton>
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
.mission-links { display: flex; flex-wrap: wrap; gap: 8px; color: var(--ui-link); }
.map-warning { padding: 10px 12px; margin-top: 14px; background: var(--ui-raised); border: 1px solid var(--ui-border); }
@media (max-width: 440px) { .fields { grid-template-columns: 1fr; } }
</style>
