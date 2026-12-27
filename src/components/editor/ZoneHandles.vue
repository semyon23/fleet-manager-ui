<script setup>
import { computed } from 'vue'
import { framePoint, zoneFrame } from '../../lib/editor/zoneGeometry'
import { zoneTypeMeta } from '../../lib/vda5050'
const props=defineProps({zone:Object,unit:Number,vertices:Boolean})
defineEmits(['start','insert'])
const frame=computed(()=>zoneFrame(props.zone.vertices))
const color=computed(()=>zoneTypeMeta(props.zone.type).color)
const handles=computed(()=>{
  const f=frame.value
  const indices=f.radius ? [[1,0]] : [[-1,-1],[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0]]
  return indices.map(([x,y])=>({x,y,...framePoint(f,x*(f.radius || f.width/2),y*f.height/2)}))
})
const top=computed(()=>framePoint(frame.value,0,-frame.value.height/2))
const rotate=computed(()=>framePoint(frame.value,0,-frame.value.height/2-26*props.unit))
const midpoints=computed(()=>props.zone.vertices.map((p,i)=>{
  const q=props.zone.vertices[(i+1)%props.zone.vertices.length]
  return {u:(p.u+q.u)/2,v:(p.v+q.v)/2}
}))
</script>
<template>
  <g v-if="frame" class="zone-handles" :stroke="color" :stroke-width="1.6*unit" fill="var(--ui-surface)"
    @mousedown.stop @click.stop @dblclick.stop>
    <template v-if="vertices">
      <circle v-for="(p,i) in midpoints" :key="'mid'+i" :cx="p.u" :cy="p.v" :r="4*unit"
        :fill="color" style="cursor:copy" @pointerdown.stop.prevent="$emit('insert',i)"><title>Insert vertex</title></circle>
      <circle v-for="(p,i) in zone.vertices" :key="i" :cx="p.u" :cy="p.v" :r="5*unit" style="cursor:move"
        @pointerdown.stop.prevent="$emit('start',$event,'vertex',i)"><title>Move vertex</title></circle>
    </template>
    <template v-else>
      <template v-if="!frame.radius">
        <line :x1="top.u" :y1="top.v" :x2="rotate.u" :y2="rotate.v" pointer-events="none"/>
        <circle :cx="rotate.u" :cy="rotate.v" :r="6*unit" class="zone-rotate" style="cursor:grab"
          @pointerdown.stop.prevent="$emit('start',$event,'rotate')"><title>Rotate zone</title></circle>
      </template>
      <rect v-for="p in handles" :key="p.x+','+p.y" :x="p.u-4*unit" :y="p.v-4*unit" :width="8*unit" :height="8*unit"
        class="zone-resize" :style="{cursor:p.x && p.y ? p.x*p.y>0 ? 'nwse-resize' : 'nesw-resize' : p.x ? 'ew-resize' : 'ns-resize'}"
        @pointerdown.stop.prevent="$emit('start',$event,'resize',[p.x,p.y])"><title>Resize zone</title></rect>
    </template>
    <g :transform="'translate('+frame.u+' '+frame.v+') scale('+unit+')'" class="zone-move"
      stroke-width="1.6" style="cursor:move" @pointerdown.stop.prevent="$emit('start',$event,'move')">
      <title>Drag to move the zone</title>
      <circle r="9"/><path d="M0-5V5M-5 0H5"/>
    </g>
  </g>
</template>
