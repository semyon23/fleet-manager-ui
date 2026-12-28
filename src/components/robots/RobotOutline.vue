<script setup>
import { computed, ref, watch } from 'vue'
import { drawing, outlines } from '../../lib/factsheet'

const props = defineProps({ data: Object })
const options = computed(() => outlines(props.data))
const index = ref(0)
watch(options, () => { index.value = 0 })
const outline = computed(() => options.value[index.value])
const view = computed(() => outline.value && drawing(outline.value.vertices))
</script>

<template>
  <figure v-if="view">
    <select v-if="options.length > 1" v-model="index" aria-label="Robot outline">
      <option v-for="(item, i) in options" :key="i" :value="i">{{ item.envelope2dId || 'Outline ' + (i + 1) }}</option>
    </select>
    <svg viewBox="0 0 310 184" role="img" :aria-label="'Top view · ' + view.length + ' × ' + view.width + ' m, front right'">
      <polygon :points="view.points" :stroke-dasharray="outline.schematic ? '5 3' : null" />
      <g :transform="`translate(${view.ox} ${view.oy})`" class="origin">
        <path d="M-7 0H29 M23 -4L29 0 23 4 M0 7V-16 M-3 -12L0 -16 3 -12"/>
        <circle r="3" />
        <text x="38" y="4">X</text><text x="0" y="-20">Y</text>
      </g>
      <g class="dimensions">
        <path :d="`M${view.left} ${view.bottom + 5}V162 M${view.right} ${view.bottom + 5}V162 M${view.left} 157H${view.right}`"/>
        <path :d="`M${view.right + 5} ${view.top}H270 M${view.right + 5} ${view.bottom}H270 M265 ${view.top}V${view.bottom}`"/>
        <text :x="(view.left + view.right) / 2" y="176">{{ view.length }} m</text>
        <text :transform="`translate(282 ${(view.top + view.bottom) / 2}) rotate(-90)`">{{ view.width }} m</text>
      </g>
    </svg>
    <figcaption>{{ outline.schematic ? 'Schematic · assumed centre origin' : outline.description || outline.envelope2dId || 'Reported outline' }} · +X forward</figcaption>
  </figure>
  <p v-else>No outline or dimensions reported</p>
</template>

<style scoped>
figure { background: var(--ui-canvas); padding: 8px; border: 1px solid var(--ui-border); border-radius: 5px; text-align: center; }
select { background: var(--ui-surface); max-width: 100%; padding: 3px 6px; border: 1px solid var(--ui-border); }
svg { width: 100%; max-height: 156px; }
polygon { stroke: var(--ui-link); stroke-width: 1.5; fill: color-mix(in srgb, var(--ui-link) 10%, transparent); }
.origin { color: var(--ui-link); }
.dimensions, figcaption, p { color: var(--ui-muted); font-size: 12px; }
path, circle { fill: none; stroke: currentColor; }
.origin path { stroke-width: 1.5; }
circle { fill: var(--ui-canvas); }
text { font-size: 12px; text-anchor: middle; fill: currentColor; }
</style>
