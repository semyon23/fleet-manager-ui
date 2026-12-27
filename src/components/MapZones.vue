<script setup>
import { computed } from 'vue'
import { centroid, pointsAttr, worldAngleToSvgDeg } from '../lib/geometry'
import { zoneTypeMeta } from '../lib/vda5050'
import { zoneIcons, zoneVisible } from '../lib/zoneLayers'
const props=defineProps({zones:Array,layers:Object,unit:Number,selected:Array,preview:Boolean,pattern:String})
const shapes=computed(()=>props.zones.filter(z=>props.preview || zoneVisible(z,props.layers)).map(z=>{
  const poly=z.vertices.map(p=>({x:p.u,y:p.v}))
  const meta=zoneTypeMeta(z.type)
  const speed=z.type==='SPEED_LIMIT' && Number.isFinite(z.maximumSpeed)
  const label=speed ? z.maximumSpeed+' m/s' : meta.label
  return {id:z.id,type:z.type,color:meta.color,points:pointsAttr(poly),center:centroid(poly),
    label:z.name ? z.name+' · '+label : label,active:props.selected?.includes(z.id),
    arrow:['DIRECTED','BIDIRECTED'].includes(z.type),angle:worldAngleToSvgDeg(z.direction),
    dashed:['RELEASE','COORDINATED_REPLANNING'].includes(z.type)}
}))
</script>
<template>
  <g pointer-events="none">
    <defs>
      <pattern :id="pattern" :width="9*unit" :height="9*unit" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <path :d="'M0 0V'+9*unit" :stroke-width="4*unit" :stroke="zoneTypeMeta('BLOCKED').color"/>
      </pattern>
    </defs>
    <g v-for="s in shapes" :key="s.id" :data-zone="s.id">
      <polygon class="map-zone" :points="s.points" :stroke="s.color" :stroke-width="s.active || preview ? 2.5 : 1.4"
        vector-effect="non-scaling-stroke" stroke-linejoin="round" :stroke-dasharray="preview || s.dashed ? '6 4' : null"
        :fill="s.type==='BLOCKED' ? 'url(#'+pattern+')' : s.color"
        :fill-opacity="Math.min(.8,layers.zoneOpacity*(s.type==='BLOCKED' ? .027 : .01))"/>
      <g :transform="'translate('+s.center.x+' '+s.center.y+') scale('+unit+')'">
        <g v-if="s.arrow || s.type==='RELEASE' || s.type==='ACTION'"
          :transform="'translate(0 '+(s.active ? -22 : 0)+') rotate('+(s.arrow ? s.angle : 0)+')'">
          <path :d="zoneIcons[s.type]" :stroke="s.color" stroke-width="2" fill="none" stroke-linejoin="round"
            stroke-linecap="round" transform="translate(-10 -10)"/>
        </g>
        <text v-if="layers.zoneNames || preview" :y="s.active ? -38 : 17">{{ s.label }}</text>
      </g>
    </g>
  </g>
</template>
<style scoped>
text {font:11px var(--font-sans);text-anchor:middle;fill:var(--ui-text);stroke:var(--ui-canvas);stroke-width:3;paint-order:stroke;stroke-linejoin:round}
</style>
