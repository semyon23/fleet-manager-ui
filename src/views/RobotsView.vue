<script setup>
import { useListReturn } from '../composables/useListReturn'
import { useLoadFilter } from '../composables/useLoadFilter'
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NButton, NInput, NSelect } from 'naive-ui'
import { useRobotsStore } from '../stores/robots'
import { useRobotCommands } from '../stores/robotCommands'
import { useMapsStore } from '../stores/maps'
import { useAlarmsStore } from '../stores/alarms'
import { useSelectedRobotMission } from '../composables/useSelectedRobotMission'
import { usePositionStatus } from '../composables/usePositionStatus'
import { AVAILABILITY_OPTIONS } from '../lib/availability'
import { fleetRows, filterFleet, hasPosition, isLastReported, registrationKey } from '../lib/fleet'
import { diagnoseRobot } from '../lib/robotDiagnostics'
import FleetStatusCounters from '../components/FleetStatusCounters.vue'
import FleetTable from '../components/robots/FleetTable.vue'
import RobotDetails from '../components/live/RobotDetails.vue'
import RobotConfiguration from '../components/robots/RobotConfiguration.vue'

const store = useRobotsStore()
const maps = useMapsStore()
const alarms = useAlarmsStore()
const route = useRoute()
const router = useRouter()
const commands = useRobotCommands()
const rows = computed(() => fleetRows(store.robots, maps.maps, alarms.hasLoaded ? alarms.activeByRobot : null))
const alarmCount = computed(() => alarms.hasLoaded ? rows.value.filter(r => r.alarms).length : null)
const defaults = () => ({ search: '', states: [], map: null, mode: null, load: null, withAlarms: false })
const loadOptions = [
  { value: 'reported', label: 'Load reported' },
  { value: 'unreported', label: 'No load reported' },
  { value: 'missing', label: 'Load data missing' },
  { value: 'unknown', label: 'No telemetry' },
]
const searchHint = 'Search by ID, name, manufacturer, serial number, label or load ID'
const filters = reactive(defaults())
const { loadId, clearLoad } = useLoadFilter()
const filtered = computed(() => {
  const matches = filterFleet(rows.value, filters)
  return loadId.value ? matches.filter(r => r.robot.loads.some(load => load.loadId === loadId.value)) : matches
})
const stateOptions = [...AVAILABILITY_OPTIONS, { label: 'Unknown', value: 'UNKNOWN' }]
const mapOptions = computed(() => Array.from(new Map(rows.value.map(r => [r.mapId || '', r.map || 'No map'])),
  ([value, label]) => ({ value, label })))
const modeOptions = computed(() => Array.from(new Set(rows.value.map(r => r.mode || '')),
  value => ({ value, label: value || 'Unknown' })))
const counter = computed(() => filters.withAlarms ? 'WITH_ALARMS'
  : filters.states.length > 1 ? '' : filters.states[0] || 'ALL')

function resetFilters() {
  Object.assign(filters, defaults())
  clearLoad()
}

function selectCounter(key) {
  filters.withAlarms = key === 'WITH_ALARMS'
  filters.states = ['ALL', 'WITH_ALARMS'].includes(key) ? [] : [key]
}

watch(() => route.query.state, state => {
  if (stateOptions.some(option => option.value === state)) selectCounter(state)
}, { immediate: true })

useListReturn('fleetFilters', filters)
const selected = computed(() => store.byId.get(route.query.robotId))
function select(id) {
  router.replace({ query: { ...route.query, robotId: id } })
}
watch(filters, () => {
  if (selected.value && !filtered.value.some(r => r.id === selected.value.id)) select()
})
const { staleStates } = usePositionStatus()
const stale = computed(() => !selected.value || staleStates.value.has(selected.value.id))
const action = computed(() => selected.value?.paused ? 'resume' : 'pause')
const commandBlocked = computed(() => !selected.value || selected.value.lifecycle !== 'ACTIVE' ||
  isLastReported(selected.value, store.lastPollError) || (selected.value.paused && stale.value) ||
  commands.blocked(selected.value, action.value))
const snapshot = useSelectedRobotMission(() => selected.value?.lastStateAt && !stale.value ? selected.value : null)
const diagnosis = computed(() => diagnoseRobot(selected.value, snapshot.value.mission, { pollError: !!store.lastPollError, stale: stale.value }))
const configuring = ref(false)
const registering = ref(false)
const selectionKey = computed(() => selected.value && registrationKey(selected.value))
watch([() => route.query.robotId, selectionKey], ([id], [previousId, previousKey]) => {
  configuring.value = false
  if (previousKey && id === previousId) select()
})

function registered(id) {
  resetFilters()
  select(id)
}
</script>

