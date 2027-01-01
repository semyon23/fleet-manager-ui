<script setup>
import { computed, shallowRef, ref, reactive } from 'vue'
import { NButton, NModal, NPopconfirm, useMessage } from 'naive-ui'
import { getMission, cancelMission } from '../api/missions'
import { usePositionStatus } from '../composables/usePositionStatus'
import { useRobotsStore } from '../stores/robots'
import { missionLimits } from '../composables/useMissionLimits'
import { monitorMission, robotIssue, systemMoveType } from '../lib/missionMonitor'
import { useMissionAssignment } from '../composables/useMissionAssignment'
import { useMissionTimeline } from '../composables/useMissionTimeline'
import { useMapsStore } from '../stores/maps'
import { useMissionPolling } from '../composables/useMissionPolling'
import { stateOf, PRIORITIES, progressOf, formatDuration, canCancel, isFinished } from '../lib/missions'
import { formatEventTime } from '../lib/journal'
import { statusLabel } from '../lib/trafficLabels'
import FleetStatusTag from './FleetStatusTag.vue'
import MissionExecution from './missions/MissionExecution.vue'
import MissionCargo from './missions/MissionCargo.vue'
import MissionAssignment from './missions/MissionAssignment.vue'
import { canCopyLoads } from '../lib/missionLoads'

const props = defineProps({
  missionId: { type: String, required: true }, report: Object, queueError: Boolean,
})
const emit = defineEmits(['close', 'changed', 'copy'])
const msg = useMessage()
const mission = shallowRef(null)
const maps = useMapsStore()
const checkedAt = ref(Date.now())
const error = ref('')
const canceling = ref(false)
const cancellationAccepted = ref(false)
const execution = ref(false)
const { now } = usePositionStatus()
const robots = useRobotsStore()
const stale = computed(() => !!error.value || props.queueError)
const time = computed(() => stale.value || isFinished(mission.value) ? checkedAt.value : Math.max(checkedAt.value, now.value.getTime()))
const status = computed(() => {
  const m = mission.value
  const source = props.report?.source
  const same = source && ['id', 'robotId', 'mapId', 'state', 'updatedAt', 'currentStep'].every(k => m[k] === source[k])
  const issue = robots.lastPollError ? '' : robotIssue(m, robots.byId.get(m.robotId))
  return monitorMission(m, time.value, missionLimits.value, issue, same ? props.report.link : undefined)
})
const timing = computed(() => status.value.times)
const progress = computed(() => progressOf(mission.value))
const target = computed(() => mission.value.currentStep == null ? mission.value.steps[0]?.nodeId : progress.value.nodeId)
const clearingFor = computed(() => {
  const id = mission.value.relatedMissionId || mission.value.transitYield?.waitingMissionId
  return typeof id === 'string' ? id.trim() : ''
})
const systemMove = computed(() => mission.value && systemMoveType(mission.value))
const sources = { UI: 'Operator', MES: 'MES', SYSTEM: 'System', UNKNOWN: 'Unknown' }
const timeline = reactive(useMissionTimeline(mission, execution))
const destination = computed(() => {
  const id = target.value
  const map = maps.saved(mission.value.mapId)
  const name = map?.stations?.find(s => s.id === id)?.name || map?.waypoints?.find(p => p.id === id)?.name
  return name ? id + ' · ' + name : id
})
async function rereadMission(stopped) {
  try {
    const next = await getMission(props.missionId)
    if (stopped()) return
    if (next.id !== props.missionId) throw new Error('Mission ID mismatch')
    // The database can briefly lag behind Control after POST /cancel.
    if (cancellationAccepted.value && canCancel(next)) return true
    if (Number.isInteger(next.missionRevision) && next.missionRevision < mission.value?.missionRevision) return true
    mission.value = next
    checkedAt.value = Date.now()
    error.value = ''
    return !isFinished(next)
  } catch (e) {
    if (!stopped()) error.value = e.status === 404 ? 'Mission not found' : e.message || 'Mission updates unavailable'
    return e.status !== 404
  }
}
const refresh = useMissionPolling(() => !canceling.value && !isFinished(mission.value), rereadMission)
const { state: assignmentState, data: assignment, refresh: refreshAssignment } = useMissionAssignment(mission, rereadMission)

async function cancel() {
  if (error.value || canceling.value || !canCancel(mission.value)) return
  canceling.value = true
  try {
    const result = await cancelMission(props.missionId)
    if (result.id !== props.missionId || !['CANCELED', 'CANCELING'].includes(result.state)) {
      throw new Error('Cancellation not confirmed. Check the mission state.')
    }
    cancellationAccepted.value = true
    mission.value = result
    checkedAt.value = Date.now()
    msg.success(result.state === 'CANCELING' ? 'Cancellation requested. Waiting for the robot.' : 'Mission canceled')
    emit('changed')
  } catch (e) {
    msg.error(e.message || 'Could not cancel this mission')
  } finally {
    canceling.value = false
  }
}
</script>

