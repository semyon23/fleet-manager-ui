<script setup>
import { useListReturn } from '../composables/useListReturn'
import { computed, ref, reactive, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NButton, NInput, NSelect } from 'naive-ui'
import { useMapsStore } from '../stores/maps'
import { listMissions } from '../api/missions'
import { ACTIVE_STATES, PRIORITIES, MISSION_STATES, activeMissions, matchesText, isFinished } from '../lib/missions'
import { useMissionPolling } from '../composables/useMissionPolling'
import MissionTable from '../components/missions/MissionTable.vue'
import MissionBuilder from '../components/missions/MissionBuilder.vue'
import MissionDrawer from '../components/MissionDrawer.vue'
import MissionHistory from '../components/MissionHistory.vue'

const maps = useMapsStore()
const route = useRoute()
const router = useRouter()
const history = computed(() => route.query.tab === 'history')
const selected = computed(() => typeof route.query.missionId === 'string' ? route.query.missionId : null)
function select(id) {
  router.replace({ query: { ...route.query, missionId: id } })
}
function switchTab(past) {
  if (past !== history.value) router.replace({ query: past ? { tab: 'history' } : {} })
}

const active = shallowRef([])
const checkedAt = ref(null)
const error = ref('')
const refresh = useMissionPolling(() => !history.value, async stopped => {
  try {
    const list = await activeMissions(listMissions, stopped)
    if (stopped()) return
    active.value = list
    checkedAt.value = Date.now()
    error.value = ''
  } catch (e) {
    if (!stopped()) error.value = e.message || 'Mission updates unavailable'
  }
})
const counters = computed(() => {
  const counts = { ALL: active.value.length }
  for (const m of active.value) counts[m.state] = (counts[m.state] || 0) + 1
  return ['ALL', ...ACTIVE_STATES].map(key => ({
    key, label: MISSION_STATES[key]?.label || 'All active', color: MISSION_STATES[key]?.color,
    count: checkedAt.value ? counts[key] || 0 : '—',
  }))
})
const defaults = () => ({ text: '', state: 'ALL', robot: null, map: null, priority: null })
const filters = reactive(defaults())
useListReturn('missionFilters', filters)
const priorities = Object.entries(PRIORITIES).map(([value, p]) => ({ value, label: p.label }))
const robotOptions = computed(() => Array.from(new Set(active.value.map(m => m.robotId || m.requestedRobotId).filter(Boolean)),
  value => ({ value, label: value })))
const mapOptions = computed(() => Array.from(new Set(active.value.map(m => m.mapId)),
  value => ({ value, label: maps.get(value)?.name || value })))
const filtered = computed(() => active.value.filter(m =>
  (filters.state === 'ALL' || filters.state === m.state) &&
  (!filters.robot || filters.robot === (m.robotId || m.requestedRobotId)) &&
  (!filters.map || filters.map === m.mapId) && (!filters.priority || filters.priority === m.priority) &&
  matchesText(m, filters.text)))

const builder = shallowRef(null)
function created(m) {
  builder.value = null
  Object.assign(filters, defaults())
  router.replace({ query: { missionId: m.id, tab: isFinished(m) ? 'history' : undefined } })
  refresh()
}
</script>

<template>
  <div class="missions">
    <div class="bar">
      <div class="tabs">
        <button :aria-pressed="!history" @click="switchTab(false)">Current</button>
        <button :aria-pressed="history" @click="switchTab(true)">History</button>
      </div>
      <div v-if="!history" class="counters" role="group" aria-label="Mission states">
        <button v-for="c in counters" :key="c.key" :aria-pressed="filters.state === c.key" @click="filters.state = c.key">
          <i v-if="c.color" :style="{background: c.color}" />{{ c.label }} <span>{{ c.count }}</span>
        </button>
      </div>
      <NButton size="small" style="margin-left:auto" :disabled="!maps.maps.length" @click="builder = {}">+ Create mission</NButton>
    </div>
    <div v-if="!history" class="filters">
      <NInput v-model:value="filters.text" size="small" clearable placeholder="Search by ID or name" />
      <NSelect v-model:value="filters.map" :options="mapOptions" size="small" filterable clearable placeholder="All maps" />
      <NSelect v-model:value="filters.robot" :options="robotOptions" size="small" filterable clearable placeholder="All robots" />
      <NSelect v-model:value="filters.priority" :options="priorities" size="small" clearable placeholder="All priorities" />
      <button class="reset" @click="Object.assign(filters, defaults())">Reset</button>
      <span class="count">{{ filtered.length }} / {{ active.length }} missions</span>
    </div>
    <div v-if="!history && error" role="alert" class="notice">{{ error }} {{ checkedAt ? 'Showing the last known queue.' : '' }}</div>
    <div class="workspace">
      <MissionHistory v-if="history" :selected="selected" @select="select" />
      <MissionTable v-else @keydown.esc="selected && select()" :items="filtered" :selected="selected" :now="checkedAt" :busy="!checkedAt && !error" @select="select" />
      <MissionDrawer v-if="selected" :key="selected" :mission-id="selected"
                     @close="select()" @changed="refresh" @copy="builder = { source: $event }" />
    </div>
    <MissionBuilder v-if="builder" :source="builder.source" @close="builder = null" @created="created" />
  </div>
</template>

<style scoped>
.missions { height: 100%; display: flex; flex-direction: column; font-size: 13px; overflow: auto; }
.bar, .tabs, .counters, .filters { display: flex; align-items: center; gap: 8px; }
.bar, .filters { background: var(--ui-surface); border-bottom: 1px solid var(--ui-border); padding: 6px 12px; }
.tabs { padding-right: 10px; border-right: 1px solid var(--ui-border); gap: 2px; }
button { cursor: pointer; }
.tabs button, .counters button { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; padding: 5px 10px; min-height: 30px; border-radius: 4px; color: var(--ui-muted); }
.counters { overflow-x: auto; scrollbar-width: thin; font-size: 12px; gap: 2px; }
.counters i { width: 7px; height: 7px; border-radius: 50%; }
.counters span { color: var(--ui-text); font-size: 14px; font-variant-numeric: tabular-nums; }
.bar button[aria-pressed]:hover, .bar button[aria-pressed=true] { background: var(--ui-hover); color: var(--ui-text); }
.bar button[aria-pressed=true] { box-shadow: inset 0 -2px var(--ui-primary); }
.filters { flex-wrap: wrap; padding-block: 9px; }
.filters .n-input { width: 215px; }
.filters .n-select { width: 150px; }
.reset { color: var(--ui-link); padding: 4px; }
.count { font-size: 12px; color: var(--ui-muted); padding-left: 12px; border-left: 1px solid var(--ui-border); }
.notice { padding: 6px 12px; background: color-mix(in srgb, #f3a043 12%, var(--ui-surface)); }
.workspace { display: flex; position: relative; flex: 1; min-height: 215px; }
@media (max-width: 980px) {
  .bar { flex-wrap: wrap; }
  .counters { order: 1; width: 100%; }
}
@media (max-width: 800px) {
  .filters .n-select, .filters .n-input { width: calc(50% - 4px); }
  .bar, .filters { padding: 6px 8px; }
}
</style>
