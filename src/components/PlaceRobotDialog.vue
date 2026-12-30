<script setup>
import { ref, shallowRef, computed, watch, onUnmounted } from 'vue'
import { NModal, NSelect, NInputNumber, NButton } from 'naive-ui'
import { getMap } from '../api/maps'
import { getRobot, setPosition } from '../api/robots'
import { useMapsStore } from '../stores/maps'
import { useRobotsStore } from '../stores/robots'
import { usePositionStatus } from '../composables/usePositionStatus'
import { stateIsFresh } from '../lib/livePositions'
import { useBackendHealth } from '../composables/useBackendHealth'
import { assignmentLocked, mapChoices } from '../lib/robotMaps'
import { headingFromPoint, localizationReport, placementTarget } from '../lib/robotPlacement'
import { selectableNodes } from '../lib/mapInspection'
import { radToDeg } from '../lib/geometry'
import MapNodePicker from './maps/MapNodePicker.vue'

const props = defineProps({ robot: { type: Object, required: true } })
const emit = defineEmits(['close'])
const maps = useMapsStore()
const robots = useRobotsStore()
const { now } = usePositionStatus()
const { robotMapAssignment } = useBackendHealth()
const { id, createdAt, manufacturer, serialNumber, assignedMapId } = props.robot
const initial = { id, createdAt, manufacturer, serialNumber, assignedMapId }
const panel = ref(null)
const mapId = ref(initial.assignedMapId || (maps.saved(props.robot.mapId) ? props.robot.mapId : null))
const map = shallowRef(null)
const nodeId = ref(null)
const heading = ref(null)
const pointing = ref(false)
const error = ref('')
const submitting = ref(false)
const sent = shallowRef(null)
const expired = ref(false)
const locked = computed(() => submitting.value || !!sent.value)
const nodes = computed(() => map.value && selectableNodes(map.value))
const node = computed(() => nodes.value?.nodes.get(nodeId.value))
const preview = computed(() => heading.value ?? (node.value?.raw.theta != null ? radToDeg(node.value.raw.theta) : null))
const nodeOptions = computed(() => nodes.value?.items.map(p => ({ label: p.name, value: p.id })) || [])
const report = computed(() => {
  if (!sent.value || robots.lastPollError) return null
  return changed(props.robot) ? 'Robot or assignment changed. Check the latest state.' : localizationReport(props.robot, sent.value)
})
let refresh, timeout
let closed = false
onUnmounted(() => { closed = true; clearTimeout(refresh); clearTimeout(timeout) })

function changed(robot) {
  return Object.keys(initial).some(key => robot[key] !== initial[key])
}

function blocked(robot, time = Date.now()) {
  if (!robot || changed(robot)) {
    return 'Robot or assignment changed. Reopen this dialog.'
  }
  if (robotMapAssignment.value !== false && !robot.assignedMapId) return 'Assign a map in Configuration first.'
  if (robot.assignedMapId && robot.assignedMapId !== mapId.value) return 'Check the assigned map.'
  if (robot.lifecycle !== 'ACTIVE' || robot.connection !== 'ONLINE' || assignmentLocked(robot) || robots.lastPollError) {
    return 'The robot must be online, stationary and free of missions.'
  }
  if (!stateIsFresh(robot, time, robots.pollSeconds)) return 'Waiting for a new robot state.'
  return ''
}
const blockedReason = computed(() => blocked(props.robot, now.value.getTime()))

function choose(id) {
  nodeId.value = id
  heading.value = null
  pointing.value = false
  error.value = ''
}
function setDirection() {
  pointing.value = !pointing.value
  if (pointing.value) panel.value.scrollTop = panel.value.scrollHeight
}
function aim(point) {
  const angle = headingFromPoint(node.value, point)
  if (angle == null) return
  heading.value = angle
  pointing.value = false
}

watch(mapId, async (id, _, cleanup) => {
  let stopped = false
  cleanup(() => { stopped = true })
  map.value = null
  choose(null)
  if (!id) return
  try {
    const current = await getMap(id)
    if (stopped) return
    if (current.id !== id) throw new Error('FMS returned a different map.')
    map.value = current
  } catch (e) {
    if (!stopped) error.value = e.message || 'Published map unavailable.'
  }
}, { immediate: true })

async function submit() {
  if (!node.value || blocked(props.robot) || locked.value || pointing.value) return
  submitting.value = true
  error.value = ''
  const target = placementTarget(map.value, node.value, heading.value)
  let request
  try {
    const [current, fresh] = await Promise.all([getMap(mapId.value), getRobot(initial.id)])
    if (closed) return
    if (current.id !== mapId.value || current.version !== map.value.version) {
      choose(null)
      map.value = current.id === mapId.value ? current : null
      error.value = 'Map changed. Check the published map and select the node again.'
      return
    }
    error.value = blocked(fresh) || blocked(robots.byId.get(initial.id))
    if (error.value) return
    request = { ...target, previousState: fresh.lastStateAt, sentAt: Date.now() }
    await setPosition(initial.id, target.command)
    sent.value = request
  } catch (e) {
    if (request && ['NETWORK', 'TIMEOUT'].includes(e.code)) {
      sent.value = request
      error.value = 'No response. Check telemetry before repeating the command.'
    } else {
      error.value = e.details ? Object.values(e.details).join(' · ') : e.message || 'Position request failed.'
    }
  } finally {
    submitting.value = false
    if (!closed && sent.value) {
      refresh = setTimeout(robots.pollOnce, 1000)
      timeout = setTimeout(() => { expired.value = true }, Math.max(15000, robots.pollSeconds * 2000))
    }
  }
}
</script>