<template>
  <aside role="dialog" aria-label="Mission details" @keydown.esc="$emit('close')">
    <header>
      <h2>{{ missionId }}</h2>
      <button aria-label="Close mission details" @click="$emit('close')">×</button>
    </header>
    <section v-if="error" role="alert">{{ error }} {{ mission ? '· Last known mission data' : '' }} <button @click="refresh">Retry</button></section>
    <section v-else-if="!mission">Loading mission…</section>
    <template v-if="mission">
      <section>
        <p>{{ mission.name }}</p>
        <p v-if="systemMove" class="system">System move · {{ systemMove }}
          <span v-if="mission.serviceReasonCode"> · {{ statusLabel(mission.serviceReasonCode) }}</span>
          <span v-if="mission.yieldFrom"> · from {{ mission.yieldFrom }}</span>
          <span v-if="clearingFor"> · {{ systemMove === 'Clear path' ? 'Clearing route for' : 'Related mission' }}
            <RouterLink :to="{ name: 'missions', query: { missionId: clearingFor } }">{{ clearingFor }}</RouterLink>
          </span>
        </p>
        <div class="state">
          <FleetStatusTag :color="stateOf(mission).color" size="small">{{ stateOf(mission).label }}</FleetStatusTag>
          <span>{{ PRIORITIES[mission.priority].label }} priority</span>
        </div>
        <p v-if="mission.error" class="fault">{{ mission.error.code }} · {{ mission.error.message }}</p>
        <p v-if="timeline.reason">{{ timeline.reason }}</p>
        <p v-else-if="timeline.error && isFinished(mission)">History unavailable · <button @click="timeline.retry">Retry</button></p>
        <dl>
          <dt>{{ !mission.robotId && mission.requestedRobotId ? 'Requested robot' : 'Robot' }}</dt>
          <dd>{{ mission.robotId || mission.requestedRobotId || (isFinished(mission) ? '—' : 'Automatic') }}</dd>
          <dt>Map</dt><dd>{{ maps.saved(mission.mapId)?.name || mission.mapId }}</dd>
          <template v-if="mission.source"><dt>Source</dt><dd>{{ sources[mission.source] || 'Unknown' }}</dd></template>
          <template v-if="mission.externalOrderId"><dt>External order</dt><dd>{{ mission.externalOrderId }}</dd></template>
          <template v-if="mission.assignmentMode">
            <dt>Assignment</dt><dd>{{ mission.assignmentMode === 'REQUESTED' ? mission.requestedRobotId || 'Requested' : statusLabel(mission.assignmentMode) }}</dd>
          </template>
        </dl>
        <MissionCargo :mission="mission" :stale="stale" />
      </section>
      <section>
        <div class="state"><span>Completed steps</span>{{ progress.done }} / {{ progress.total }}</div>
        <progress :max="progress.total || 1" :value="progress.done" aria-label="Completed steps" />
        <template v-if="!isFinished(mission)">
          <div v-if="progress.nodeId" class="state"><span>Step {{ mission.currentStep + 1 }}</span>{{ destination }}</div>
          <div v-else class="state"><span>First destination</span>{{ destination || '—' }}</div>
          <template v-if="!stale">
            <p v-if="status.reason && !mission.error" :class="{ wait: status.attention || status.traffic }">{{ status.reason }}</p>
            <div v-if="status.previous || status.next" class="state">
              <span>{{ status.previous ? 'Current mission' : 'Next mission' }}</span>
              <RouterLink :to="{ name: 'missions', query: { missionId: status.previous || status.next } }">{{ status.previous || status.next }}</RouterLink>
            </div>
          </template>
        </template>
      </section>
      <section>
        <dl>
          <dt>{{ mission.startedAt ? 'Started' : 'Created' }}</dt><dd>{{ formatEventTime(mission.startedAt || mission.createdAt) }}</dd>
          <template v-if="mission.finishedAt"><dt>Finished</dt><dd>{{ formatEventTime(mission.finishedAt) }}</dd></template>
          <template v-if="mission.dueAt"><dt>Due</dt><dd>{{ formatEventTime(mission.dueAt) }}</dd></template>
          <template v-if="mission.state === 'QUEUED' && mission.queuedAt">
            <dt>Queued since</dt><dd>{{ formatEventTime(mission.queuedAt) }}</dd>
          </template>
          <template v-if="status.wait != null">
            <dt>Current wait</dt><dd :title="statusLabel(mission.wait.reasonCode)">{{ formatDuration(status.wait) }}</dd>
          </template>
          <dt>{{ status.unassigned ? 'Unassigned age' : 'To assignment' }}</dt>
          <dd :class="{wait: !stale && status.late.includes('assignment')}">{{ formatDuration(timing.assignment) }}</dd>
          <dt>Assignment to start</dt>
          <dd :class="{wait: !stale && status.late.includes('start')}">{{ formatDuration(timing.start) }}</dd>
          <dt>Execution time</dt>
          <dd :class="{wait: !stale && status.late.includes('execution')}">{{ formatDuration(timing.execution) }}</dd>
          <template v-if="!isFinished(mission) && progress.nodeId">
            <dt>Current step</dt><dd :class="{wait: !stale && status.late.includes('step')}">{{ formatDuration(timing.step) }}</dd>
          </template>
          <dt>Total</dt><dd>{{ formatDuration(timing.total) }}</dd>
        </dl>
      </section>
      <MissionAssignment :data="assignment" :status="assignmentState.status" @retry="refreshAssignment" />
      <div class="links">
        <template v-if="mission.robotId">
          <RouterLink :to="{ name: 'live', query: { robotId: mission.robotId } }">Show on map</RouterLink>
          <RouterLink :to="{ name: 'robots', query: { robotId: mission.robotId } }">Robot details</RouterLink>
          <RouterLink :to="{ name: 'events', query: { tab: 'journal', robotId: mission.robotId } }">Robot journal</RouterLink>
        </template>
        <RouterLink v-if="target && !isFinished(mission)" :to="{ name: 'live', query: { mapId: mission.mapId, nodeId: target } }">Show destination</RouterLink>
        <RouterLink :to="{ name: 'events', query: { tab: 'journal', missionId } }">Events</RouterLink>
      </div>
      <div class="actions">
        <NButton size="small" @click="execution = true">Execution</NButton>
        <template v-if="isFinished(mission)">
          <NButton v-if="canCopyLoads(mission)" size="small" @click="$emit('copy', mission)">Create from mission</NButton>
          <small v-else>Cannot copy unsupported load requirements.</small>
        </template>
        <NPopconfirm v-if="canCancel(mission)" positive-text="Cancel mission" negative-text="Keep"
                     :positive-button-props="{ disabled: !!error || canceling }" @positive-click="cancel">
          <template #trigger>
            <NButton size="small" :loading="canceling" :disabled="!!error" @click.stop>Cancel mission</NButton>
          </template>
          Cancel {{ mission.id }}? <span v-if="mission.startedAt">The robot will stop this mission.</span>
        </NPopconfirm>
      </div>
      <NModal v-model:show="execution" preset="card" :title="'Execution · ' + mission.id" style="width:min(810px,96vw)">
        <MissionExecution v-if="execution" :mission="mission" :timeline="timeline"
                          :error="error || (queueError ? 'Queue updates unavailable' : '')" :now="time" :following="stale ? null : status.next" />
      </NModal>
    </template>
  </aside>
