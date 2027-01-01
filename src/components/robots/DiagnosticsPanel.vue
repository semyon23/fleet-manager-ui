<script setup>
import { computed, ref } from 'vue'
import { usePositionStatus } from '../../composables/usePositionStatus'
import { NButton, NTabs, NTabPane } from 'naive-ui'
import RobotDiagnostics from '../RobotDiagnostics.vue'
import RobotBattery from './RobotBattery.vue'
import RobotSpecifications from './RobotSpecifications.vue'
import RobotCapabilities from './RobotCapabilities.vue'
import { useFactsheet } from '../../composables/useFactsheet'
import { measure, percent } from '../../lib/factsheet'
import { useRobotsStore } from '../../stores/robots'
import { useAlarmsStore } from '../../stores/alarms'
import { latestVisualization, useRobotMqtt } from '../../composables/useRobotMqtt'
import { severityOf } from '../../lib/alarms'
import { formatEventTime } from '../../lib/journal'

const props = defineProps({
  initialTab: String, robot: Object, snapshot: Object, active: Array, route: Object, nextMission: String,
  positioned: Boolean, stale: Boolean, routesStale: Boolean, diagnosis: Object,
})
const tab = ref(props.initialTab)
const { sheet, refresh } = useFactsheet(() => props.robot, tab)
const limits = computed(() => sheet.value.data?.mobileRobotConfiguration?.batteryCharging)
const passportTimestamp = computed(() => props.robot.factsheetReceivedAt && formatEventTime(props.robot.factsheetReceivedAt))
const passportAttempt = computed(() => {
  const { factsheetError, factsheetErrorField, factsheetAttemptAt, factsheetReceivedAt } = props.robot
  if (!factsheetError && (!factsheetAttemptAt || factsheetAttemptAt === factsheetReceivedAt)) return ''
  return [factsheetError ? 'Latest factsheet update rejected' : 'Latest factsheet attempt',
    factsheetAttemptAt && formatEventTime(factsheetAttemptAt), factsheetError, factsheetErrorField].filter(Boolean).join(' · ')
})
function powerValue(value, unit) {
  if (value == null) return 'Not reported'
  return unit === '%' ? percent(value) : measure(value, unit)
}
const passportTabs = { specifications: 'Specifications', capabilities: 'Capabilities' }
const alarms = useAlarmsStore()
const store = useRobotsStore()
const mqtt = useRobotMqtt()
const { now } = usePositionStatus()
const alarmsStale = computed(() => alarms.staleAt(now.value.getTime()))
const sample = computed(() => latestVisualization(props.robot.id, now.value.getTime()))
const motion = computed(() => {
  const data = sample.value
  if (props.stale || !data?.fresh || (data.mapId && data.mapId !== props.robot.mapId)) return null
  return data
})
const mission = computed(() => props.snapshot.mission)
const step = computed(() => mission.value?.steps[mission.value.currentStep])
const yesNo = v => v == null ? '—' : v ? 'Yes' : 'No'
</script>

