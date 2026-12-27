<script setup>
import { computed } from 'vue'
import { pixelToWorld, worldToPixel } from '../../lib/nav2meta'
import { zoneFrame, transformZone } from '../../lib/editor/zoneGeometry'
import PropertyInput from './PropertyInput.vue'
const props=defineProps({zone:Object,map:Object})
const emit=defineEmits(['update'])
const frame=computed(()=>zoneFrame(props.zone.vertices))
const center=computed(()=>pixelToWorld(props.map.meta,frame.value.u,frame.value.v,props.map.height))
const res=computed(()=>props.map.meta.resolution)
const measures=computed(()=>{
  const f=frame.value
  return f.radius ? [['radius','Radius (m)',f.radius*res.value]] :
    [['width','Length (m)',f.width*res.value],['height','Width (m)',f.height*res.value],['angle','Rotation (°)',f.angle*180/Math.PI]]
})
function change(key,value) {
  if (value==='' || !Number.isFinite(+value)) return
  const f=frame.value
  let patch
  if (key==='x' || key==='y') {
    const {x,y}={...center.value,[key]:+value}
    patch=worldToPixel(props.map.meta,x,y,props.map.height)
  } else if (key==='angle') patch={angle:+value*Math.PI/180}
  else if (+value<=0) return
  else if (key==='radius') {
    const ratio=+value/(f.radius*res.value)
    patch={width:f.width*ratio,height:f.height*ratio}
  } else patch={[key]:+value/res.value}
  emit('update',transformZone(props.zone,f,patch))
}
</script>
<template>
  <div v-if="frame && frame.width && frame.height" class="studio-pair">
    <label v-for="key in ['x','y']" :key="key">Center {{ key.toUpperCase() }} (m)
      <PropertyInput type="number" step=".1" :value="+center[key].toFixed(4)" @commit="change(key,$event)"/>
    </label>
    <label v-for="[key,title,value] in measures" :key="key">{{ title }}
      <PropertyInput type="number" :step="key==='angle' ? 5 : .1" :value="+value.toFixed(4)" @commit="change(key,$event)"/>
    </label>
  </div>
</template>
