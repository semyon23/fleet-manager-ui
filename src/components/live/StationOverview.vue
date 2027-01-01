<script setup>
import { computed, ref, watch } from 'vue'
import { stationMeta, stationTypes } from '../../lib/stations'
import { stationActivities, stationFilters, stationOverview, stationScopes } from '../../lib/stationOverview'
import StationVisitNotice from './StationVisitNotice.vue'

const props = defineProps({ stations: Array, visits: Map, status: String })
const filters = defineModel({ type: Object, required: true })
const emit = defineEmits(['select'])
const types = computed(() => {
  const present = new Set(props.stations.map(s => stationMeta(s).type))
  return stationTypes.filter(t => present.has(t.type))
})
const overview = computed(() => stationOverview(props.stations, props.visits, filters.value))
const capturedAt = computed(() => props.visits?.values().next().value?.capturedAt)
const pageSize = 30
const limit = ref(pageSize)
const list = ref(null)
watch(filters, () => {
  limit.value = pageSize
  if (list.value) list.value.scrollTop = 0
}, { deep: true })

function count(key) {
  const value = overview.value.counts[key]
  if (key === 'all' && !filters.value.activity && !filters.value.query.trim()) return value
  if (!props.visits) return '—'
  if (overview.value.incomplete) return value ? '≥' + value : '—'
  return value
}

function selectFirst() {
  const first = overview.value.rows[0]
  if (first) emit('select', first.id)
}

function showResult(row, action) {
  if (action.result === 'FINISHED' || action.result === 'FAILED') return true
  return !row.planned && !row.preview.paused && !row.preview.waiting
}
</script>

<template>
  <section aria-label="Station overview">
    <p v-if="!stations.length" role="status">No stations on this map</p>
    <template v-else>
      <div class="scopes" role="group" aria-label="Station counts">
        <button v-for="[key, label] in stationScopes" :key="key" :aria-pressed="filters.scope === key"
                @click="filters.scope = key">
          {{ label }} <strong>{{ count(key) }}</strong>
        </button>
      </div>
      <div class="search">
        <input v-model="filters.query" type="search" aria-label="Find station, robot, mission or load"
               placeholder="Station, robot, mission or load" @keydown.enter.prevent="selectFirst" />
        <button class="link" @click="filters = stationFilters({ tab: 'stations' })">Reset</button>
      </div>
      <div class="filters">
        <select v-model="filters.type" aria-label="Station type">
          <option value="">All types</option>
          <option v-for="type in types" :key="type.type" :value="type.type">{{ type.label }}</option>
        </select>
        <select v-model="filters.activity" aria-label="Station activity">
          <option value="">All activities</option>
          <option v-for="[key, label] in stationActivities" :key="key" :value="key">{{ label }}</option>
        </select>
      </div>
      <StationVisitNotice :status="status" :incomplete="overview.incomplete" :captured-at="capturedAt" />
      <p v-if="!overview.rows.length && visits && !overview.incomplete" role="status">No matching stations</p>
      <div ref="list" class="results" role="list" aria-label="Stations on this map">
        <div v-for="row in overview.rows.slice(0, limit)" :key="row.id" role="listitem">
          <button class="station" @click="emit('select', row.id)">
            <span class="title">
              <span>{{ row.name || row.id }} <small v-if="row.name && row.name !== row.id">· {{ row.id }}</small></span>
              <small v-if="row.upcoming">Upcoming · {{ row.upcoming }}</small>
            </span>
            <span class="detail">
              {{ row.label }}
              <template v-if="row.preview">
                · {{ status === 'stale' ? 'Last known' : row.planned ? 'Planned' : 'Current' }} · {{ row.preview.robotId }} · {{ row.preview.missionId }}
              </template>
              <template v-if="row.none"> · No assigned visits</template>
              <template v-if="row.incomplete"> · Incomplete data</template>
            </span>
            <span v-if="row.preview" class="operations">
              <span v-if="row.preview.failureNote" class="failed">Step or action failed</span>
              <span v-if="row.preview.paused" class="hold">Paused</span>
              <span v-else-if="row.preview.waiting" class="hold">Waiting for traffic</span>
              <template v-for="(action, i) of row.preview.actions" :key="i">
                <span v-if="action.exchange">→</span>
                <span>{{ action.label }} <span v-if="showResult(row, action)" :class="action.state.tone">{{ action.state.label }}</span></span>
              </template>
            </span>
            <small v-if="row.current > 1 || (row.current && row.planned)">{{ row.current }} current · Open for details</small>
          </button>
        </div>
      </div>
      <button v-if="overview.rows.length > limit" class="link more" @click="limit += pageSize">Show more stations</button>
    </template>
  </section>
</template>

<style scoped>
section { font-size: 13px; overflow-wrap: anywhere; }
button { cursor: pointer; }
.scopes, .search, .filters { display: grid; gap: 6px; margin-bottom: 7px; }
.scopes { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
.scopes button { font-size: 12px; color: var(--ui-muted); padding: 3px 0; border-radius: 4px; border: 1px solid var(--ui-border); }
strong { display: block; font-size: 15px; font-weight: 500; color: var(--ui-text); font-variant-numeric: tabular-nums; }
.scopes button[aria-pressed=true] { border-color: var(--ui-link); background: var(--ui-hover); color: var(--ui-link); }
.search { grid-template-columns: minmax(0, 1fr) auto; }
.filters { grid-template-columns: 1fr 1.15fr; }
select, input { min-width: 0; background: var(--ui-canvas); padding: 5px 7px; border: 1px solid var(--ui-border); border-radius: 4px; }
input:focus, select:focus-visible { outline: 1px solid var(--ui-link); outline-offset: -1px; }
.link { color: var(--ui-link); padding: 3px 5px; }
.link:hover { text-decoration: underline; }
.more { width: 100%; }
.results { max-height: clamp(150px, 100cqh - 300px, 280px); overflow-y: auto; overscroll-behavior: contain; }
.station { width: 100%; padding: 7px 6px; text-align: left; border-top: 1px solid var(--ui-border); }
.station:hover, .scopes button:hover { background: var(--ui-hover); }
.station:focus-visible { outline-offset: -2px; }
.title { display: flex; justify-content: space-between; gap: 6px; align-items: baseline; }
.title > small { white-space: nowrap; color: var(--ui-link); }
.detail, small, p, .muted { font-size: 12px; color: var(--ui-muted); }
.detail { display: block; }
p { padding: 3px 5px 7px; }
.operations { display: flex; flex-wrap: wrap; gap: 2px 7px; font-size: 12px; margin-top: 2px; }
.active { color: var(--ui-link); }
.done { color: light-dark(#187552, #69cda6); }
.failed { color: light-dark(#b43a36, #f88d89); }
.hold { color: light-dark(#895009, #f3bc75); }
</style>