<template>
  <NModal show preset="card" :title="'Place ' + robot.id + ' on a node'" style="width: min(990px, 96vw)"
          :mask-closable="false" :closable="!submitting" :close-on-esc="!submitting" @update:show="v => !v && emit('close')">
    <div ref="panel" class="placement">
      <div class="settings">
        <p>Only set the position when the robot is stationary at the selected node with this map loaded.</p>
        <label>{{ initial.assignedMapId ? 'Assigned map' : 'Map' }}
          <NSelect v-model:value="mapId" :options="mapChoices(maps.maps)" placeholder="Select a map"
                   :disabled="locked || !!initial.assignedMapId || robotMapAssignment !== false" />
        </label>
        <p v-if="robot.mapId && robot.mapId !== mapId" class="warning">Robot reports {{ robot.mapId }}. Check the physical location.</p>
        <p v-if="map?.meta.origin[2]" class="warning">Rotated origin. Check the reference frame. FMS ignores the origin rotation.</p>
        <label>Node
          <NSelect :value="nodeId" :options="nodeOptions" filterable placeholder="Select a node" @update:value="choose"
                   :disabled="locked || !map" />
        </label>
        <label>Heading, °
          <NInputNumber v-model:value="heading" :min="-180" :max="180" clearable placeholder="Auto"
                        :disabled="locked || !node || pointing" />
        </label>
        <NButton size="small" :disabled="locked || !node" :type="pointing ? 'primary' : 'default'" @click="setDirection">
          {{ pointing ? 'Cancel direction' : 'Set heading on map' }}
        </NButton>
        <small>Auto uses the node heading or the previous heading. Right is 0°, up is 90°.</small>
      </div>
      <MapNodePicker v-if="map" :key="map.id + ':' + map.version" aria-label="Placement map"
                     :map="map" :destinations="nodes" :selected-id="nodeId" :locked="locked" :pointing="pointing"
                     intent="Select node" @choose="choose" @point="aim">
        <template #default="{ at }">
          <g v-if="node" :transform="at(node)" pointer-events="none">
            <circle r="13" fill="#3269ad" stroke="white" stroke-width="2"/>
            <path v-if="preview != null" :transform="'rotate(' + -preview + ')'" d="M-5-5L26 0L-5 5Z" fill="#ffac46" stroke="#573e1d"/>
            <circle r="3" fill="white"/>
          </g>
        </template>
        <template #hint>
          <span>{{ pointing ? 'Click in the direction the robot faces' : 'Published map · v' + map.version }}</span>
          <span v-if="node">{{ node.id }} · {{ preview == null ? 'Auto' : Math.round(preview) + '°' }}</span>
        </template>
      </MapNodePicker>
      <div v-else class="empty">{{ mapId && !error ? 'Loading published map…' : 'No map selected' }}</div>
    </div>
    <template #footer>
      <div class="actions">
        <div>
          <p v-if="error" role="alert" class="warning">{{ error }}</p>
          <p v-if="sent" role="status">{{ report || (expired ? 'Localization unconfirmed. Check the robot state.' :
            (error ? 'Waiting for telemetry…' : 'Command sent. Waiting for a new robot state…')) }}</p>
          <p v-else-if="blockedReason || (map && !nodeOptions.length)" class="warning">{{ blockedReason || 'No nodes on this map.' }}</p>
        </div>
        <NButton :disabled="submitting" @click="emit('close')">{{ sent ? 'Close' : 'Cancel' }}</NButton>
        <NButton v-if="!sent" type="primary" :loading="submitting" :disabled="!node || pointing || !!blockedReason" @click="submit">Place</NButton>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.placement { display: grid; grid-template-columns: minmax(0, 265px) minmax(0, 1fr); gap: 18px; max-height: 65dvh; overflow-y: auto; }
.settings { min-width: 0; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 12px; font-size: 13px; }
.settings p, small, label { color: var(--ui-muted); }
label { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
.placement > section, .empty { min-height: clamp(320px, 52dvh, 550px); }
.empty { display: grid; place-items: center; background: var(--ui-canvas); }
.actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.actions div { margin-right: auto; overflow-wrap: anywhere; }
.warning, .settings .warning { color: light-dark(#995405, #ffbe6a); }
@media (max-width: 720px) { .placement { grid-template-columns: minmax(0, 1fr); } }
</style>
