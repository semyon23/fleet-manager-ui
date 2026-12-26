<script setup>
import { onMounted, onBeforeUnmount, ref, shallowRef } from 'vue'
import { maps } from '../../api'

const props = defineProps({ summary: Object })
const container = ref(null)
const preview = shallowRef(null)
const failed = ref(false)
let observer

// List responses omit roads and the raster. Fetch visible rows only, without opening drafts.
async function load() {
  observer?.disconnect()
  failed.value = false
  try {
    const m = props.summary.full ? props.summary : await maps.getMap(props.summary.id)
    if (m.version !== props.summary.version) throw new Error('Refresh the map list')
    const nodes = new Map([...m.waypoints, ...m.stations].map(n => [n.id, n]))
    const path = m.edges.map(e => {
      const a = nodes.get(e.from), b = nodes.get(e.to)
      return a && b ? `M${a.u} ${a.v}L${b.u} ${b.v}` : ''
    }).join('')
    preview.value = { path, image: m.pgmDataUrl, count: m.waypoints.length, stations: m.stations.length }
  } catch { failed.value = true }
}
onMounted(() => {
  observer = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) load()
  })
  observer.observe(container.value)
})
onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div ref="container" class="flex items-center gap-3">
    <div class="map-thumbnail">
      <img v-if="preview?.image" alt="" :src="preview.image">
      <svg v-if="preview" :viewBox="`0 0 ${summary.width} ${summary.height}`" aria-hidden="true">
        <path :d="preview.path" stroke="#2862a9" stroke-width="1.2" fill="none" vector-effect="non-scaling-stroke" />
      </svg>
    </div>
    <div v-if="preview" class="text-xs text-(--ui-muted)">
      <div>{{ preview.count }} {{ preview.count === 1 ? 'point' : 'points' }}</div>
      <div>{{ preview.stations }} {{ preview.stations === 1 ? 'station' : 'stations' }}</div>
    </div>
    <button v-else-if="failed" class="text-(--ui-link)" @click="load">Retry</button>
    <span v-else>…</span>
  </div>
</template>

<style scoped>
.map-thumbnail { width:82px; height:52px; position:relative; border:1px solid var(--ui-border); background:#e4e9ef; border-radius:4px; overflow:hidden }
.map-thumbnail img,.map-thumbnail svg { width:100%; height:100%; object-fit:contain; position:absolute; inset:0 }
.map-thumbnail img { opacity:.74 }
</style>
