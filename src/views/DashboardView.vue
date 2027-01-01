<script setup>
import { computed, onBeforeUnmount, ref, shallowRef } from 'vue'
import { NButton, NDatePicker, NSelect } from 'naive-ui'
import { listEvents } from '../api/events'
import { useRobotsStore } from '../stores/robots'
import { SEVERITY } from '../lib/alarms'
import { FINISHED_STATES, MISSION_STATES } from '../lib/missions'
import { formatEventTime } from '../lib/journal'
import { sortFleet } from '../lib/fleet'
import { readShifts, reportPeriod, PERIODS } from '../lib/shifts'
import { breakdown, loadStatistics, robotPerformance, statisticsCsv, timeSeries } from '../lib/statistics'
import FleetOverview from '../components/statistics/FleetOverview.vue'
import ReportChart from '../components/statistics/ReportChart.vue'
import Breakdown from '../components/statistics/Breakdown.vue'
import ReportTable from '../components/statistics/ReportTable.vue'
import PlanningPanel from '../components/statistics/PlanningPanel.vue'

const tabs = ['Overview', 'Robots', 'Missions', 'Alarms', 'Planning']
const tab = ref('Overview')
const robots = useRobotsStore()
const periods = Object.entries(PERIODS).map(([value, label]) => ({ value, label }))
const period = ref('current')
const custom = ref([null, null])
const robotId = ref(null)
const robotOptions = computed(() => robots.robots.map(r => ({ value: r.id, label: r.id })))
const result = ref(null)
const severity = ref(null)
const loading = ref(false)
const error = ref('')
const report = shallowRef(null)
const selection = computed(() => JSON.stringify([period.value, period.value === 'custom' ? custom.value : null, robotId.value]))
const applied = ref('')
const pending = computed(() => selection.value !== applied.value)
const sortKey = ref('completed')
const direction = ref(-1)
let revision = 0

function open(name, state = null) {
  tab.value = name
  result.value = state
  severity.value = null
}
function sort(field) {
  direction.value = field === sortKey.value ? -direction.value : ['id', 'name'].includes(field) ? 1 : -1
  sortKey.value = field
}

async function apply() {
  const request = ++revision
  const filters = selection.value
  loading.value = true
  error.value = ''
  try {
    const range = reportPeriod(period.value, readShifts(), custom.value)
    const data = await loadStatistics(listEvents, range, robotId.value, () => request !== revision)
    if (request === revision) {
      report.value = data
      applied.value = filters
      result.value = severity.value = null
    }
  } catch (e) {
    if (request === revision) error.value = e.message || 'Statistics unavailable.'
  } finally {
    if (request === revision) loading.value = false
  }
}
onBeforeUnmount(() => { revision++ })
apply()

const completed = computed(() => report.value.missions.filter(m => m.state === 'COMPLETED'))
const failed = computed(() => report.value.missions.filter(m => m.state === 'FAILED'))
const completionSeries = computed(() => timeSeries(completed.value, report.value.period))
const alarmSeries = computed(() => timeSeries(report.value.alarms, report.value.period))
const alarmCodes = computed(() => breakdown(report.value.alarms, a => a.code || a.title))
const failureReasons = computed(() => breakdown(failed.value, m => m.error?.code || m.reason))
const alarmRobots = computed(() => breakdown(report.value.alarms.filter(a => a.robotId), a => a.robotId))
const performance = computed(() => robotPerformance(report.value, robots.robots))
const workloads = computed(() => performance.value.filter(r => r.id && r.completed)
  .map(r => ({ label: r.id, count: r.completed })).sort((a, b) => b.count - a.count))
const levels = computed(() => Object.entries(SEVERITY).map(([key, meta]) => ({
  ...meta, key, count: report.value.alarms.filter(a => a.severity === key).length,
})))
const rows = computed(() => {
  const data = report.value
  if (tab.value === 'Robots') return sortFleet(performance.value, sortKey.value, direction.value)
  if (tab.value === 'Missions') return data.missions.filter(m => !result.value || m.state === result.value)
  if (tab.value === 'Alarms') return data.alarms.filter(a => !severity.value || a.severity === severity.value)
  return completionSeries.value.buckets
})

