<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { NTabs, NTabPane } from 'naive-ui'
import { useAlarmsStore } from '../../stores/alarms'
import { useMapsStore } from '../../stores/maps'
import { stateOf, formatDuration, timingOf, waitingForTraffic, progressOf, isFinished } from '../../lib/missions'
import { executionSteps, nextMission } from '../../lib/missionExecution'
import { formatEventTime } from '../../lib/journal'
import { severityOf } from '../../lib/alarms'
import { listRoutes } from '../../api/routes'
import { useMissionPolling } from '../../composables/useMissionPolling'
import EventRow from '../EventRow.vue'
import MissionTimeline from './MissionTimeline.vue'

const props = defineProps({ mission: Object, now: Number, timeline: Object, error: String, sharedRoutes: Array })
const tab = ref('timeline')
const alarms = useAlarmsStore()
const maps = useMapsStore()
const related = computed(() => alarms.sorted.filter(a => a.missionId === props.mission.id))
const timing = computed(() => timingOf(props.mission, props.now))
const progress = computed(() => progressOf(props.mission))
const steps = computed(() => executionSteps(props.mission, props.now))
const waiting = computed(() => !props.error && waitingForTraffic(props.mission))
const published = computed(() => maps.saved(props.mission.mapId))
const mapError = ref(false)
async function loadMap() {
  mapError.value = false
  try { await maps.loadFull(props.mission.mapId) }
  catch { mapError.value = true }
}
watch(() => props.mission.mapId, loadMap, { immediate:true })
const nodes = computed(() => {
  const map = published.value
  return new Map([...(map?.waypoints || []), ...(map?.stations || [])].map(node => [node.id, node]))
})
function targetName(id) {
  const name = nodes.value.get(id)?.name
  return name ? id + ' · ' + name : id
}
function onMap(nodeId) {
  return { name:'live', query:{ mapId:props.mission.mapId, nodeId } }
}

// Only Control knows the next mission. Do not infer it from queue positions.
const routes = shallowRef([])
watch(() => !!props.sharedRoutes || !!props.error, () => { routes.value = [] })
const following = computed(() => !props.error && nextMission(props.sharedRoutes ?? routes.value, props.mission))
useMissionPolling(() => {
  const m = props.mission
  return !props.sharedRoutes && !props.error && m.robotId && !isFinished(m) && Number.isInteger(m.currentStep) ? m.mapId : false
}, async stopped => {
  try {
    const data = await listRoutes(props.mission.mapId)
    if (!stopped()) routes.value = data
  } catch {
    if (!stopped()) routes.value = []
  }
})
</script>

