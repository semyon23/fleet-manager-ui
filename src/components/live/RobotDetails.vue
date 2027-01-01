<script setup>
import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { useRobotsStore } from '../../stores/robots'
import { useRobotCommands } from '../../stores/robotCommands'
import { usePositionStatus } from '../../composables/usePositionStatus'
import { positionInfo, positionAge } from '../../lib/livePositions'
import { NButton, NModal } from 'naive-ui'
import { nextRoutePoint, releasedEnd, remainingStops } from '../../lib/robotRoutes'
import { useAlarmsStore } from '../../stores/alarms'
import { availabilityOf } from '../../lib/availability'
import { attentionText } from '../../lib/robotAttention'
import RobotBattery from '../robots/RobotBattery.vue'
import RobotLoads from '../robots/RobotLoads.vue'
import { severityOf } from '../../lib/alarms'
import { formatEventTime } from '../../lib/journal'
import FleetStatusTag from '../FleetStatusTag.vue'
import DiagnosticsPanel from '../robots/DiagnosticsPanel.vue'
import CommandStatus from '../robots/CommandStatus.vue'
import { useBackendHealth } from '../../composables/useBackendHealth'
import { useOperatorAssessment } from '../../composables/useOperatorAssessment'
import { assessmentIssue } from '../../lib/operatorCommand'
import { getRouteAssessment } from '../../api/operatorCommands'
import { assignmentLocked, displayMapId, mapMismatch } from '../../lib/robotMaps'
import PlaceRobotDialog from '../PlaceRobotDialog.vue'
import TrafficDetails from './TrafficDetails.vue'

const { robotMapAssignment } = useBackendHealth()
const props = defineProps({
  robot: { type: Object, required: true },
  route: Object,
  nextMission: String,
  map: Object,
  diagnosis: { type: Object, required: true },
  attention: Object,
  snapshot: { type: Object, required: true },
  positioned: Boolean,
  stale: Boolean,
  routesStale: Boolean,
  controlReport: Object,
  nodes: Map,
})
defineEmits(['locate', 'robot'])
const alarms = useAlarmsStore()
const robots = useRobotsStore()
const commands = useRobotCommands()
const command = computed(() => {
  const entry = commands.entries.get(props.robot.id)
  return entry?.registrationId === props.robot.registrationId ? entry : null
})
const { assessment, result: recovery, refresh: refreshAssessment } = useOperatorAssessment(() => props.robot)
const ready = kind => !assessmentIssue(props.robot, kind, assessment.value)
const assessedAction = computed(() => props.robot.paused ? 'resume' : 'pause')
const routeAssessment = shallowRef(null)
const routeKey = computed(() => assessment.value && [assessment.value.assessmentId, props.robot.track, props.robot.mission].join('|'))
watch(routeKey, () => { routeAssessment.value = null })

async function checkRouteAssessment() {
  const key = routeKey.value
  if (!key || !props.robot.mission || routeAssessment.value?.loading) return
  routeAssessment.value = { loading: true }
  try {
    const data = await getRouteAssessment(props.robot.id, props.robot.mission)
    if (key === routeKey.value) routeAssessment.value = { data }
  } catch (error) {
    if (key === routeKey.value) routeAssessment.value = { error: error.message }
  }
}
const { now } = usePositionStatus()
const position = computed(() => positionInfo(toRaw(props.robot), now.value.getTime(), robots.pollSeconds))
const active = computed(() => alarms.activeByRobot.get(props.robot.id)?.items ?? [])
const alarmsStale = computed(() => alarms.staleAt(now.value.getTime()))
const state = computed(() => availabilityOf(props.robot))
const mission = computed(() => props.snapshot.mission)
const stops = computed(() => {
  if (!props.nodes || props.map?.id !== props.robot.mapId || props.stale) return []
  return remainingStops(props.routesStale ? null : props.route, mission.value)
    .map(step => ({ ...step, object: props.nodes.get(step.id) }))
})
const step = computed(() => {
  const index = mission.value?.currentStep
  if (Number.isInteger(index) && mission.value.steps[index]) {
    return { number: index + 1, total: mission.value.steps.length, target: mission.value.steps[index].nodeId }
  }
  if (!props.stale && !props.routesStale && props.route && props.route.missionId === props.robot.mission && props.route.stepIndex >= 0) {
    return { number: props.route.stepIndex + 1, target: props.route.goals[0] }
  }
  return null
})
const traffic = computed(() => {
  const route = props.route
  const outdated = props.stale || props.routesStale
  const next = route && !outdated ? nextRoutePoint(route) : null
  const end = !outdated && releasedEnd(route)
  const finalId = mission.value?.steps.at(-1)?.nodeId || (!outdated && route?.goals.at(-1))
  const station = finalId && props.map?.id === props.robot.mapId && props.map.stations?.find(s => s.id === finalId)
  return {
    next: next && props.nodes?.has(next.id) ? next : null, finalId, station,
    end: end && props.nodes?.has(end) ? end : null,
    source: outdated ? 'Last known route' : !route ? 'Route unavailable'
      : route.progressSource === 'mission_stream' ? 'Mission stream'
      : route.progressSource === 'scoped_read' ? 'Control snapshot' : 'Source not reported',
  }
})
const reason = computed(() => {
  if (props.attention) return attentionText(props.attention)
  if (props.diagnosis.kind !== 'unexplained') return props.diagnosis.title
  if (props.snapshot.status === 'loading') return 'Checking the current mission step…'
  if (props.snapshot.status === 'unavailable') return 'Current mission details unavailable'
  return props.diagnosis.title
})
const diagnostics = ref('')
const placing = ref(false)
</script>