<template>
  <div class="report">
    <p v-if="stale && robot.lastStateAt" class="notice">Last known data · {{ formatEventTime(robot.lastStateAt) }}</p>
    <NTabs v-model:value="tab" type="line" size="small">
      <NTabPane name="overview" tab="Overview">
        <RobotDiagnostics :robot="robot" :mission-snapshot="snapshot" :diagnosis="diagnosis" />
        <div class="columns identity">
          <dl>
            <dt>Manufacturer</dt><dd>{{ robot.manufacturer }}</dd>
            <dt>Serial number</dt><dd>{{ robot.serialNumber }}</dd>
            <dt>Registered</dt><dd>{{ robot.createdAt ? formatEventTime(robot.createdAt) : '—' }}</dd>
            <dt>Connection</dt><dd>{{ robot.connection }}</dd>
          </dl>
          <dl>
            <dt>Operating mode</dt><dd>{{ robot.operatingMode || '—' }}</dd>
            <dt>Emergency stop</dt><dd>{{ robot.safety?.emergencyStop || '—' }}</dd>
            <dt>Field violation</dt><dd>{{ yesNo(robot.safety?.fieldViolation) }}</dd>
          </dl>
        </div>
        <p v-for="(reason,i) in robot.availability?.reasons" :key="i">{{ reason.message || reason.code }}</p>
        <h3>Power</h3>
        <section class="columns power" aria-label="Power">
          <div>
            <div class="power-heading">{{ stale && robot.lastStateAt ? 'Last reported state' : 'Robot state' }}</div>
            <dl>
              <dt>Battery</dt>
              <dd><RobotBattery v-if="robot.battery != null" :robot="robot" :stale="stale" /><template v-else>Not reported</template></dd>
              <dt>Voltage</dt><dd>{{ powerValue(robot.voltage, 'V') }}</dd>
              <dt>Charging</dt><dd>{{ robot.charging == null ? 'Not reported' : yesNo(robot.charging) }}</dd>
              <dt>Remaining range</dt><dd>{{ powerValue(robot.range, 'm') }}</dd>
            </dl>
          </div>
          <div>
            <div class="power-heading">
              <span>Factsheet</span>
              <NButton text size="small" :loading="sheet.loading" @click="refresh">
                {{ sheet.data ? 'Refresh' : 'Load charging limits' }}
              </NButton>
            </div>
            <dl v-if="sheet.data || sheet.missing">
              <dt>Critical level</dt><dd>{{ powerValue(limits?.criticalLowChargingLevel, '%') }}</dd>
              <dt>Minimum desired</dt><dd>{{ powerValue(limits?.minimumDesiredChargingLevel, '%') }}</dd>
              <dt>Maximum desired</dt><dd>{{ powerValue(limits?.maximumDesiredChargingLevel, '%') }}</dd>
              <dt>Minimum charging time</dt><dd>{{ powerValue(limits?.minimumChargingTime, 's') }}</dd>
            </dl>
            <p v-if="sheet.error || sheet.missing" role="status">{{ sheet.data ? 'Last known limits · ' : '' }}{{ sheet.error || 'Factsheet not received' }}</p>
            <p v-else-if="sheet.loading" role="status">Reading factsheet…</p>
            <p v-else-if="!sheet.data">Load the robot’s factsheet to see its charging limits.</p>
            <p v-else-if="passportTimestamp">Received · {{ passportTimestamp }}</p>
            <p v-if="sheet.data && !sheet.verified">Revision unverified</p>
            <p v-if="passportAttempt" role="status">{{ passportAttempt }}</p>
          </div>
        </section>
        <h3>{{ stale ? 'Last reported load' : 'Load' }}</h3>
        <p v-if="robot.loadsReported === false">Load data not reported</p>
        <p v-else-if="!robot.loads.length">Empty load deck confirmed</p>
        <div v-for="(load,i) in robot.loads" :key="i" class="load">
          <span v-if="load.loadId">ID · {{ load.loadId }}</span>
          <span v-if="load.loadType">Type · {{ load.loadType }}</span>
          <span v-if="!load.loadId && !load.loadType">Load reported</span>
          <span>Mass · {{ load.massKg == null ? 'Not reported' : measure(load.massKg, 'kg') }}</span>
          <span>Position · {{ load.loadPosition || 'Not reported' }}</span>
        </div>
      </NTabPane>
      <NTabPane v-for="(title, name) in passportTabs" :key="name" :name="name" :tab="title">
        <div class="passport-bar">
          <span v-if="passportTimestamp">Factsheet received · {{ passportTimestamp }}</span>
          <span v-else>{{ sheet.data ? 'Factsheet time · Not reported' : 'Robot factsheet' }}</span>
          <NButton size="small" :loading="sheet.loading" @click="refresh">Refresh</NButton>
        </div>
        <p v-if="sheet.loading" role="status">Reading factsheet…</p>
        <p v-else-if="sheet.missing" role="status">Factsheet not received</p>
        <p v-else-if="sheet.error" role="alert">{{ sheet.data ? 'Last known data · ' : '' }}{{ sheet.error }}</p>
        <p v-if="passportAttempt" role="status">{{ passportAttempt }}</p>
        <template v-if="sheet.data">
          <p>{{ sheet.verified ? 'Revision · ' + robot.factsheetRevision : 'Revision unverified' }}</p>
          <RobotSpecifications v-if="name === 'specifications'" :data="sheet.data" :robot="robot" />
          <RobotCapabilities v-else :data="sheet.data" />
        </template>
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
          <p v-if="nextMission">Next mission · {{ nextMission }}</p>
        </template>
      </NTabPane>
      <NTabPane name="alarms" tab="Alarms">
        <h3>{{ alarmsStale && alarms.hasLoaded ? 'Last known alarms' : 'Active alarms' }} · {{ alarms.hasLoaded ? active.length : '—' }}</h3>
        <p v-if="alarmsStale || !alarms.hasLoaded">{{ alarmsStale ? 'Alarm updates unavailable' : 'Checking alarms…' }}</p>
        <p v-for="a in active" :key="a.id" class="alarm" :style="{borderColor: severityOf(a).color}">
          {{ formatEventTime(a.createdAt) }} · {{ severityOf(a).label }} · {{ a.acknowledgedAt ? 'Acknowledged' : 'Not acknowledged' }}<br>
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
.report { overflow-wrap: anywhere; font-size: 13px; }
.report :deep(.n-tab-pane) { height: min(600px, 100dvh - 182px); overflow-y: auto; padding-right: 8px; }
.passport-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; color: var(--ui-muted); font-size: 12px; margin-bottom: 12px; }
.identity { margin-block: 14px; }
.columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 26px; align-items: start; }
.columns dl { margin: 0; }
.columns > :last-child { border-left: 1px solid var(--ui-border); padding-left: 20px; }
.columns .n-button { color: var(--ui-link); }
.power-heading { display: flex; justify-content: space-between; align-items: center; min-height: 30px; margin-bottom: 6px; }
.power dl { grid-template-columns: minmax(0, 1fr) max-content; }
.power dd { display: flex; align-items: center; justify-content: flex-end; }
.power p { margin-top: 6px; font-size: 12px; color: var(--ui-muted); }
.power .n-button { font-size: 12px; }
@media (max-width: 660px) {
  .columns { grid-template-columns: minmax(0, 1fr); }
  .columns > :last-child { border-left: 0; padding: 0; }
}
.report > .notice { color: var(--ui-muted); margin-bottom: 5px; }
dl { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 8px; margin: 12px 0; }
dt, h3 { color: var(--ui-muted); }
dd { text-align: right; font-variant-numeric: tabular-nums; }
h3 { border-top: 1px solid var(--ui-border); padding-top: 10px; margin: 12px 0 6px; font-size: 12px; }
.load { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: 5px 10px; margin-top: 8px; overflow-wrap: anywhere; }
.alarm { margin-top: 8px; padding-left: 9px; border-left: 2px solid; }
a { display: inline-block; margin: 10px 0; color: var(--ui-link); }
</style>
