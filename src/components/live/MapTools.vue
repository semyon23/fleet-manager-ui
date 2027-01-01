<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { pixelToWorld } from '../../lib/nav2meta'

const props = defineProps({
  following: Boolean, canFollow: Boolean, grid: Object, fullscreen: Boolean,
  plane: Object, map: Object, padding: Number, viewport: Object,
})
defineEmits(['zoom', 'fit', 'center', 'follow', 'reset', 'fullscreen'])

const svg = computed(() => props.plane?.ownerSVGElement)
const coordinates = ref('')
let pointer = null
let frame = null
const metres = value => (Math.abs(value) < 0.005 ? 0 : value).toFixed(2)

function schedule() {
  if (pointer && frame === null) frame = requestAnimationFrame(readPosition)
}
function readPosition() {
  frame = null
  // Use the rendered transform, including the camera's motion while following a robot.
  const matrix = props.plane?.getScreenCTM()
  if (!matrix || !pointer) return
  const point = pointer.matrixTransform(matrix.inverse())
  const { x, y } = pixelToWorld(props.map.meta, point.x - props.padding, point.y - props.padding, props.map.height)
  coordinates.value = 'X ' + metres(x) + ' m    Y ' + metres(y) + ' m'
  if (props.plane.getAnimations().length) schedule()
}
function clear() {
  if (frame !== null) cancelAnimationFrame(frame)
  frame = null
  pointer = null
  coordinates.value = ''
}
useEventListener(svg, ['pointerenter', 'pointermove', 'wheel'], event => {
  if (event.pointerType === 'touch') return
  pointer = new DOMPoint(event.clientX, event.clientY)
  schedule()
}, { passive: true })
useEventListener(svg, ['pointerleave', 'pointercancel'], clear)
watch(() => props.viewport, schedule, { flush: 'post' })
onBeforeUnmount(clear)
</script>

<template>
  <div class="readouts">
    <div v-if="grid" class="scale">
      <div><i :style="{ width: grid.screen + 'px' }"></i> {{ grid.metres }} m</div>
      Large cell · {{ grid.metres }} × {{ grid.metres }} m
    </div>
    <span v-if="coordinates" class="coordinates" aria-label="Cursor coordinates">{{ coordinates }}</span>
  </div>
  <div class="tools" role="group" aria-label="Map controls">
    <button title="Zoom out" aria-label="Zoom out" @click="$emit('zoom', -1)">−</button>
    <button title="Zoom in" aria-label="Zoom in" @click="$emit('zoom', 1)">+</button>
    <button title="Center map" aria-label="Center map" @click="$emit('center')">
      <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></svg>
    </button>
    <button title="Fit to map" aria-label="Fit to map" @click="$emit('fit')">
      <svg viewBox="0 0 20 20"><path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5"/></svg>
    </button>
    <button v-if="!fullscreen" :disabled="!canFollow" :aria-pressed="following" :title="following ? 'Stop following' : 'Follow selected robot'"
            aria-label="Follow selected robot" @click="$emit('follow')">
      <svg viewBox="0 0 20 20"><path d="m3 9 14-6-6 14-2-6Z" :fill="following ? 'currentColor' : 'none'" /></svg>
    </button>
    <button v-if="!fullscreen" title="Reset view" aria-label="Reset view" @click="$emit('reset')">
      <svg viewBox="0 0 20 20"><path d="M3 9a7 7 0 1 1 1.5 5M3 3v6h6"/></svg>
    </button>
    <button :title="fullscreen ? 'Exit fullscreen (Esc)' : 'Fullscreen monitoring'"
            :aria-label="fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'" @click="$emit('fullscreen')">
      <svg viewBox="0 0 20 20">
        <path v-if="fullscreen" d="M2 8h6V2M8 8 2 2m16 10h-6v6m0-6 6 6"/>
        <path v-else d="M2 8V2h6M2 2l6 6m4 10h6v-6m0 6-6-6"/>
      </svg>
    </button>
  </div>
</template>

<style scoped>
.tools, .readouts { position: absolute; bottom: 12px; }
.readouts { left: 12px; display: flex; align-items: flex-end; gap: 6px; pointer-events: none; }
.coordinates { white-space: pre; font-size: 12px; font-variant-numeric: tabular-nums; padding: 5px 9px; }
.tools, .scale, .coordinates {
  background: color-mix(in srgb, var(--ui-surface) 94%, transparent);
  border: 1px solid var(--ui-border);
  border-radius: 5px;
}
.tools { display: flex; right: 12px; }
button { display: grid; place-items: center; width: 35px; height: 34px; font-size: 19px; cursor: pointer; }
button + button { border-left: 1px solid var(--ui-border); }
button:hover:enabled, button[aria-pressed=true] { background: var(--ui-hover); color: var(--ui-link); }
button:disabled { opacity: .4; cursor: default; }
svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linejoin: round; }
.scale { padding: 5px 9px; font-size: 11px; color: var(--ui-muted); }
.scale div { display: flex; align-items: center; gap: 7px; color: var(--ui-text); }
.scale i { height: 6px; border: 1px solid currentColor; border-top: 0; }
@container (max-width: 640px) {
  .readouts { flex-direction: column-reverse; align-items: flex-start; }
}
@container (max-width: 455px) {
  .tools { flex-direction: column-reverse; right: 6px; bottom: 6px; }
  button + button { border-left: 0; border-bottom: 1px solid var(--ui-border); }
  .readouts { left: 6px; bottom: 6px; }
}
</style>