<template>
  <div class="fleet">
    <div class="toolbar">
      <FleetStatusCounters controls="fleet-table" :by-state="store.byState" :fleet-ready="!!store.lastPollAt"
                           :alarm-count="alarmCount" :selected="counter" @select="selectCounter" />
      <NButton size="small" @click="registering = true">+ Register robot</NButton>
    </div>
    <div class="filters">
      <button v-if="loadId" class="reset" title="Clear load filter" @click="clearLoad">Load · {{ loadId }} ×</button>
      <NInput v-model:value="filters.search" class="search" :input-props="{ 'aria-label': searchHint, title: searchHint }" size="small" placeholder="Robot, serial, label or load ID" clearable />
      <NSelect v-model:value="filters.map" :options="mapOptions" size="small" aria-label="Map filter" placeholder="All maps" clearable />
      <NSelect v-model:value="filters.states" :options="stateOptions" size="small" aria-label="State filter" placeholder="All states"
               multiple clearable max-tag-count="responsive" />
      <NSelect v-model:value="filters.mode" :options="modeOptions" size="small" aria-label="Mode filter" placeholder="All modes" clearable />
      <NSelect v-model:value="filters.load" :options="loadOptions" size="small" aria-label="Load filter" placeholder="All loads" clearable />
      <button type="button" class="reset" @click="resetFilters">Reset</button>
      <span class="result">{{ filtered.length }} / {{ rows.length }} robots</span>
    </div>
    <div v-if="store.lastPollError || alarms.error" class="notice" role="status">
      <span v-if="store.lastPollError">Robot updates unavailable. {{ store.lastPollAt ? 'Showing last known data.' : '' }}</span>
      <span v-if="alarms.error">{{ alarms.hasLoaded ? 'Showing last known alarms.' : 'Alarm count unavailable.' }}</span>
    </div>
    <div class="workspace">
      <FleetTable @keydown.esc="selected && select()" :rows="filtered" :selected="selected?.id" :stale-states="staleStates" @select="select">
        <template v-if="!store.lastPollAt">{{ store.lastPollError ? 'Fleet unavailable' : 'Loading robots…' }}</template>
        <template v-else-if="!rows.length">No robots in the fleet yet</template>
        <template v-else>No robots match the current filters. <button class="reset" @click="resetFilters">Clear filters</button></template>
      </FleetTable>
      <aside v-if="selected" :key="selectionKey" aria-label="Robot details" @keydown.esc="select()">
        <header><h2>{{ selected.id }}</h2><button aria-label="Hide robot details" @click="select()">×</button></header>
        <div class="identity">
          <div v-if="!filtered.some(row => row.id === selected.id)">Outside current filters</div>
          <div v-if="selected.name !== selected.id">{{ selected.name }}</div>
          <div>{{ selected.connection }} · {{ selected.operatingMode || '—' }}</div>
          <RouterLink :to="{ name: 'live', query: { robotId: selected.id } }">Show on map</RouterLink>
        </div>
        <RobotDetails :robot="selected" :snapshot="snapshot" :diagnosis="diagnosis"
                      :positioned="hasPosition(selected)" :stale="stale">
          <template #actions="{ assessment, ready }">
            <NButton size="small" :disabled="commandBlocked || !ready(action)" @click="commands.send(selected, action, null, assessment)">
              {{ selected.paused ? 'Resume' : 'Pause' }}
            </NButton>
            <NButton size="small" @click="configuring = true">Configuration</NButton>
          </template>
        </RobotDetails>
        <div class="links">
          <RouterLink :to="{ name: 'events', query: { robotId: selected.id } }">Alarms</RouterLink>
          <RouterLink :to="{ name: 'events', query: { tab: 'journal', robotId: selected.id } }">Journal</RouterLink>
        </div>
      </aside>
    </div>
    <RobotConfiguration v-if="registering" @close="registering = false" @registered="registered" />
    <RobotConfiguration v-if="configuring && selected" :key="selectionKey" :robot="selected" @close="configuring = false" @deleted="select()" />
  </div>
</template>

<style scoped>
.fleet { height: 100%; display: flex; flex-direction: column; font-size: 13px; }
.toolbar, .filters, header, .links { display: flex; align-items: center; gap: 10px; }
.toolbar, .filters, header { padding: 6px 12px; background: var(--ui-surface); border-bottom: 1px solid var(--ui-border); }
.toolbar, header { justify-content: space-between; }
.filters { flex-wrap: wrap; gap: 8px; padding-block: 9px; }
.filters .n-select { width: 148px; }
.filters .search { width: 242px; }
.result, .identity, .links { color: var(--ui-muted); font-size: 12px; }
.result { border-left: 1px solid var(--ui-border); padding-left: 12px; }
a, .reset { color: var(--ui-link); cursor: pointer; }
a:hover, .reset:hover { text-decoration: underline; }
.reset { max-width: 100%; padding: 4px; overflow-wrap: anywhere; }
.notice { padding: 6px 14px; background: color-mix(in srgb, #f3a043 12%, var(--ui-surface)); }
.workspace { display: flex; flex: 1; min-height: 0; position: relative; }
aside { width: clamp(300px, 23vw, 355px); overflow: auto; overflow-wrap: anywhere; border-left: 1px solid var(--ui-border); background: var(--ui-surface); }
header { position: sticky; top: 0; z-index: 1; padding-left: 15px; font-size: 14px; }
header button { font-size: 19px; cursor: pointer; width: 26px; }
.identity, .links { padding: 10px 15px; line-height: 1.8; }
.identity { padding-bottom: 0; }
aside :deep(.actions) { display: grid; grid-template-columns: repeat(2, 1fr); }
.links { gap: 18px; border-top: 1px solid var(--ui-border); }
@media (max-width: 1150px) {
  aside { position: absolute; inset: 0 0 0 auto; z-index: 2; width: min(335px, 100%); box-shadow: -8px 0 20px #0001; }
}
@media (max-width: 820px) {
  .filters .n-select, .filters .search { width: calc(50% - 4px); }
  .toolbar, .filters { padding: 6px 8px; }
  .fleet { overflow-y: auto; }
  .workspace { min-height: 190px; }
}
</style>
