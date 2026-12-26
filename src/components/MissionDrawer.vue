<script setup>
import { computed, shallowRef, ref } from 'vue'
import { NButton, NModal, NPopconfirm, useMessage } from 'naive-ui'
import { getMission, listMissionEvents, cancelMission } from '../api/missions'
import { useMissionPolling } from '../composables/useMissionPolling'
import { stateOf, PRIORITIES, progressOf, timingOf, formatDuration, canCancel, isFinished, waitingForTraffic } from '../lib/missions'
import { formatEventTime } from '../lib/journal'
import FleetStatusTag from './FleetStatusTag.vue'
import MissionExecution from './missions/MissionExecution.vue'

const props = defineProps({ missionId: { type: String, required: true } })
const emit = defineEmits(['close', 'changed', 'copy'])
const msg = useMessage()
const mission = shallowRef(null)
const events = shallowRef([])
const checkedAt = ref(Date.now())
const error = ref('')
const eventError = ref('')
const canceling = ref(false)
const cancellationAccepted = ref(false)
const execution = ref(false)
const timing = computed(() => timingOf(mission.value, checkedAt.value))
const progress = computed(() => progressOf(mission.value))
const reason = computed(() => events.value.findLast(e => e.type === 'STATE' && e.state === mission.value.state)?.reason)
const refresh = useMissionPolling(() => !canceling.value && !isFinished(mission.value), async stopped => {
  try {
    const next = await getMission(props.missionId)
    if (stopped()) return
    if (next.id !== props.missionId) throw new Error('Mission ID mismatch')
    // The database can briefly lag behind Control after POST /cancel.
    if (cancellationAccepted.value && canCancel(next)) return true
    mission.value = next
    checkedAt.value = Date.now()
    error.value = ''
    return !isFinished(next)
  } catch (e) {
    if (!stopped()) error.value = e.status === 404 ? 'Mission not found' : e.message || 'Mission updates unavailable'
    return e.status !== 404
  }
})

// Only fetch the timeline for an open report or a final failure/cancellation reason.
const refreshEvents = useMissionPolling(() => {
  const m = mission.value
  return m && (execution.value || ['FAILED', 'CANCELED'].includes(m.state)) ? m.state : false
}, async stopped => {
  try {
    const list = await listMissionEvents(props.missionId)
    if (stopped()) return
    events.value = list.filter(e => e.missionId === props.missionId)
    eventError.value = ''
    return !isFinished(mission.value)
  } catch (e) {
    if (!stopped()) eventError.value = e.message || 'Timeline unavailable'
    return !isFinished(mission.value)
  }
})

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
    <section v-if="error" role="alert">{{ error }} <button @click="refresh">Retry</button></section>
    <section v-else-if="!mission">Loading mission…</section>
    <template v-if="mission">
      <section>
        <p>{{ mission.name }}</p>
        <div class="state">
          <FleetStatusTag :color="stateOf(mission).color" size="small">{{ stateOf(mission).label }}</FleetStatusTag>
          <span>{{ PRIORITIES[mission.priority].label }} priority</span>
        </div>
        <p v-if="mission.error" class="fault">{{ mission.error.code }} · {{ mission.error.message }}</p>
        <p v-if="reason">{{ reason }}</p>
        <dl>
          <dt>{{ !mission.robotId && mission.requestedRobotId ? 'Requested robot' : 'Robot' }}</dt>
          <dd>{{ mission.robotId || mission.requestedRobotId || (isFinished(mission) ? '—' : 'Automatic') }}</dd>
          <dt>Map</dt><dd>{{ mission.mapId }}</dd>
        </dl>
      </section>
      <section>
        <div class="state"><span>Completed steps</span>{{ progress.done }} / {{ progress.total }}</div>
        <progress :max="progress.total || 1" :value="progress.done" aria-label="Completed steps" />
        <template v-if="!isFinished(mission)">
          <div v-if="progress.nodeId" class="state"><span>Step {{ mission.currentStep + 1 }}</span>{{ progress.nodeId }}</div>
          <div v-else class="state"><span>First destination</span>{{ mission.steps[0]?.nodeId || '—' }}</div>
          <p v-if="waitingForTraffic(mission)">Waiting for traffic clearance</p>
        </template>
      </section>
      <section>
        <dl>
          <dt>Created</dt><dd>{{ formatEventTime(mission.createdAt) }}</dd>
          <dt>Started</dt><dd>{{ mission.startedAt ? formatEventTime(mission.startedAt) : '—' }}</dd>
          <template v-if="mission.finishedAt"><dt>Finished</dt><dd>{{ formatEventTime(mission.finishedAt) }}</dd></template>
          <dt>Waited</dt><dd>{{ formatDuration(timing.waited) }}</dd>
          <dt>Execution time</dt><dd>{{ formatDuration(timing.ran) }}</dd>
          <dt>Total</dt><dd>{{ formatDuration(timing.total) }}</dd>
        </dl>
      </section>
      <div class="links">
        <template v-if="mission.robotId">
          <RouterLink :to="{ name: 'live', query: { robotId: mission.robotId } }">Show on map</RouterLink>
          <RouterLink :to="{ name: 'robots', query: { robotId: mission.robotId } }">Robot details</RouterLink>
        </template>
        <RouterLink :to="{ name: 'events', query: { tab: 'journal', missionId } }">Events</RouterLink>
      </div>
      <div class="actions">
        <NButton size="small" @click="execution = true">Execution</NButton>
        <NButton v-if="isFinished(mission)" size="small" @click="$emit('copy', mission)">Create from mission</NButton>
        <NPopconfirm v-if="canCancel(mission)" positive-text="Cancel mission" negative-text="Keep"
                     :positive-button-props="{ disabled: !!error || canceling }" @positive-click="cancel">
          <template #trigger>
            <NButton size="small" :loading="canceling" :disabled="!!error" @click.stop>Cancel mission</NButton>
          </template>
          Cancel {{ mission.id }}? <span v-if="mission.startedAt">The robot will stop this mission.</span>
        </NPopconfirm>
      </div>
      <NModal v-model:show="execution" preset="card" :title="'Execution · ' + mission.id" style="width:min(760px,96vw)">
        <MissionExecution v-if="execution" :mission="mission" :events="events" :event-error="eventError"
                          :error="error" :now="checkedAt" @retry="refreshEvents" />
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
.state + p { margin: 9px 0 0; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 9px; font-variant-numeric: tabular-nums; }
.state ~ dl { margin-top: 14px; }
dd { text-align: right; }
dt, .state > span:not(.status-tag) { color: var(--ui-muted); }
.fault, [role=alert] { padding-left: 10px; border-left: 2px solid #db5151; }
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