<template>
  <div class="summary">
    <div class="line">
      <FleetStatusTag :color="state.color" size="small">{{ state.label }}</FleetStatusTag>
      <RobotBattery :robot="robot" :stale="stale" />
    </div>
    <p class="reason" aria-live="polite">{{ reason }}</p>
    <RouterLink v-if="attention?.alarmId" class="jump"
                :to="{ name: 'events', query: { alarmId: attention.alarmId, robotId: robot.id } }">Open alarm</RouterLink>
    <button v-else-if="attention" class="jump" @click="diagnostics = 'overview'">Open diagnostics</button>
    <time v-if="robot.lastStateAt" :datetime="robot.lastStateAt">{{ stale ? 'Last report' : 'Updated' }} · {{ formatEventTime(robot.lastStateAt) }}</time>
    <div v-for="(item, i) in robot.availability?.reasons" :key="i" class="muted">{{ item.message || item.code }}</div>
  </div>

  <section v-if="active.length || alarmsStale || !alarms.hasLoaded" aria-label="Robot alarms">
    <h3>{{ alarmsStale && alarms.hasLoaded ? 'Last known alarms' : 'Active alarms' }} · {{ alarms.hasLoaded ? active.length : '—' }}</h3>
    <p v-if="alarmsStale || !alarms.hasLoaded" class="muted">
      {{ alarmsStale ? 'Alarm updates unavailable' : 'Checking alarms…' }}
      <time v-if="alarms.checkedAt"> · {{ formatEventTime(alarms.checkedAt) }}</time>
    </p>
    <div v-for="alarm in active.slice(0, 2)" :key="alarm.id" class="alarm" :style="{borderColor: severityOf(alarm).color}">
      <div class="alarm-status">
        <span>{{ severityOf(alarm).label }}</span>
        <span class="muted">{{ alarm.acknowledgedAt ? 'Acknowledged' : 'Not acknowledged' }}</span>
      </div>
      <RouterLink :to="{ name: 'events', query: { alarmId: alarm.id, robotId: robot.id } }"
                  :title="alarm.code">{{ alarm.title || alarm.code }}</RouterLink>
      <time :datetime="alarm.createdAt">{{ formatEventTime(alarm.createdAt) }}</time>
    </div>
    <button v-if="active.length > 2" class="all-alarms" @click="diagnostics = 'alarms'">Show all alarms</button>
  </section>

  <section>
    <h3>{{ stale ? 'Last reported mission' : 'Current mission' }}</h3>
    <div v-if="robot.mission" class="line">
      <span>{{ robot.mission }}</span>
      <RouterLink :to="{ name: 'missions', query: { missionId: robot.mission } }">Open mission</RouterLink>
    </div>
    <p v-else class="muted">{{ robot.lastStateAt ? 'No mission' : '—' }}</p>
    <template v-if="step">
      <div class="line"><span>Step</span><span>{{ step.number }}<template v-if="step.total"> / {{ step.total }}</template></span></div>
      <div v-if="!map && step.target" class="line"><span>Destination</span><span>{{ step.target }}</span></div>
    </template>
  </section>

  <RobotLoads :robot="robot" :mission="mission" :stale="stale" />

  <TrafficDetails v-if="controlReport" :report="controlReport" @robot="$emit('robot', $event)" />
  <section v-if="map && robot.mission && !stale" :aria-label="controlReport ? 'Route destinations' : 'Traffic'">
    <h3>{{ controlReport ? 'Route destinations' : 'Traffic' }}</h3>
    <div v-if="!controlReport && traffic.next" class="line">
      <span>{{ traffic.next.pending ? 'Next planned node' : 'Next released node' }}</span><span>{{ traffic.next.id }}</span>
    </div>
    <div v-if="!controlReport && traffic.end" class="line">
      <span>Released end</span><span>{{ traffic.end }}</span>
    </div>
    <div v-if="step?.target" class="line"><span>Current goal</span><span>{{ step.target }}</span></div>
    <div v-if="traffic.station || (traffic.finalId && traffic.finalId !== step?.target)" class="line">
      <span>{{ traffic.station ? 'Final station' : 'Final goal' }}</span>
      <span>{{ traffic.station?.name || traffic.finalId }}</span>
    </div>
    <div v-if="!controlReport" class="line muted"><span>Progress</span><span>{{ traffic.source }}</span></div>
    <details v-if="stops.length" :key="robot.mission" class="stops">
      <summary>Route details · {{ stops.length }} remaining</summary>
      <button v-for="stop in stops" :key="stop.number" :disabled="!stop.object"
              @click="$emit('locate', stop.object)">
        <span>{{ stop.number }}</span>
        <span>{{ stop.id }}{{ stop.object?.raw.name ? ' · ' + stop.object.raw.name : '' }}
          <small v-if="!stop.object">Not on this map</small>
          <small v-else-if="stop.actions">{{ stop.actions.map(a => a.actionType).join(', ') || 'Move' }}</small>
        </span>
      </button>
    </details>
    <div v-if="nextMission" class="line">
      <span>Next mission</span>
      <RouterLink :to="{ name: 'missions', query: { missionId: nextMission } }">{{ nextMission }}</RouterLink>
    </div>
  </section>

  <section>
    <h3>{{ stale || position?.stale ? 'Last known position' : 'Position' }}</h3>
    <template v-if="mapMismatch(robot) || (robot.assignedMapId && !robot.mapId)">
      <p v-if="mapMismatch(robot)" class="mismatch">Map mismatch · Check the robot’s location before assigning a mission.</p>
      <div class="line"><span>Assigned map</span><span>{{ robot.assignedMapId }}</span></div>
      <div class="line"><span>Current map</span><span>{{ robot.mapId || 'No report' }}</span></div>
    </template>
    <div v-else class="line">
      <span>Map</span>
      <span>{{ displayMapId(robot) || '—' }}<small v-if="robotMapAssignment && !robot.assignedMapId" class="muted"> · Not assigned</small></span>
    </div>
    <template v-if="positioned">
      <div v-if="position" class="line">
        <span>{{ position.source === 'MQTT' ? 'MQTT received' : 'REST state' }}</span>
        <span>{{ positionAge(position.age) }}</span>
      </div>
      <div class="line"><span>X, Y</span><span>{{ robot.x.toFixed(2) }}, {{ robot.y.toFixed(2) }} m</span></div>
      <div class="line"><span>Heading</span><span>{{ (robot.theta * 180 / Math.PI).toFixed(1) }}°</span></div>
    </template>
    <p v-else class="muted">Position unavailable</p>
    <div class="line"><span>Last node</span><span>{{ robot.lastNodeId || '—' }}</span></div>
  </section>

  <div class="actions">
    <NButton v-if="!attention || attention.alarmId" size="small" @click="diagnostics = 'overview'">Diagnostics</NButton>
    <slot name="actions" :assessment="assessment" :ready="ready" />
    <NButton size="small" :disabled="stale || assignmentLocked(robot) || robot.lifecycle !== 'ACTIVE' ||
             commands.blocked(robot, 'position') || !ready('position')" @click="placing = true">Place on node</NButton>
  </div>
  <CommandStatus v-if="command && !placing" :entry="command" dismissible
    @dismiss="commands.dismiss(robot.id)" @recheck="commands.readAgain(robot.id)" />
  <details v-if="robot.registrationId" class="command-warning">
    <summary>Command readiness · {{ assessment?.stage || (recovery.error ? 'Unavailable' : 'Checking…') }}</summary>
    <p v-if="recovery.error">{{ recovery.error }}</p>
    <template v-if="assessment">
      <p>{{ assessment.fresh ? 'Fresh State' : 'Waiting for fresh State' }}</p>
      <p v-if="!ready(assessedAction)">{{ assessedAction === 'pause' ? 'Pause' : 'Resume' }} · {{ assessment.actions[assessedAction].reasonCode || 'Unavailable' }}</p>
      <p v-if="!ready('position')">Position · {{ assessment.actions.position.reasonCode || 'Unavailable' }}</p>
      <button v-if="robot.mission" class="jump" :disabled="routeAssessment?.loading" @click="checkRouteAssessment">
        Check route recovery
      </button>
      <p v-if="routeAssessment?.loading">Checking the mission route…</p>
      <p v-else-if="routeAssessment?.data">
        {{ routeAssessment.data.granted ? 'Route confirmed' : 'Route unavailable' }} ·
        {{ routeAssessment.data.reasonCode || routeAssessment.data.reason }}
      </p>
      <p v-else-if="routeAssessment"> {{ routeAssessment.error || 'Route assessment unavailable' }} </p>
    </template>
    <button class="jump" @click="refreshAssessment">Refresh assessment</button>
  </details>
  <p v-if="stale" class="command-warning">
    {{ robot.paused ? 'Resume and placement require' : 'Placement requires' }} a new robot state.
  </p>
  <PlaceRobotDialog v-if="placing" :robot="robot" :assessment="assessment" @close="placing = false" />
  <NModal :show="!!diagnostics" preset="card" :title="'Diagnostics · ' + robot.id"
          style="width: min(790px, 96vw)" :bordered="true" @update:show="v => !v && (diagnostics = '')">
    <DiagnosticsPanel v-if="diagnostics" :initial-tab="diagnostics" :robot="robot" :snapshot="snapshot"
                      :active="active" :stale="stale" :positioned="positioned" :diagnosis="diagnosis"
                      :route="route" :routes-stale="routesStale" :next-mission="nextMission" />
  </NModal>
