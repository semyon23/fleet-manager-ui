<script setup>
import { computed, nextTick, ref } from 'vue'
import { onClickOutside, useEventListener } from '@vueuse/core'
import { searchObjects } from '../../lib/mapInspection'
import StationOverview from './StationOverview.vue'

const props = defineProps({ index: Object, inspecting: Boolean, stations: Array, visits: Map, status: String })
const emit = defineEmits(['mode', 'pick'])
const open = defineModel('open', { type: Boolean, required: true })
const filters = defineModel('filters', { type: Object, required: true })
const box = ref(null)
const toggle = ref(null)
const query = ref('')
const results = computed(() => searchObjects(props.index, query.value))
const tabs = { objects: 'Objects', stations: 'Stations' }

function close() {
  open.value = false
  query.value = ''
}
// Close only the popup. Keep the station query and the inspected object.
useEventListener(box, 'keydown', event => {
  if (!open.value || event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  close()
  toggle.value.focus()
})
function find() {
  if (open.value) return close()
  open.value = true
  focusSearch()
}
function focusSearch() {
  nextTick(() => box.value?.querySelector('input')?.focus())
}
function changeTab(tab) {
  filters.value.tab = tab
  focusSearch()
}
function switchTab() {
  filters.value.tab = filters.value.tab === 'objects' ? 'stations' : 'objects'
  nextTick(() => box.value?.querySelector('[aria-selected=true]')?.focus())
}
function choose(item) {
  if (!item) return
  close()
  toggle.value.focus()
  emit('pick', item)
}
onClickOutside(box, close)
</script>

<template>
  <div ref="box" class="lookup">
    <div class="modes" role="group" aria-label="Map tools">
      <button ref="toggle" aria-label="Search map" title="Search map" :aria-expanded="open" @click="find">
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
          <circle cx="8" cy="8" r="5.5"/><path d="M12 12 18 18"/>
        </svg>
      </button>
      <button :aria-pressed="!inspecting" @click="close(); emit('mode', false)">Pan</button>
      <button :aria-pressed="inspecting" title="Inspect a road, point, station or zone" @click="close(); emit('mode', true)">Inspect</button>
    </div>
    <div v-if="open" class="popup" :class="{ wide: filters.tab === 'stations' }">
      <div role="tablist" aria-label="Map search" @keydown.left.prevent="switchTab" @keydown.right.prevent="switchTab">
        <button v-for="(label, tab) in tabs" :id="'lookup-' + tab" :key="tab" role="tab"
                :aria-selected="filters.tab === tab" :tabindex="filters.tab === tab ? 0 : -1"
                aria-controls="lookup-results" @click="changeTab(tab)">{{ label }}</button>
      </div>
      <div id="lookup-results" role="tabpanel" :aria-labelledby="'lookup-' + filters.tab">
        <div v-if="filters.tab === 'objects'" class="objects">
          <input v-model="query" type="search" aria-label="Find map object" placeholder="ID, name or type" @keydown.enter.prevent="choose(results[0])" />
          <p v-if="!query.trim()">Find points, roads, stations or zones</p>
          <p v-else-if="!results.length" role="status">No matching objects on this map</p>
          <button v-for="(item, i) of results" :key="i" @click="choose(item)">
            <span>{{ item.label }}</span>
            <span v-if="item.road">{{ item.road.edges.map(e => e.id).join(' · ') }}<small>{{ item.road.from }} {{ item.road.twoWay ? '↔' : '→' }} {{ item.road.to }}</small></span>
            <span v-else>{{ item.id }}<small>{{ item.raw.name }}</small></span>
          </button>
          <p v-if="results.length === 40">Showing up to 40 matches. Refine your search.</p>
        </div>
        <StationOverview v-else v-model="filters" :stations="stations" :visits="visits" :status="status"
                         @select="choose(index.nodes.get($event))" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.lookup { position: absolute; z-index: 1; top: 10px; right: 10px; max-width: calc(100% - 20px); }
.modes, .popup { background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: 5px; overflow: hidden; }
.modes { display: flex; width: max-content; margin-left: auto; }
button { cursor: pointer; padding: 6px 10px; }
.modes button + button { border-left: 1px solid var(--ui-border); }
button:hover, button[aria-pressed=true], button[aria-expanded=true] { color: var(--ui-link); background: var(--ui-hover); }
.popup { margin-top: 5px; width: min(295px, 100cqw - 20px); max-height: min(52cqh, 370px); overflow-y: auto; padding: 0 8px 8px; box-shadow: 0 4px 14px #0001; }
.popup.wide { width: min(382px, 100cqw - 20px); max-height: min(100cqh - 62px, 520px); }
[role=tablist] { display: flex; border-bottom: 1px solid var(--ui-border); margin-bottom: 8px; }
[role=tab] { flex: 1; color: var(--ui-muted); border-bottom: 2px solid transparent; }
[aria-selected=true] { color: var(--ui-text); border-bottom-color: var(--color-accent); }
input { width: 100%; padding: 6px 9px; background: var(--ui-canvas); border: 1px solid var(--ui-border); border-radius: 4px; }
.objects button { width: 100%; display: grid; grid-template-columns: 35% 1fr; gap: 8px; overflow-wrap: anywhere; text-align: left; border-bottom: 1px solid var(--ui-border); }
.objects button span:first-child, small, p { display: block; color: var(--ui-muted); font-size: 12px; }
p { padding: 8px 3px 1px; }
</style>
