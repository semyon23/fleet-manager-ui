<script setup>
import { computed, ref } from 'vue'
import { NTabs, NTabPane } from 'naive-ui'
import { useAlarmsStore } from '../../stores/alarms'
import { stateOf, formatEvent, formatDuration, timingOf, waitingForTraffic, isFinished } from '../../lib/missions'
import { formatEventTime } from '../../lib/journal'
import { severityOf } from '../../lib/alarms'
import EventRow from '../EventRow.vue'
import JournalList from '../JournalList.vue'

const props = defineProps({ mission: Object, now: Number, events: Array, eventError: String, error: String })
defineEmits(['retry'])
const tab = ref('overview')
const alarms = useAlarmsStore()
const related = computed(() => alarms.sorted.filter(a => a.missionId === props.mission.id))
const timing = computed(() => timingOf(props.mission, props.now))
const lines = computed(() => props.events.map(e => ({ ...e, ...formatEvent(e, props.mission) })))
const steps = computed(() => props.mission.steps.map((step, index) => {
  const report = props.mission.stepStates[index]
  const current = props.mission.currentStep === index && !isFinished(props.mission)
  const end = report?.finishedAt ? Date.parse(report.finishedAt) : current ? props.now : null
  const actions = report?.actions || []
  // Map actions can be mixed in with requested actions. Never attribute a status by index alone.
  const matches = actions.length === step.actions.length && actions.every((a, i) => a.actionType === step.actions[i].actionType)
  return {
    ...step, current, report, state: report?.state || 'PENDING',
    source: step.afterDropMissionId || step.inferredDropMissionId,
    duration: report?.startedAt && end ? formatDuration(end - Date.parse(report.startedAt)) : '—',
    actions: step.actions.map((a, i) => ({ ...a, status: matches ? actions[i].status : null })),
    additional: matches ? [] : actions,
  }
}))
</script>

<template>
  <div class="execution">
    <p v-if="error" role="alert">{{ error }} · Last known mission data</p>
    <NTabs v-model:value="tab" type="line" size="small">
      <NTabPane name="overview" tab="Overview">
        <h3>{{ mission.name }}</h3>
        <dl>
          <dt>State</dt><dd>{{ stateOf(mission).label }}</dd>
          <dt>Robot</dt><dd>{{ mission.robotId || '—' }}</dd>
          <dt>Requested robot</dt><dd>{{ mission.requestedRobotId || 'Automatic' }}</dd>
          <dt>Map</dt><dd>{{ mission.mapId }}</dd>
          <dt>Created</dt><dd>{{ formatEventTime(mission.createdAt) }}</dd>
          <dt>Assigned</dt><dd>{{ mission.assignedAt ? formatEventTime(mission.assignedAt) : '—' }}</dd>
          <dt>Started</dt><dd>{{ mission.startedAt ? formatEventTime(mission.startedAt) : '—' }}</dd>
          <dt>Finished</dt><dd>{{ mission.finishedAt ? formatEventTime(mission.finishedAt) : '—' }}</dd>
          <dt>Waited</dt><dd>{{ formatDuration(timing.waited) }}</dd>
          <dt>Execution time</dt><dd>{{ formatDuration(timing.ran) }}</dd>
          <dt>Total</dt><dd>{{ formatDuration(timing.total) }}</dd>
        </dl>
        <p v-if="waitingForTraffic(mission)">Waiting for traffic clearance</p>
        <p v-if="mission.error">{{ mission.error.code }} · {{ mission.error.message }}</p>
      </NTabPane>
      <NTabPane name="steps" tab="Steps">
        <ol>
          <li v-for="(step, i) in steps" :key="i" :class="{ current: step.current }">
            <div class="line"><strong>{{ i + 1 }} · {{ step.nodeId }}</strong><span>{{ step.state }} · {{ step.duration }}</span></div>
            <p v-if="step.report?.startedAt" class="muted">
              {{ formatEventTime(step.report.startedAt) }}
              <template v-if="step.report.finishedAt"> → {{ formatEventTime(step.report.finishedAt) }}</template>
            </p>
            <p v-if="step.current && waitingForTraffic(mission)">Waiting for traffic clearance</p>
            <p v-if="step.source">After drop · <RouterLink :to="{ name: 'missions', query: { missionId: step.source } }">{{ step.source }}</RouterLink>
              {{ step.afterDropMissionId ? '' : ' · matched by FMS' }}</p>
            <div v-for="(a,j) in step.actions" :key="j" class="line action">
              <div>{{ a.actionType }} · {{ a.blockingType || 'HARD' }}
                <span v-for="(param,k) in a.actionParameters" :key="k" class="muted"> · {{ param.key }} = {{ param.value }}</span>
              </div>
              <span>{{ a.status || '—' }}</span>
            </div>
            <div v-for="a in step.additional" :key="a.actionId" class="line action">Reported · {{ a.actionType }} · {{ a.actionId }}<span>{{ a.status }}</span></div>
          </li>
        </ol>
      </NTabPane>
      <NTabPane name="timeline" tab="Timeline">
        <p v-if="eventError" role="alert">{{ eventError }} <button @click="$emit('retry')">Retry</button></p>
        <p v-else-if="lines.length >= 1000" class="muted">FMS returned 1,000 events. The timeline may be incomplete.</p>
        <p v-else-if="!lines.length" class="muted">No events reported</p>
        <ol>
          <li v-for="line in lines" :key="line.id" :style="{borderLeftColor: line.color}">
            <EventRow :at="line.at">
              {{ line.title }} <span v-if="line.robotId && line.state !== 'ASSIGNED'"> · {{ line.robotId }}</span>
              <p v-if="line.detail" class="muted">{{ line.detail }}</p>
            </EventRow>
          </li>
        </ol>
      </NTabPane>
      <NTabPane name="events" tab="Events">
        <h3>Open alarms</h3>
        <p v-if="alarms.error || !alarms.hasLoaded">{{ alarms.error ? 'Alarm updates unavailable' : 'Checking alarms…' }}</p>
        <p v-else-if="!related.length" class="muted">No open alarms for this mission</p>
        <div v-for="alarm in related" :key="alarm.id" class="alarm" :style="{borderLeftColor: severityOf(alarm).color}">
          <EventRow :at="alarm.createdAt">
            <RouterLink :to="{ name: 'events', query: { alarmId: alarm.id, missionId: mission.id } }">{{ alarm.title }}</RouterLink>
            · {{ alarm.detail }}
          </EventRow>
        </div>
        <h3>Journal</h3>
        <JournalList v-if="tab === 'events'" :mission-id="mission.id" />
      </NTabPane>
    </NTabs>
  </div>
</template>

<style scoped>
.execution { max-height: 72dvh; overflow-y: auto; overflow-wrap: anywhere; font-size: 13px; font-variant-numeric: tabular-nums; }
.execution :deep(.n-tab-pane) { min-height: min(360px, 45dvh); }
dl { display: grid; grid-template-columns: auto 1fr; gap: 9px; margin: 12px 0; }
dd { text-align: right; }
dt, .muted, .action { color: var(--ui-muted); font-size: 12px; }
h3 { margin: 8px 0 12px; }
a, button { color: var(--ui-link); cursor: pointer; }
li, .alarm { margin: 5px 0; padding: 10px 12px; border-left: 2px solid var(--ui-border); background: var(--ui-canvas); }
li.current { border-color: var(--ui-primary); background: var(--ui-hover); }
.line { display:flex; flex-wrap: wrap; justify-content: space-between; gap: 5px 14px; }
strong { font-weight: 500; }
p, .action { margin-top: 5px; }
</style>
