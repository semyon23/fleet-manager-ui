<script setup>
import { computed } from 'vue'
import { rectangle } from '../../lib/slam/paint'
const props=defineProps({ editor:Object, unit:Number, map:Object })
const s=props.editor
const path=computed(()=>{
  const list=[...s.points]
  if (s.cursor && ['polygon','align'].includes(s.mode)) list.push(s.cursor)
  return list.map(p=>[p.x+.5,p.y+.5].join(',')).join(' ')
})
const box=computed(()=>s.points.length && ['select','rectangle'].includes(s.mode)
  ? rectangle(s.points[0],s.points.at(-1)) : null)
const stroke=computed(()=>['eraser','brush','line'].includes(s.mode))
</script>

<template>
  <g pointer-events="none" fill="none" stroke="#159ce4" :stroke-width="unit*1.6">
    <image v-if="s.preview?.mask" :href="s.preview.mask" :width="map.width" :height="map.height"
      style="image-rendering:pixelated;filter:brightness(.5) sepia(1) saturate(20) hue-rotate(320deg)"/>
    <rect v-if="s.selection" v-bind="s.selection" :stroke-dasharray="5*unit+' '+3*unit" fill="#159ce4" fill-opacity=".08"/>
    <rect v-if="box" v-bind="box" fill="#159ce4" fill-opacity=".22"/>
    <polyline v-else-if="s.points.length" :points="path" :stroke-width="stroke ? s.size : unit*2"
      :stroke-linecap="s.square ? 'square' : 'round'" :fill="s.mode==='polygon' ? '#159ce4' : 'none'" fill-opacity=".18" opacity=".8"/>
    <g v-if="s.cursor && stroke" :transform="'translate('+(s.cursor.x+.5)+' '+(s.cursor.y+.5)+')'"
      fill="#159ce4" fill-opacity=".25" :stroke-width="unit">
      <rect v-if="s.square" :x="-Math.floor((s.size-1)/2)-.5" :y="-Math.floor((s.size-1)/2)-.5" :width="s.size" :height="s.size"/>
      <circle v-else :r="s.size/2" :cx="s.size%2 ? 0 : .5" :cy="s.size%2 ? 0 : .5"/>
    </g>
    <circle v-for="(p,i) in stroke ? [] : s.points" :key="i" :cx="p.x+.5" :cy="p.y+.5" :r="3*unit" fill="white"/>
  </g>
</template>
