<script setup>
import { computed } from 'vue'
const props = defineProps({ path:Object, zoom:Number, bounds:Object })
const label = computed(() => {
  const p = props.path
  if (!p?.end) return ''
  return [p.end.kind,p.lengthM && p.lengthM.toFixed(3)+' m',p.angle!=null && p.angle.toFixed(1)+'°',
    p.radiusM && 'R '+p.radiusM.toFixed(2)+' m'].filter(Boolean).join(' · ')
})
const width = computed(() => label.value.length*7.4+16)
const transform = computed(() => {
  const {end} = props.path, box = props.bounds, z = props.zoom
  const x = box && (box.right-end.x)*z<width.value+55 ? -width.value-15 : 15
  const y = box && (end.y-box.top)*z<62 ? 19 : -39
  return 'translate('+end.x+' '+end.y+') scale('+(1/z)+') translate('+x+' '+y+')'
})
</script>
<template>
  <g v-if="label" pointer-events="none" class="road-dimension" :transform="transform">
    <rect :width="width" height="25" rx="4" fill="var(--ui-surface)" stroke="var(--ui-link)"/>
    <text x="8" y="17" font-size="12" font-family="var(--font-mono)" fill="var(--ui-text)">{{ label }}</text>
  </g>
</template>