<template>
  <div class="execution">
    <p v-if="error" role="alert">{{ error }} · Last known mission data</p>
    <div class="summary">
      <span>{{ stateOf(mission).label }} · {{ mission.robotId || 'Unassigned' }}</span>
      <span v-if="!isFinished(mission) && progress.nodeId">Step {{ mission.currentStep + 1 }} / {{ progress.total }} · {{ targetName(progress.nodeId) }}</span>
      <span v-else>{{ progress.done }} / {{ progress.total }} completed</span>
      <span>{{ formatDuration(timing.total) }} total</span>
    </div>
    <div v-if="waiting || following" class="line">
      <p v-if="waiting && tab !== 'steps'" class="wait">Waiting for traffic clearance</p>
      <p v-if="following">Next mission · <RouterLink :to="{ name:'missions', query:{ missionId:following } }">{{ following }}</RouterLink></p>
    </div>
    <NTabs v-model:value="tab" type="line" size="small">
      <NTabPane name="timeline" tab="Timeline">
        <MissionTimeline :mission="mission" :timeline="timeline" :nodes="nodes" />
      </NTabPane>
      <NTabPane name="steps" tab="Steps">
        <p v-if="mapError" role="alert">Published map unavailable · <button @click="loadMap">Retry</button></p>
        <p v-else-if="published?.full" class="muted">Names and links use the published map · {{ published.name }} v{{ published.version }}</p>
        <ol>
          <li v-for="(step, i) in steps" :key="i" :class="{ current: step.current, done: step.state === 'COMPLETED', failed: step.state === 'FAILED' }">
            <div class="line">
              <strong>{{ i + 1 }} · {{ targetName(step.nodeId) }}</strong>
              <span>{{ step.state }} · {{ step.duration }}</span>
            </div>
            <div class="line muted">
              <span>
                <time v-if="step.report?.startedAt">{{ formatEventTime(step.report.startedAt) }}</time>
                <template v-if="step.report?.finishedAt"> → {{ formatEventTime(step.report.finishedAt) }}</template>
              </span>
              <RouterLink v-if="nodes.has(step.nodeId)" :to="onMap(step.nodeId)">Show on map</RouterLink>
              <span v-else-if="published?.full">Not on the published map</span>
            </div>
            <p v-if="step.current && waiting" class="wait">Waiting for traffic clearance</p>
            <p v-if="step.afterDropMissionId">After drop · <RouterLink :to="{ name:'missions', query:{ missionId:step.afterDropMissionId } }">{{ step.afterDropMissionId }}</RouterLink></p>
            <p v-if="step.inferredDropMissionId && step.inferredDropMissionId !== step.afterDropMissionId">Matched by FMS · <RouterLink :to="{ name:'missions', query:{ missionId:step.inferredDropMissionId } }">{{ step.inferredDropMissionId }}</RouterLink></p>
            <details v-for="(a,j) in step.actions" :key="j" class="action">
              <summary>{{ a.actionType }} · {{ a.result?.status || '—' }}
                <span v-if="a.result?.actionId || a.actionId"> · {{ a.result?.actionId || a.actionId }}</span>
              </summary>
              <p>Blocking · {{ a.blockingType || 'HARD' }}</p>
              <p v-for="(param,k) in a.actionParameters" :key="k">{{ param.key }} = {{ param.value }}</p>
            </details>
            <div v-for="a in step.additional" :key="a.actionId" class="line action">Reported · {{ a.actionType }} · {{ a.actionId }}<span>{{ a.status }}</span></div>
          </li>
        </ol>
      </NTabPane>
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
        <p v-if="mission.error">{{ mission.error.code }} · {{ mission.error.message }}</p>
      </NTabPane>
      <NTabPane name="events" tab="Events">
        <h3>Open alarms</h3>
        <p v-if="alarms.error || !alarms.hasLoaded">{{ alarms.error ? 'Alarm updates unavailable' : 'Checking alarms…' }}</p>
        <p v-else-if="!related.length" class="muted">No open alarms for this mission</p>
        <div v-for="alarm in related" :key="alarm.id" class="alarm" :style="{borderLeftColor: severityOf(alarm).color}">
          <EventRow :at="alarm.createdAt">
            <RouterLink :to="{ name:'events', query:{alarmId:alarm.id, missionId:mission.id} }">{{ alarm.title }}</RouterLink>
            · {{ alarm.detail }}
          </EventRow>
        </div>
        <h3>Robot, alarm and system events</h3>
        <MissionTimeline :mission="mission" :timeline="timeline" incidents />
      </NTabPane>
    </NTabs>
  </div>
</template>

<style scoped>
.execution { max-height:72dvh; overflow-y:auto; overflow-wrap:anywhere; font-size:13px; font-variant-numeric:tabular-nums; }
.execution :deep(.n-tab-pane) { min-height:min(340px,42dvh); }
.summary, .line { display:flex; flex-wrap:wrap; justify-content:space-between; gap:5px 14px; }
.summary { padding:9px 12px; background:var(--ui-canvas); border-radius:4px; }
.wait { color:light-dark(#926010,#eab967); }
dl { display:grid; grid-template-columns:auto 1fr; gap:9px; margin:12px 0; }
dd { text-align:right; }
dt, .muted, .action { color:var(--ui-muted); font-size:12px; }
h3 { margin:8px 0 12px; }
a, button, summary { color:var(--ui-link); cursor:pointer; }
li, .alarm { margin:6px 0; padding:10px 12px; border-left:2px solid var(--ui-border); background:var(--ui-canvas); }
li.current { border-color:var(--ui-primary); background:var(--ui-hover); }
li.done { border-color:#269b77; }
li.failed { border-color:#dc5454; }
strong { font-weight:500; }
p, .action { margin-top:5px; }
.action { padding-left:12px; }
</style>
