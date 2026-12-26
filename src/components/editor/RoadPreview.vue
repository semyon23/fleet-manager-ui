<script setup>
import { computed } from 'vue'
const props = defineProps({ roads: Object, zoom: Number })
const junction = computed(() => props.roads.junction)
const curve = computed(() => props.roads.preview)
const line = points => points.map(p => p.x+','+p.y).join(' ')
</script>
<template>
  <g pointer-events="none" fill="none" stroke="#3490e7" :stroke-width="2.5/zoom">
    <g v-if="junction" class="junction-preview" :stroke="junction.error ? '#d76548' : '#3490e7'">
      <line v-for="(end,i) of junction.arms" :key="i" :x1="junction.center.x" :y1="junction.center.y"
        :x2="end.x" :y2="end.y" :stroke-dasharray="6/zoom"/>
      <circle v-for="(end,i) of junction.arms" :key="'p'+i" :cx="end.x" :cy="end.y" :r="4/zoom" fill="var(--ui-surface)"/>
      <circle :cx="junction.center.x" :cy="junction.center.y" :r="8/zoom" fill="var(--ui-surface)"/>
      <circle :cx="junction.center.x" :cy="junction.center.y" :r="2/zoom"/>
    </g>
    <g v-if="roads.start" class="curve-preview">
      <template v-if="curve?.end">
        <polyline v-if="curve.points" :points="line(curve.points)" :stroke-width="3/zoom"/>
        <g v-for="(c,i) of curve.controls" :key="i" :stroke-width="1.5/zoom">
          <line :x1="i?curve.end.x:roads.start.x" :y1="i?curve.end.y:roads.start.y" :x2="c.x" :y2="c.y" :stroke-dasharray="4/zoom"/>
          <circle :cx="c.x" :cy="c.y" :r="5/zoom" fill="var(--ui-surface)"/>
          <circle v-if="roads.end" :cx="c.x" :cy="c.y" :r="9/zoom" fill="transparent" stroke="none"
            pointer-events="all" cursor="grab" :data-handle="i ? 'end' : 'start'"/>
        </g>
        <circle :cx="curve.end.x" :cy="curve.end.y" :r="6/zoom" fill="var(--ui-surface)"/>
      </template>
      <circle :cx="roads.start.x" :cy="roads.start.y" :r="6/zoom" fill="var(--ui-surface)"/>
    </g>
  </g>
</template>
