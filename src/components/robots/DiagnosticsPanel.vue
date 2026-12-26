<script setup>
import { computed, ref } from 'vue'
import { useNow } from '@vueuse/core'
import { NTabs, NTabPane } from 'naive-ui'
import RobotDiagnostics from '../RobotDiagnostics.vue'
import { useRobotsStore } from '../../stores/robots'
import { useAlarmsStore } from '../../stores/alarms'
import { latestVisualization, useRobotMqtt } from '../../composables/useRobotMqtt'
import { severityOf } from '../../lib/alarms'
import { formatEventTime } from '../../lib/journal'
import { diagnoseRobot } from '../../lib/robotDiagnostics'

const props = defineProps({
  initialTab: String, robot: Object, snapshot: Object, active: Array, route: Object,
  positioned: Boolean, stale: Boolean, routesStale: Boolean, pollError: Boolean,
})
const tab = ref(props.initialTab)
const alarms = useAlarmsStore()
const store = useRobotsStore()
const mqtt = useRobotMqtt()
const now = useNow({ interval: 500 })
const sample = computed(() => latestVisualization(props.robot.id, now.value.getTime()))
const motion = computed(() => {
  const data = sample.value
  if (props.stale || !data?.fresh || (data.mapId && data.mapId !== props.robot.mapId)) return null
  return data
})
const mission = computed(() => props.snapshot.mission)
const step = computed(() => mission.value?.steps[mission.value.currentStep])
const diagnosis = computed(() => diagnoseRobot(props.robot, mission.value, { pollError: props.pollError }))
const yesNo = v => v == null ? '—' : v ? 'Yes' : 'No'
</script>

