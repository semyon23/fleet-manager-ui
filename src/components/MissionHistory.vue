<script setup>
import { useListReturn } from '../composables/useListReturn'
import { ref, shallowRef, computed, watch } from 'vue'
import { NButton, NInput, NSelect, NDatePicker } from 'naive-ui'
import { useMapsStore } from '../stores/maps'
import { useRobotsStore } from '../stores/robots'
import { listMissions } from '../api/missions'
import { FINISHED_STATES, MISSION_STATES, matchesText } from '../lib/missions'
import MissionTable from './missions/MissionTable.vue'

defineProps({ selected: String })
defineEmits(['select'])
const maps = useMapsStore()
const robots = useRobotsStore()
const defaults = () => ({ states: [], robotId: null, mapId: null, from: null, to: null })
const filter = ref(defaults())
const text = ref('')
useListReturn('historyFilters', { filter, text })
const items = shallowRef([])
const shown = computed(() => items.value.filter(m => matchesText(m, text.value)))
const next = ref(null)
const loading = ref(false)
const error = ref('')
const states = FINISHED_STATES.map(value => ({ value, label: MISSION_STATES[value].label }))
const robotOptions = computed(() => robots.robots.map(r => ({ value: r.id, label: r.id })))
const mapOptions = computed(() => maps.maps.map(m => ({ value: m.id, label: m.name })))
let revision = 0

async function search(more = false) {
  const request = ++revision
  loading.value = true
  error.value = ''
  if (!more) {
    items.value = []
    next.value = null
  }
  const { states, robotId, mapId, from, to } = filter.value
  try {
    if (from != null && to != null && from >= to) throw new Error('End time must be after start time.')
    const page = await listMissions({
      state: (states.length ? states : FINISHED_STATES).join(','), robotId, mapId,
      from: from != null ? new Date(from).toISOString() : null,
      to: to != null ? new Date(to).toISOString() : null,
      limit: 50, before: next.value,
    })
    if (request !== revision) return
    items.value = [...items.value, ...page.items]
    next.value = page.nextCursor
  } catch (e) {
    if (request === revision) error.value = e.message || 'History unavailable'
  } finally {
    if (request === revision) loading.value = false
  }
}
watch(filter, () => search(), { deep: true, immediate: true })
</script>

<template>
  <div class="history">
    <div class="filters">
      <NInput v-model:value="text" size="small" placeholder="Search loaded missions" :input-props="{ title: 'Loaded missions · ID, name, robot, node, action or load ID' }" clearable />
      <NSelect v-model:value="filter.states" :options="states" multiple clearable max-tag-count="responsive" placeholder="All results" size="small" />
      <NSelect v-model:value="filter.robotId" :options="robotOptions" filterable tag clearable placeholder="All robots" size="small" />
      <NSelect v-model:value="filter.mapId" :options="mapOptions" filterable tag clearable placeholder="All maps" size="small" />
      <NDatePicker v-model:value="filter.from" type="datetime" clearable size="small" placeholder="Created from" />
      <NDatePicker v-model:value="filter.to" type="datetime" clearable size="small" placeholder="To" />
      <NButton size="small" :loading="loading" @click="search()">Refresh</NButton>
      <button @click="filter = defaults(); text = ''">Reset</button>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <MissionTable history @keydown.esc="selected && $emit('select')" :items="shown" :selected="selected" :busy="loading" @select="$emit('select', $event)">
      <div v-if="next || items.length" class="more">
        {{ shown.length }} / {{ items.length }} loaded
        <NButton v-if="next" size="small" :loading="loading" @click="search(true)">Load more</NButton>
      </div>
    </MissionTable>
  </div>
</template>

<style scoped>
.history { min-width: 0; display: flex; flex: 1; flex-direction: column; overflow: auto; }
.filters, .more { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 9px 12px; }
.filters { background: var(--ui-surface); border-bottom: 1px solid var(--ui-border); }
.filters > .n-input { width: 202px; }
.filters .n-select { width: 145px; }
.filters .n-date-picker { width: min(192px, 100%); }
.filters > button:last-child { color: var(--ui-link); cursor: pointer; }
.more { justify-content: center; font-size: 12px; color: var(--ui-muted); }
p { padding: 8px 12px; }
@media (max-width: 800px) {
  .filters > .n-input, .filters .n-select { width: calc(50% - 4px); }
  .filters .n-date-picker { width: 100%; }
  .history :deep(.scroll) { min-height: 155px; }
}
</style>
