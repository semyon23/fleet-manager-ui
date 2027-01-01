<script setup>
import { ref, shallowRef, computed, watch, onUnmounted } from 'vue'
import { NModal, NSelect, NInputNumber, NButton } from 'naive-ui'
import { getMap, getMapApplication } from '../api/maps'
import { getRobot } from '../api/robots'
import { useMapsStore } from '../stores/maps'
import { useRobotsStore } from '../stores/robots'
import { useRobotCommands } from '../stores/robotCommands'
import { usePositionStatus } from '../composables/usePositionStatus'
import { stateIsFresh } from '../lib/livePositions'
import { useBackendHealth } from '../composables/useBackendHealth'
import { assignmentLocked, mapChoices } from '../lib/robotMaps'
import { registrationOf, sameRegistration } from '../lib/fleet'
import { destinationsUnchanged, reviewDestinations } from '../lib/reviewedDestinations'
import { headingFromPoint, placementTarget } from '../lib/robotPlacement'
import { assessmentIssue } from '../lib/operatorCommand'
import { networkForMap } from '../lib/mapApplication'
import { useMapApplication } from '../composables/useMapApplication'
import { selectableNodes } from '../lib/mapInspection'
import { radToDeg } from '../lib/geometry'
import MapNodePicker from './maps/MapNodePicker.vue'
import CommandStatus from './robots/CommandStatus.vue'

const props = defineProps({ robot: { type: Object, required: true }, assessment: Object })
const emit = defineEmits(['close'])
const maps = useMapsStore()
const robots = useRobotsStore()
const commands = useRobotCommands()
const { now } = usePositionStatus()
const { robotMapAssignment } = useBackendHealth()
const initial = { ...registrationOf(props.robot), assignedMapId: props.robot.assignedMapId }
const reviewedAssessment = props.assessment
const panel = ref(null)
const mapId = ref(initial.assignedMapId || (maps.saved(props.robot.mapId) ? props.robot.mapId : null))
const map = shallowRef(null)
const { network: appliedNetwork, state: application } = useMapApplication(() => map.value)
const nodeId = ref(null)
const heading = ref(null)
const pointing = ref(false)
const error = ref('')
const submitting = ref(false)
const sent = shallowRef(null)
const locked = computed(() => submitting.value || !!sent.value)
const nodes = computed(() => map.value && selectableNodes(map.value))
const node = computed(() => nodes.value?.nodes.get(nodeId.value))
const preview = computed(() => heading.value ?? (node.value?.raw.theta != null ? radToDeg(node.value.raw.theta) : null))
const nodeOptions = computed(() => nodes.value?.items.map(p => ({ label: p.name, value: p.id })) || [])
let closed = false
onUnmounted(() => { closed = true })

function changed(robot) {
  return !sameRegistration(initial, robot) || initial.assignedMapId !== robot.assignedMapId
}

function blocked(robot, time = Date.now()) {
  if (!robot || changed(robot)) {
    return 'Robot or assignment changed. Reopen this dialog.'
  }
  if (commands.blocked(robot, 'position')) return 'Check the previous command in Robot details.'
  if (robotMapAssignment.value !== false && !robot.assignedMapId) return 'Assign a map in Configuration first.'
  if (robot.assignedMapId && robot.assignedMapId !== mapId.value) return 'Check the assigned map.'
  if (robot.lifecycle !== 'ACTIVE' || robot.connection !== 'ONLINE' || assignmentLocked(robot) || robots.lastPollError) {
    return 'The robot must be online, stationary and free of missions.'
  }
  if (!stateIsFresh(robot, time, robots.pollSeconds)) return 'Waiting for a new robot state.'
  if (!reviewedAssessment || props.assessment?.assessmentId !== reviewedAssessment.assessmentId)
    return 'Recovery assessment changed. Reopen placement.'
  if (map.value?.mapInstanceId && (!appliedNetwork.value || !application.value.data.inputsAvailable))
    return 'Waiting for Control to apply this map version.'
  const target = map.value && { command: { mapId: map.value.id }, mapVersion: map.value.version, mapInstanceId: map.value.mapInstanceId }
  return assessmentIssue(robot, 'position', props.assessment, target)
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
  const target = { ...placementTarget(map.value, node.value, heading.value),
    mapVersion: map.value.version, mapInstanceId: map.value.mapInstanceId }
  const ids = [target.command.nodeId]
  const reviewed = reviewDestinations(map.value, nodes.value.nodes, ids)
  const track = props.robot.track
  try {
    const [current, fresh, applied] = await Promise.all([
      getMap(mapId.value), getRobot(initial.id), target.mapInstanceId ? getMapApplication(map.value) : null,
    ])
    if (closed) return
    if (current.id !== mapId.value || !destinationsUnchanged(reviewed, current, selectableNodes(current).nodes, ids)) {
      choose(null)
      map.value = current.id === mapId.value ? current : null
      error.value = 'Map changed. Check the published map and select the node again.'
      return
    }
    if (target.mapInstanceId && (!networkForMap(current, applied) || !applied.inputsAvailable)) {
      error.value = 'Control has not applied the selected map version.'
      return
    }
    error.value = blocked(fresh) || blocked(robots.byId.get(initial.id))
    if (error.value) return
    if (robots.byId.get(initial.id).track === track) {
      sent.value = commands.send(fresh, 'position', target, reviewedAssessment)
    }
    if (!sent.value) error.value = 'Robot state changed. Check the latest state before placing.'
  } catch (e) {
    error.value = e.details ? Object.values(e.details).join(' · ') : e.message || 'Position request failed.'
  } finally {
    submitting.value = false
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
          <p v-if="sent && (changed(robot) || robot.lifecycle !== 'ACTIVE')" role="status">Robot or assignment changed. Check the latest state.</p>
          <CommandStatus v-else-if="sent" :entry="sent" @recheck="commands.readAgain(robot.id)" />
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