function download() {
  const csv = statisticsCsv(tab.value, report.value, rows.value)
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'compass-' + tab.value.toLowerCase() + '-' + report.value.period.from + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <div class="statistics">
    <div class="report-bar">
      <div class="report-tabs">
        <button v-for="name in tabs" :key="name" :aria-pressed="tab === name" @click="open(name)">{{ name }}</button>
      </div>
      <template v-if="tab !== 'Planning'">
        <NSelect v-model:value="period" aria-label="Report period" :options="periods" size="small" />
        <template v-if="period === 'custom'">
          <NDatePicker v-model:value="custom[0]" type="datetime" size="small" placeholder="From" clearable />
          <NDatePicker v-model:value="custom[1]" type="datetime" size="small" placeholder="To" clearable />
        </template>
        <NSelect v-model:value="robotId" aria-label="Report robot" :options="robotOptions" filterable tag clearable placeholder="All robots" size="small" />
        <NButton size="small" :loading="loading" @click="apply">Apply</NButton>
        <NButton size="small" style="margin-left:auto" :disabled="!report || pending || loading || !!error || !rows.length" @click="download">Export CSV</NButton>
      </template>
    </div>

    <PlanningPanel v-if="tab === 'Planning'" />
    <template v-else>
    <p v-if="report && pending && !loading && !error" class="stats-note" role="status">Filters changed. Select Apply to update the report.</p>
    <FleetOverview v-if="tab === 'Overview'" />
    <p v-else-if="robots.lastPollError && tab === 'Robots'" class="stats-note">Fleet updates unavailable. Battery readings may be outdated.</p>
    <p v-if="error" class="stats-note" role="alert">{{ error }} {{ report ? 'Showing the previous complete report.' : '' }}</p>
    <p v-if="loading" class="stats-note" role="status">Loading report…</p>
    <template v-if="report">
      <div class="report-caption">
        <h2>{{ report.period.name }} · {{ report.robotId || 'All robots' }}</h2>
        <span>{{ formatEventTime(report.period.from) }} – {{ formatEventTime(report.period.to) }}</span>
        <span class="time-note">Local time · Apply to refresh</span>
      </div>
      <div class="metrics" role="group" aria-label="Period totals">
        <button v-for="state in FINISHED_STATES" :key="state" :aria-pressed="tab === 'Missions' && result === state"
                @click="open('Missions', state)">
          {{ MISSION_STATES[state].label }}
          <strong :class="{ fault: state === 'FAILED' && report.counts[state] }">{{ report.counts[state] }}</strong>
        </button>
        <div title="Completed missions divided by elapsed hours">Completed / hour<strong>{{ report.rate ?? '—' }}</strong></div>
        <div title="Completed / (completed + failed). Canceled missions are excluded.">Success rate<strong>{{ report.success == null ? '—' : report.success + '%' }}</strong></div>
        <button :aria-pressed="tab === 'Alarms'" @click="open('Alarms')">Alarms raised<strong>{{ report.alarms.length }}</strong></button>
      </div>

      <template v-if="tab === 'Overview'">
        <div class="stats-grid">
          <ReportChart title="Completed missions" :series="completionSeries" />
          <Breakdown title="Alarms by type" :rows="alarmCodes" />
        </div>
        <div class="table-heading">
          <h2>Failed missions</h2>
          <button @click="open('Missions', 'FAILED')">View all →</button>
        </div>
        <ReportTable tab="Missions" :rows="failed" :fleet="robots.byId" preview />
      </template>
      <template v-else>
        <div v-if="tab === 'Missions'" class="stats-grid three">
          <ReportChart title="Completed missions" :series="completionSeries" />
          <Breakdown title="Completed by robot" :rows="workloads" />
          <Breakdown title="Failure reasons" :rows="failureReasons" />
        </div>
        <div v-if="tab === 'Alarms'" class="stats-grid three">
          <ReportChart title="Alarms raised" :series="alarmSeries" />
          <Breakdown title="Alarms by type" :rows="alarmCodes" />
          <Breakdown title="Alarms by robot" :rows="alarmRobots" />
        </div>
        <div class="table-heading">
          <template v-if="tab === 'Robots'">
            <h2>Performance by robot</h2>
            <span>Totals by robot ID. Name and last battery are shown only for the current registration.</span>
          </template>
          <template v-else-if="tab === 'Missions'">
            <h2>Mission outcomes</h2>
            <button :aria-pressed="!result" @click="result = null">All results {{ report.missions.length }}</button>
            <span>Success = completed / (completed + failed)</span>
          </template>
          <template v-else>
            <h2>Alarms raised</h2>
            <button :aria-pressed="!severity" @click="severity = null">All</button>
            <button v-for="s in levels" :key="s.key" :aria-pressed="severity === s.key" @click="severity = s.key">
              <i :style="{ backgroundColor: s.color }" />{{ s.label }} {{ s.count }}
            </button>
          </template>
        </div>
        <ReportTable :tab="tab" :rows="rows" :fleet="robots.byId" @sort="sort">
          <template #sort="{ field }"><span v-if="sortKey === field">{{ direction === 1 ? '↑' : '↓' }}</span></template>
        </ReportTable>
      </template>
    </template>
    </template>
  </div>
</template>

<style>
.statistics { font-size: 13px; font-variant-numeric: tabular-nums; background: var(--ui-surface); min-height: 100%; }
.statistics button:not(:disabled) { cursor: pointer; }
.statistics .report-bar, .statistics .report-tabs, .statistics .table-heading, .statistics .report-caption {
  display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 7px 12px; border-bottom: 1px solid var(--ui-border);
}
.statistics .report-tabs { gap: 2px; padding: 0 10px 0 0; border: 0; border-right: 1px solid var(--ui-border); }
.statistics .report-tabs button, .statistics .table-heading button { padding: 5px 10px; color: var(--ui-muted); border-radius: 4px; }
.statistics .table-heading button { color: var(--ui-link); }
.statistics .report-bar .n-select { width: 166px; }
.statistics .report-bar .n-date-picker { width: min(192px, 100%); }
.statistics button[aria-pressed=true], .statistics button[aria-pressed]:hover { color: var(--ui-text); background: var(--ui-hover); }
.statistics button[aria-pressed=true] { box-shadow: inset 0 -2px var(--ui-primary); }
.statistics .report-caption { background: var(--ui-raised); gap: 8px 18px; padding-block: 9px; }
.statistics h2 { font-size: 13px; font-weight: 500; }
.statistics h2 span, .statistics .report-caption span, .statistics .table-heading span { font-size: 12px; color: var(--ui-muted); font-weight: 400; }
.statistics .time-note { margin-left: auto; }
.statistics .metrics { display: grid; grid-template-columns: repeat(6,minmax(0,1fr)); border-bottom: 1px solid var(--ui-border); }
.statistics .metrics > * { padding: 10px 16px; text-align: left; color: var(--ui-muted); border-right: 1px solid var(--ui-border); font-size: 12px; }
.statistics .metrics strong { display: block; font-size: 20px; font-weight: 400; color: var(--ui-text); }
.statistics .metrics .fault { color: color-mix(in srgb, #eb5555 72%, var(--ui-text)); }
.statistics .stats-grid { display: grid; grid-template-columns: 3fr 2fr; gap: 1px; border-bottom: 1px solid var(--ui-border); background: var(--ui-border); }
.statistics .stats-grid.three { grid-template-columns: 1.15fr 1fr 1.3fr; }
.statistics .stats-card { min-width: 0; padding: 12px 16px; background: var(--ui-surface); }
.statistics .stats-card h2 { display: flex; justify-content: space-between; gap: 6px; margin-bottom: 9px; }
.statistics .stats-card h2 a { color: var(--ui-link); font-size: 12px; }
.statistics .stats-note { padding: 7px 12px; background: color-mix(in srgb, #f3a043 12%, var(--ui-surface)); }
.statistics .stats-empty { font-size: 12px; color: var(--ui-muted); text-align: center; padding: 20px; }
.statistics .table-heading i { display: inline-block; margin-right: 6px; width: 7px; height: 7px; border-radius: 50%; }
@media (max-width: 850px) {
  .statistics .stats-grid, .statistics .stats-grid.three { grid-template-columns: minmax(0,1fr); }
  .statistics .metrics { grid-template-columns: repeat(3,minmax(0,1fr)); }
  .statistics .metrics > * { padding: 7px 10px; }
  .statistics .report-tabs { padding: 0; border: 0; }
  .statistics .report-tabs button { padding-inline: 6px; }
  .statistics .report-bar .n-select { width: calc(50% - 4px); }
  .statistics .report-bar .n-date-picker { width: 100%; }
  .statistics .time-note { margin-left: 0; }
}
</style>
