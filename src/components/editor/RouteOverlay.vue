<script setup>
import { computed } from 'vue'
const props = defineProps({ check: Object, zoom: Number })
const result = computed(() => props.check.result)
const section = computed(() => result.value?.roads?.[props.check.highlight])
const path = roads => roads?.map(({ a, b }) => `M${a.u} ${a.v}L${b.u} ${b.v}`).join('')
const routePath = computed(() => path(result.value?.roads || result.value?.accessible))
const arrows = computed(() => {
  const out = []
  const roads = result.value?.roads || []
  const pixels = roads.reduce((sum, { a,b }) => sum + Math.hypot(b.u-a.u,b.v-a.v)*props.zoom, 0)
  if (!Number.isFinite(pixels)) return out
  const stride = Math.max(62, pixels/400)
  let offset = Math.min(19, pixels/2)
  for (const { a, b } of roads) {
    const dx = b.u - a.u, dy = b.v - a.v
    const length = Math.hypot(dx, dy) * props.zoom
    for (; offset < length; offset += stride) {
      out.push(`translate(${a.u+dx*offset/length} ${a.v+dy*offset/length}) rotate(${Math.atan2(dy,dx)*180/Math.PI}) scale(${1/props.zoom})`)
    }
    offset -= length
  }
  return out
})
</script>
<template>
  <g class="route-overlay" pointer-events="none" fill="none" stroke-linecap="round">
    <path v-if="routePath" :d="routePath" :stroke-width="8/zoom" stroke="var(--ui-surface)" opacity=".8"/>
    <path v-if="routePath" :d="routePath" :stroke="result.ok ? '#347ff0' : '#459fa7'"
      :stroke-width="(result.ok ? 5 : 3)/zoom" :stroke-dasharray="result.ok ? null : 6/zoom"/>
    <path v-if="result?.blocked" :d="path(result.blocked)" stroke="#dc5353" :stroke-width="5/zoom" :stroke-dasharray="6/zoom"/>
    <path v-if="section" class="selected-section" :d="path([section])" stroke="#e39731" :stroke-width="7/zoom"/>
    <path v-for="(transform,i) of arrows" :key="i" :transform="transform" d="M-5 -4L0 0L-5 4" stroke="#fff" stroke-width="1.8"/>
    <g v-for="(m,i) in check.markers" :key="m.label" :transform="`translate(${m.node.u} ${m.node.v}) scale(${1/zoom})`">
      <circle r="7" stroke="white" stroke-width="2" :fill="m.label==='A' ? '#20835d' : m.label==='B' ? '#c16a1a' : '#3269ac'"/>
      <g :transform="m.label==='B' ? 'translate(0 21)' : 'translate(0 -21)'">
        <circle r="10" stroke="white" :fill="m.label==='A' ? '#20835d' : m.label==='B' ? '#c16a1a' : '#3269ac'"/>
        <text fill="white" font-size="12" text-anchor="middle" y="4">{{ m.label }}</text>
      </g>
    </g>
  </g>
</template>
