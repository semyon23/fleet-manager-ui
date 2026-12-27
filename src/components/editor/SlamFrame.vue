<script setup>
import { computed } from 'vue'
import { NModal } from 'naive-ui'
const props=defineProps({editor:Object,map:Object})
const s=props.editor
const frame=computed(()=>s.preview?.patch)
const roads=computed(()=>{
  if (!frame.value) return ''
  const nodes=new Map([...frame.value.waypoints,...frame.value.stations].map(p=>[p.id,p]))
  return props.map.edges.map(e=>{
    const a=nodes.get(e.from), b=nodes.get(e.to)
    return a && b ? 'M'+a.u+' '+a.v+'L'+b.u+' '+b.v : ''
  }).join('')
})
</script>
<template>
  <h3>Crop</h3>
  <div class="studio-pair">
    <button :aria-pressed="s.mode==='select'" @click="s.choose('select')">Select area</button>
    <button :disabled="!s.selection" @click="s.showPreview('crop')">Preview crop</button>
  </div>
  <h3>Extend (px)</h3>
  <div class="studio-pair">
    <label v-for="key in ['left','right','top','bottom']" :key="key" class="capitalize">{{ key }}
      <input type="number" min="0" v-model.number="s.margins[key]">
    </label>
  </div>
  <button @click="s.showPreview('extend')">Preview extension</button>
  <h3>Rotate map and network</h3>
  <div class="studio-pair">
    <button v-for="a in [90,180,270]" :key="a" :aria-pressed="s.angle===a" @click="s.angle=a">{{ a }}°</button>
    <button :aria-pressed="s.mode==='align'" @click="s.choose('align')">Align wall</button>
  </div>
  <label>Angle (°) · counterclockwise<input type="number" step=".1" v-model.number="s.angle"></label>
  <p v-if="s.mode==='align'">{{ s.hint }}</p>
  <button @click="s.showPreview('rotate')">Preview rotation</button>
  <NModal v-if="frame" show preset="card" title="SLAM map preview" style="width:min(780px,94vw)" @update:show="v=>!v && s.cancel()">
    <svg :viewBox="'0 0 '+frame.width+' '+frame.height" style="width:100%;height:46vh">
      <image :href="s.preview.url" :width="frame.width" :height="frame.height" style="image-rendering:pixelated"/>
      <path :d="roads" stroke="#2971c3" fill="none" vector-effect="non-scaling-stroke" />
      <polygon v-for="z in frame.zones" :key="z.id" :points="z.vertices.map(p=>p.u+','+p.v).join(' ')" fill="#d78a28" fill-opacity=".28" stroke="#d78a28" vector-effect="non-scaling-stroke"/>
      <circle v-for="p in [...frame.waypoints,...frame.stations]" :key="p.id" :cx="p.u" :cy="p.v" :r="Math.max(frame.width,frame.height)*(p.kind ? .006 : .0025)" :fill="p.kind?'#139c88':'#2971c3'"/>
    </svg>
    <p class="mt-2 text-sm">{{ frame.width }} × {{ frame.height }} px · {{ (frame.width*frame.meta.resolution).toFixed(2) }} × {{ (frame.height*frame.meta.resolution).toFixed(2) }} m</p>
    <p class="my-2 text-sm">{{ s.preview.operation==='rotate' ? 'Rotates the map and network around the center. World positions and headings will change.' : 'The world coordinates of map objects stay fixed.' }}</p>
    <p v-if="s.preview.copyOnly" class="text-sm">Resampling can affect thin obstacles. Check the new copy before use.</p>
    <div class="mt-4 flex justify-end gap-3">
      <button class="studio-control" @click="s.cancel">Cancel</button>
      <button class="rounded bg-(--ui-primary) px-4 py-2 text-(--ui-on-primary)" @click="s.confirm">{{ s.preview.copyOnly ? 'Save As' : 'Apply' }}</button>
    </div>
  </NModal>
</template>