</template>

<style scoped>
.summary, section { padding: 13px 15px; border-bottom: 1px solid var(--ui-border); }
.line, .actions { display: flex; align-items: center; gap: 8px; }
.line { justify-content: space-between; min-height: 24px; font-variant-numeric: tabular-nums; }
.line > span:last-child { text-align: right; }
.line > span:first-child:not(.status-tag), h3, .muted, time { color: var(--ui-muted); }
h3 { font-size: 12px; margin-bottom: 5px; font-weight: 400; }
.mismatch { color: light-dark(#995405, #ffbe6a); }
.reason { margin-top: 9px; }
.jump { display: block; padding-block: 4px; font-size: 12px; }
.jump:hover { text-decoration: underline; }
time { font-size: 11px; }
a, button { color: var(--ui-link); white-space: nowrap; cursor: pointer; }
a:hover { text-decoration: underline; }
.stops summary { color: var(--ui-link); padding: 6px 0; cursor: pointer; }
.stops button { display: grid; grid-template-columns: 24px minmax(0, 1fr); text-align: left; width: 100%; padding: 6px; white-space: normal; border-top: 1px solid var(--ui-border); }
.stops button:hover:enabled { background: var(--ui-hover); }
.stops button:disabled, .stops small { color: var(--ui-muted); cursor: default; }
.stops small { display: block; font-size: 12px; }
.actions { flex-wrap: wrap; padding: 14px; }
.command-status, .command-warning { padding: 0 14px 12px; }
.command-warning { font-size: 12px; color: var(--ui-muted); }
.alarm { margin-top: 8px; padding-left: 9px; border-left: 2px solid; }
.alarm-status { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 5px; font-size: 12px; }
.alarm a { display: block; white-space: normal; overflow-wrap: anywhere; }
.all-alarms { margin-top: 8px; }
</style>