</template>

<style scoped>
aside { width: clamp(320px, 24vw, 370px); overflow: auto; overflow-wrap: anywhere; border-left: 1px solid var(--ui-border); background: var(--ui-surface); scrollbar-width: thin; }
header, .state, .links, .actions { display: flex; align-items: center; gap: 10px; }
header, .state { justify-content: space-between; }
header, section { padding: 14px 15px; border-bottom: 1px solid var(--ui-border); }
header { padding-block: 7px; position: sticky; top: 0; background: var(--ui-surface); font-size: 14px; }
header button, section button, a { cursor: pointer; color: var(--ui-link); }
header button { font-size: 19px; width: 26px; color: var(--ui-text); }
p { margin: 0 0 9px; }
.state + p { margin: 8px 0 0; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 9px; font-variant-numeric: tabular-nums; }
.state ~ dl { margin-top: 14px; }
dd { text-align: right; }
dt, .state > span:not(.status-tag) { color: var(--ui-muted); }
.fault, [role=alert] { padding-left: 10px; border-left: 2px solid #db5151; }
.system { color: var(--ui-muted); font-size: 12px; }
.state + .state { margin-top: 8px; }
.wait { color:light-dark(#926010,#eab967); }
.links, .actions { flex-wrap: wrap; padding: 12px 15px; }
.links { font-size: 12px; gap: 17px; }
.actions { padding-top: 2px; }
progress { display: block; width: 100%; height: 6px; border: 0; margin: 10px 0 14px; background: var(--ui-border); accent-color: var(--ui-primary); }
progress::-webkit-progress-bar { background: var(--ui-border); }
progress::-webkit-progress-value { background: var(--ui-primary); }
@media (max-width: 1180px) {
  aside { position: absolute; inset: 0 0 0 auto; z-index: 3; width: min(340px,100%); box-shadow: -7px 0 16px #0001; }
}
</style>
