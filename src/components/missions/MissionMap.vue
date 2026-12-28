<script setup>
import { computed, ref, shallowRef, watch } from 'vue'
import { useElementSize } from '@vueuse/core'
import { NSelect } from 'naive-ui'
import MapNetwork from '../live/MapNetwork.vue'
import { defaultLayers } from '../../lib/mapLayers'
import { objectsAt } from '../../lib/mapInspection'
import { metricGrid, wheelFactor } from '../../lib/liveMap'
import { stepPins } from '../../lib/missionDestinations'

const props = defineProps({
  map: Object, destinations: Object, steps: Array, active: Number, target: Number,
})
const emit = defineEmits(['choose', 'select', 'cancel'])
const expanded = defineModel('expanded', { type: Boolean, default: false })
const svg = ref(null)
const plane = ref(null)
const { width, height } = useElementSize(plane)
const zoom = ref(1)
const middle = computed(() => ({ x: props.map.width / 2, y: props.map.height / 2 }))
const center = shallowRef(middle.value)
const unit = computed(() => Math.max(props.map.width / Math.max(1, width.value - 72),
  props.map.height / Math.max(1, height.value - 72)) / zoom.value)
const view = computed(() => {
  const w = Math.max(1, width.value) * unit.value, h = Math.max(1, height.value) * unit.value
  return { x: center.value.x - w / 2, y: center.value.y - h / 2, w, h }
})
const grid = computed(() => metricGrid(props.map.meta.resolution, unit.value))
const options = computed(() => props.destinations.items.map(item => ({
  label: item.name, value: item.id,
})))
const pins = computed(() => stepPins(props.steps, props.destinations.nodes))
const hits = shallowRef([])
const selected = computed(() => props.destinations.nodes.get(props.steps[props.active]?.nodeId))
const intent = computed(() => props.target < 0 ? 'Add step ' + (props.steps.length + 1)
  : (props.steps[props.target]?.nodeId ? 'Replace destination ' : 'Set destination ') + (props.target + 1))
const at = point => 'translate(' + point.x + ' ' + point.y + ') scale(' + unit.value + ')'

function fit() {
  center.value = middle.value
  zoom.value = 1
}
function locate(item) {
  if (!item) return
  center.value = { x: item.x, y: item.y }
}
function find(id) {
  const item = props.destinations.nodes.get(id)
  hits.value = item ? [item] : []
  locate(item)
}
watch([selected, () => props.active, () => props.target], () => {
  hits.value = []
  const p = selected.value
  if (!p) return
  const { x, y, w, h } = view.value
  const pad = 32 * unit.value
  if (p.x < x + pad || p.x > x + w - pad || p.y < y + pad || p.y > y + h - pad) locate(p)
})

function scale(factor, event) {
  const next = Math.max(1, Math.min(64, zoom.value * factor))
  if (next === 1) return fit()
  if (event) {
    const p = mapPoint(event)
    const ratio = zoom.value / next
    center.value = { x: p.x + (center.value.x - p.x) * ratio, y: p.y + (center.value.y - p.y) * ratio }
  }
  zoom.value = next
}
function mapPoint(e) {
  return new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.value.getScreenCTM().inverse())
}
let start = null
const dragging = ref(false)
function down(e) {
  if (!e.isPrimary || e.button !== 0) return
  start = { id: e.pointerId, x: e.clientX, y: e.clientY, center: center.value,
    step: e.target.closest('[data-step]')?.dataset.step }
  svg.value.setPointerCapture(e.pointerId)
}
function pan(e) {
  if (start?.id !== e.pointerId) return
  const dx = e.clientX - start.x, dy = e.clientY - start.y
  if (!dragging.value && Math.hypot(dx, dy) < 5) return
  dragging.value = true
  center.value = { x: start.center.x - dx * unit.value, y: start.center.y - dy * unit.value }
}
function end(e) {
  if (start?.id !== e.pointerId) return
  const click = e.type === 'pointerup' && !dragging.value && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5
  const step = start.step
  start = null
  dragging.value = false
  if (!click) return
  hits.value = []
  if (step != null) return emit('select', Number(step))
  const items = objectsAt(props.destinations, mapPoint(e), unit.value, defaultLayers)
  if (items.length === 1 && !items[0].problem) choose(items[0])
  else hits.value = items
}
function choose(item) {
  if (item.problem) return
  hits.value = []
  emit('choose', item.id)
}
</script>

