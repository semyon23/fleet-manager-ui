<script setup>
import { computed } from 'vue'
import { footprint, interactionLinks, stationLabels } from '../lib/stations'
const props = defineProps({ stations:Array, waypoints:Array, resolution:Number, unit:Number, links:Boolean, preview:Boolean })
const boxes = computed(()=>props.stations.map(s=>footprint(s,props.resolution)).filter(Boolean))
const labels = computed(()=>{
  const ids = stationLabels(props.stations,props.unit,true)
  return props.stations.filter(s=>ids.has(s.id))
})
const access = computed(()=>props.links ? interactionLinks(props.stations,props.waypoints) : [])
</script>
<template>
  <g pointer-events="none">
    <g v-for="b in boxes" :key="b.s.id" :transform="'translate('+b.s.u+' '+b.s.v+') rotate('+(-b.angle)+')'"
       :stroke="preview ? 'var(--ui-primary)' : b.color" :fill="preview ? 'var(--ui-primary)' : b.color">
      <rect class="station-footprint" :x="-b.w" :y="-b.h" :width="2*b.w" :height="2*b.h" fill-opacity=".12"
            vector-effect="non-scaling-stroke" :stroke-dasharray="preview ? '5 3' : null"/>
      <line :x1="b.x || -b.w*.38" :x2="b.x || b.w*.38" :y1="b.y || -b.h*.38" :y2="b.y || b.h*.38"
            stroke-width="3" vector-effect="non-scaling-stroke"/>
    </g>
    <g v-for="({s,p},i) in access" :key="i" class="interaction-point" stroke="var(--ui-primary)">
      <line :x1="s.u" :y1="s.v" :x2="p.u" :y2="p.v" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>
      <g :transform="'translate('+p.u+' '+p.v+') scale('+unit+')'">
        <circle r="6" fill="none" stroke-width="1.5"/>
        <path v-if="Number.isFinite(p.theta)" :transform="'rotate('+(-p.theta*180/Math.PI)+')'" d="M6 0H16M12-3 16 0 12 3" fill="none" stroke-width="1.7"/>
      </g>
    </g>
    <g v-if="preview">
      <text v-for="s in labels" :key="s.id" :x="s.u" :y="s.v" :font-size="12*unit" text-anchor="middle" dominant-baseline="central"
            fill="var(--ui-text)" stroke="var(--ui-surface)" :stroke-width="3*unit" paint-order="stroke">{{ s.id }}</text>
    </g>
  </g>
</template>
