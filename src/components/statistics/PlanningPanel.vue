<script setup>
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { NButton, NDatePicker, NSelect } from 'naive-ui'
import { useMapsStore } from '../../stores/maps'
import { usePlanningMetrics } from '../../composables/usePlanningMetrics'
import { formatEventTime } from '../../lib/journal'
import { metricLabels, metricValue } from '../../lib/planningMetrics'
import { statusLabel } from '../../lib/trafficLabels'
import PlanningCycle from './PlanningCycle.vue'

const maps = useMapsStore()
const mapId = ref(null)
const range = shallowRef(null)
const mapError = ref('')
const options = computed(() => maps.maps.map(map => ({ label: map.name, value: map.id })))
watch(options, list => {
  if (!list.some(item => item.value === mapId.value)) mapId.value = list[0]?.value ?? null
}, { immediate: true })

async function refreshMaps() {
  try { await maps.load(); mapError.value = '' }
  catch { mapError.value = 'Map list unavailable.' }
}

onMounted(() => { if (!maps.count) void refreshMaps() })
const { state, mock, load } = usePlanningMetrics({ getMap: () => maps.saved(mapId.value), range, refreshMaps })
const data = computed(() => state.value.data)
const cycles = computed(() => (data.value?.cycleIds || []).slice().reverse().map(value => ({ label: value, value })))
</script>

<template>
  <section class="planning" aria-label="Planning metrics">
    <div class="controls">
      <label>Map<NSelect v-model:value="mapId" aria-label="Planning map" :options="options" placeholder="Select a map" size="small" filterable /></label>
      <label>Period<NDatePicker v-model:value="range" type="datetimerange" size="small" clearable
        start-placeholder="Available history" end-placeholder="End" /></label>
      <label>Cycle<NSelect :value="state.cycleId" aria-label="Planning cycle" :options="cycles" clearable
        size="small" placeholder="Latest cycle" :disabled="!cycles.length" @update:value="load($event)" /></label>
      <NButton size="small" :loading="state.pending" :disabled="mock" @click="mapId ? load(state.cycleId) : refreshMaps()">Refresh</NButton>
    </div>
    <p v-if="mapError" role="alert">{{ mapError }}</p>
    <p v-if="mock">Planning metrics are available on FMS Control 15.7.</p>
    <p v-else-if="!mapId && !mapError">Select a map to view planning metrics.</p>
    <p v-if="state.error" role="alert">{{ state.error }} {{ data ? 'Last available report shown.' : '' }}</p>
    <p v-if="state.notice" role="status">{{ state.notice }}</p>
    <p v-if="state.pending" role="status">Reading planning metrics…</p>
    <template v-if="data">
      <p class="caption">
        {{ data.mapId }} · Active v{{ data.mapVersion }} · Revision {{ data.environmentRevision }} · {{ formatEventTime(data.capturedAt) }}
      </p>
      <p class="caption">{{ formatEventTime(data.from) }} – {{ formatEventTime(data.to) }} · Local time · Up to {{ data.capacity }} cycles</p>
      <p v-if="data.historyTruncated" role="status" class="history">
        Partial history · {{ data.evictedCycles }} older cycles evicted
        <template v-if="data.oldestAvailableAt"> · Available since {{ formatEventTime(data.oldestAvailableAt) }}</template>
      </p>
      <p v-if="!cycles.length" role="status">No planning cycles for this period.</p>
      <div class="table-wrap">
        <table aria-label="Planning timing summary">
          <thead><tr><th>Metric (ms)</th><th>Samples</th><th>Mean</th><th>P95</th><th>Max</th></tr></thead>
          <tbody>
            <tr v-for="(label, name) in metricLabels" :key="name">
              <th scope="row">{{ label }}</th>
              <td>{{ data[name].count }}</td>
              <td v-for="field in ['mean', 'p95', 'max']" :key="field">
                {{ data[name].count ? metricValue(data[name][field]) : '—' }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="outcomes">
        <div>Cycles without command <strong>{{ data.cyclesWithoutCommand }}</strong></div>
        <div>Orders awaiting acknowledgement <strong>{{ data.ordersAwaitingAck }}</strong></div>
        <details v-if="Object.keys(data.outcomes).length">
          <summary>Participant outcomes</summary>
          <p v-for="(total, outcome) in data.outcomes" :key="outcome">{{ statusLabel(outcome) }} · {{ total }}</p>
        </details>
      </div>
      <PlanningCycle v-if="data.cycle" :cycle="data.cycle" />
    </template>
  </section>
</template>

<style scoped>
.planning { padding: 16px; max-width: 1150px; display: grid; gap: 12px; overflow-wrap: anywhere; }
.controls, .outcomes { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px 16px; }
.controls label { display: grid; gap: 4px; min-width: 138px; max-width: 100%; color: var(--ui-muted); }
.caption, p { color: var(--ui-muted); }
.history { background: var(--ui-raised); padding: 6px 9px; }
.table-wrap { overflow: auto; }
table { width: 100%; text-align: right; }
th, td { padding: 8px; border-bottom: 1px solid var(--ui-border); }
th:first-child { text-align: left; }
th { color: var(--ui-muted); font-weight: 500; }
strong { margin-left: 4px; font-weight: 500; }
summary { cursor: pointer; color: var(--ui-link); }
@media (max-width: 600px) {
  .planning { padding: 10px; }
  th, td { padding: 6px 4px; }
}
</style>