<template>
  <section class="mission-map" aria-label="Destination map">
    <div class="tools">
      <NSelect size="small" filterable :value="null" :options="options" placeholder="Find by name or ID"
               aria-label="Find on map" @update:value="find"/>
      <button title="Zoom out" aria-label="Zoom out" :disabled="zoom === 1" @click="scale(1/1.35)">−</button>
      <button title="Zoom in" aria-label="Zoom in" :disabled="zoom === 64" @click="scale(1.35)">+</button>
      <button title="Fit map" aria-label="Fit map" @click="fit">
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M2 6V2H6M10 2H14V6M14 10V14H10M6 14H2V10"/>
        </svg>
      </button>
    </div>
    <div ref="plane" class="plane">
      <svg ref="svg" class="surface" :class="{ dragging }" :viewBox="[view.x,view.y,view.w,view.h].join(' ')"
           @wheel.prevent="scale(wheelFactor($event.deltaY, $event.deltaMode), $event)"
           @pointerdown="down" @pointermove="pan" @pointerup="end" @pointercancel="end" @lostpointercapture="end">
        <image v-if="map.pgmDataUrl" :href="map.pgmDataUrl" :width="map.width" :height="map.height"
               preserveAspectRatio="none" class="floor"/>
        <template v-if="grid">
          <defs>
            <pattern id="mission-grid" :width="grid.size" :height="grid.size" patternUnits="userSpaceOnUse">
              <path :d="'M0 '+grid.size+'V0H'+grid.size" fill="none" stroke="var(--ui-border)" :stroke-width="unit" />
            </pattern>
          </defs>
          <rect :x="view.x" :y="view.y" :width="view.w" :height="view.h" fill="url(#mission-grid)" />
        </template>
        <MapNetwork :map="map" :layers="defaultLayers" :padding="0" :unit="unit"/>
        <g v-for="p in destinations.items" :key="p.id" :transform="at(p)" class="target" :data-node="p.id">
          <title>{{ p.name }}{{ p.problem ? ' · ' + p.problem : '' }}</title>
          <circle :r="p.kind === 'station' ? 12 : 7" fill="transparent" />
          <path v-if="p.problem" d="M-4-4L4 4M4-4L-4 4" stroke="var(--warn)" stroke-width="2.5"/>
        </g>
        <circle v-if="hits.length === 1" :transform="at(hits[0])" r="15" fill="none" stroke="var(--ui-link)" stroke-dasharray="3 2" stroke-width="2"/>
        <g v-for="pin in pins" :key="pin.key" :transform="at(pin)" class="pin">
          <circle r="12" stroke="var(--ui-link)" stroke-width="1.5" fill="none" />
          <g v-for="(i, n) in pin.indices" :key="i" :data-step="i" :class="{ current: i === active }"
             :transform="'translate(' + ((n - (pin.indices.length - 1) / 2) * 24) + ' -23)'"
             role="button" tabindex="0" :aria-label="'Select step ' + (i+1)" :aria-pressed="i === active"
             @keydown.enter.prevent="emit('select',i)" @keydown.space.prevent="emit('select',i)">
            <circle r="11" stroke-width="1.5" />
            <text y="4" text-anchor="middle">{{ i + 1 }}</text>
          </g>
        </g>
      </svg>
      <div v-if="hits.length" class="choices">
        <button aria-label="Dismiss selection" @click="hits = []">×</button>
        <div v-for="item of hits" :key="item.id">
          <span>{{ item.name }}<small v-if="item.problem">{{ item.problem }}</small></span>
          <button v-if="!item.problem" @click="choose(item)">{{ intent }}</button>
        </div>
      </div>
    </div>
    <div class="hint">
      <span>{{ intent }}<span class="instruction"> · Choose a point or station</span></span>
      <button v-if="target >= 0 && steps[target]?.nodeId" @click="emit('cancel')">Cancel</button>
      <span v-else-if="grid" class="scale">{{ grid.metres }} m / cell</span>
      <button :aria-pressed="expanded" @click="expanded = !expanded">{{ expanded ? 'Show steps' : 'Expand map' }}</button>
    </div>
  </section>
</template>

<style scoped>
.mission-map { --warn: light-dark(#a75b08,#ffbe6a); display: flex; flex-direction: column; min-width: 0; container-type: inline-size;
  border: 1px solid var(--ui-border); border-radius: 5px; background: var(--ui-canvas); overflow: hidden; }
.tools, .hint, .choices div { display: flex; align-items: center; gap: 7px; padding: 8px 10px; }
.tools, .hint { background: var(--ui-raised); }
.tools { border-bottom: 1px solid var(--ui-border); }
.tools :deep(.n-select) { max-width: 320px; min-width: 0; margin-right: auto; }
button { color: var(--ui-link); cursor: pointer; }
.tools button { display: grid; place-items: center; height: 28px; width: 30px; flex: none; font-size: 17px;
  color: var(--ui-text); border: 1px solid var(--ui-border); border-radius: 4px; background: var(--ui-surface); }
button:disabled { opacity: .42; cursor: default; }
.tools button:hover:enabled { background: var(--ui-hover); }
.plane { position: relative; flex: 1; min-height: 0; }
.surface { width: 100%; height: 100%; position: absolute; inset: 0; cursor: grab; touch-action: none; user-select: none; }
.floor { opacity: .76; }
:global(.dark .mission-map .floor) { filter: invert(1); opacity: .4; }
.target, .pin [data-step] { cursor: pointer; }
.target:hover circle { stroke: var(--ui-link); stroke-width: 1.5; }
.dragging, .dragging * { cursor: grabbing; }
.pin [data-step] circle { fill: var(--ui-surface); stroke: var(--ui-link); }
.pin text { fill: var(--ui-text); font-size: 12px; }
.pin .current circle { fill: #3168ad; stroke: white; }
.pin .current text { fill: white; }
.hint { color: var(--ui-muted); font-size: 12px; border-top: 1px solid var(--ui-border); justify-content: space-between; }
.hint button { white-space: nowrap; }
.hint > span:first-child { margin-right: auto; }
.scale { margin-right: 10px; white-space: nowrap; }
@container (max-width: 510px) { .instruction, .scale { display: none; } }
.choices { position: absolute; bottom: 8px; left: 8px; right: 8px; max-height: 65%; overflow: auto; border-radius: 4px;
  background: var(--ui-surface); border: 1px solid var(--ui-border); box-shadow: 0 3px 14px #0002; }
.choices > button { position: absolute; top: 5px; right: 10px; font-size: 17px; }
.choices div { justify-content: space-between; padding-right: 36px; overflow-wrap: anywhere; }
.choices div button { flex: none; }
small { display: block; color: var(--warn); font-size: 12px; }
</style>