<template>
  <div class="report">
    <p v-if="stale" class="notice">Last known robot data</p>
    <NTabs v-model:value="tab" type="line" size="small">
      <NTabPane name="overview" tab="Overview">
        <RobotDiagnostics :robot="robot" :mission-snapshot="snapshot" :poll-error="pollError" />
        <dl>
          <dt>Model</dt><dd>{{ robot.model }}</dd>
          <dt>Connection</dt><dd>{{ robot.connection }}</dd>
          <dt>Operating mode</dt><dd>{{ robot.operatingMode || '—' }}</dd>
          <dt>Battery</dt><dd>{{ robot.lastStateAt ? robot.battery + '%' : '—' }} {{ robot.charging ? '· Charging' : '' }}</dd>
          <dt>Emergency stop</dt><dd>{{ robot.safety?.emergencyStop || '—' }}</dd>
          <dt>Field violation</dt><dd>{{ yesNo(robot.safety?.fieldViolation) }}</dd>
        </dl>
        <p v-for="(reason,i) in robot.availability?.reasons" :key="i">{{ reason.message || reason.code }}</p>
        <h3>{{ stale ? 'Last reported load' : 'Load' }}</h3>
        <p v-if="!robot.loads.length">No load reported</p>
        <div v-for="(load,i) in robot.loads" :key="i" class="load">
          <span v-if="load.loadId">ID · {{ load.loadId }}</span>
          <span v-if="load.loadType">Type · {{ load.loadType }}</span>
          <span v-if="!load.loadId && !load.loadType">Load reported</span>
        </div>
      </NTabPane>
      <NTabPane name="connection" tab="Connection">
        <dl>
          <dt>Robot connection</dt><dd>{{ robot.connection }}</dd>
          <dt>Last state received</dt><dd>{{ robot.lastStateAt ? formatEventTime(robot.lastStateAt) : '—' }}</dd>
          <dt>Last fleet update</dt><dd>{{ store.lastPollAt ? formatEventTime(store.lastPollAt) : '—' }}</dd>
          <dt>MQTT client</dt><dd>{{ mqtt.state.value }}</dd>
          <dt>Last visualization received</dt><dd>{{ sample ? formatEventTime(sample.at) : '—' }}</dd>
          <dt>Visualization</dt><dd>{{ sample ? (sample.fresh ? 'Fresh' : 'Stale') : 'No data' }}</dd>
        </dl>
        <h3>MQTT topic prefix</h3>
        <p>{{ mqtt.topicPrefix() }}/{{ robot.manufacturer }}/{{ robot.serialNumber }}</p>
      </NTabPane>
      <NTabPane name="navigation" tab="Navigation">
        <dl>
          <dt>Map</dt><dd>{{ robot.mapId || '—' }}</dd>
          <dt>Localized · FMS</dt><dd>{{ yesNo(robot.localized) }}</dd>
          <dt>X, Y</dt><dd>{{ positioned ? robot.x.toFixed(2) + ', ' + robot.y.toFixed(2) + ' m' : '—' }}</dd>
          <dt>Heading</dt><dd>{{ positioned ? (robot.theta * 180 / Math.PI).toFixed(1) + '°' : '—' }}</dd>
          <dt>Last node</dt><dd>{{ robot.lastNodeId || '—' }}</dd>
          <dt>Speed · MQTT</dt><dd>{{ motion?.speed != null ? motion.speed.toFixed(2) + ' m/s' : '—' }}</dd>
          <dt>Angular velocity</dt><dd>{{ motion?.omega != null ? motion.omega.toFixed(2) + ' rad/s' : '—' }}</dd>
          <template v-if="route">
            <dt>{{ routesStale || stale ? 'Last known route' : 'Nodes ahead' }}</dt><dd>{{ Math.max(0, route.released.nodes.length - 1) }}</dd>
          </template>
        </dl>
      </NTabPane>
      <NTabPane name="mission" tab="Mission">
        <p v-if="!robot.mission">{{ robot.lastStateAt ? 'No mission' : 'No robot telemetry yet' }}</p>
        <template v-else>
          <RouterLink :to="{ name: 'missions', query: { missionId: robot.mission } }">Open mission · {{ robot.mission }}</RouterLink>
          <dl v-if="mission">
            <dt>Name</dt><dd>{{ mission.name || '—' }}</dd>
            <dt>State</dt><dd>{{ mission.state }}</dd>
            <dt>Step</dt><dd>{{ step ? (mission.currentStep + 1) + ' / ' + mission.steps.length : '—' }}</dd>
            <dt>Destination</dt><dd>{{ step?.nodeId || '—' }}</dd>
            <dt>Updated</dt><dd>{{ formatEventTime(mission.updatedAt) }}</dd>
          </dl>
          <p v-else>{{ snapshot.status === 'loading' ? 'Checking the current mission step…' : 'Current mission details unavailable' }}</p>
          <p v-if="!stale">{{ diagnosis.title }}</p>
          <p v-if="route?.nextMissionId">Next mission · {{ route.nextMissionId }}</p>
        </template>
      </NTabPane>
      <NTabPane name="alarms" tab="Alarms">
        <h3>{{ alarms.error ? 'Last known alarms' : 'Active alarms' }} · {{ alarms.hasLoaded ? active.length : '—' }}</h3>
        <p v-if="alarms.error || !alarms.hasLoaded">{{ alarms.error ? 'Alarm updates unavailable' : 'Checking alarms…' }}</p>
        <p v-for="a in active" :key="a.id" class="alarm" :style="{borderColor: severityOf(a).color}">
          {{ formatEventTime(a.createdAt) }} ·
          <RouterLink :to="{ name: 'events', query: { alarmId: a.id, robotId: robot.id } }">{{ a.title }}</RouterLink>
          <br>{{ a.detail }}
        </p>
        <h3>Robot errors</h3>
        <p v-if="!robot.errors.length">No errors reported</p>
        <p v-for="(e,i) in robot.errors" :key="i">{{ e.level }} · {{ e.errorType }} · {{ e.description }}</p>
        <RouterLink :to="{ name: 'events', query: { robotId: robot.id } }">Open events</RouterLink>
      </NTabPane>
    </NTabs>
  </div>
</template>

<style scoped>
.report { max-height: 72dvh; overflow-y: auto; overflow-wrap: anywhere; font-size: 13px; }
.report :deep(.n-tab-pane) { min-height: min(300px, 45dvh); }
.report > .notice { color: var(--ui-muted); margin-bottom: 5px; }
dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 9px; margin: 12px 0; }
dt, h3 { color: var(--ui-muted); }
dd { text-align: right; font-variant-numeric: tabular-nums; }
h3 { border-top: 1px solid var(--ui-border); padding-top: 10px; margin: 12px 0 6px; font-size: 12px; }
.load { display: flex; justify-content: space-between; gap: 10px; }
.alarm { margin-top: 8px; padding-left: 9px; border-left: 2px solid; }
a { display: inline-block; margin: 10px 0; color: var(--ui-link); }
</style>
