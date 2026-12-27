<script setup>
import { computed, reactive, watch, ref } from 'vue'
import { zoneGroup } from '../../lib/editor/zoneGeometry'
const props=defineProps({zones:Array,ids:Array,resolution:Number})
const emit=defineEmits(['apply','delete','preview'])
const mode=ref('')
const options=reactive({dx:1,dy:0,axis:'vertical',speed:.5,prefix:'Zone-'})
const group=computed(()=>props.zones.filter(z=>props.ids.includes(z.id)))
const allSpeed=computed(()=>group.value.every(z=>z.type==='SPEED_LIMIT'))
const draft=computed(()=>{
  if (!mode.value) return null
  try { return zoneGroup(props.zones,props.ids,{...options,mode:mode.value},props.resolution) }
  catch (error) { return {error:error.message} }
})
function begin(next) {
  mode.value=next
  options.dx=next==='mirror' ? 0 : 1
  options.dy=0
}
function apply() {
  if (!draft.value?.zones) return
  emit('apply',draft.value)
  mode.value=''
}
watch(draft,v=>emit('preview',v?.changed || []))
watch(()=>props.ids,()=>{mode.value=''})
defineExpose({cancel:()=>{mode.value=''},mode})
</script>
<template>
  <div class="studio-form operations">
    <h3 v-if="ids.length>1">{{ ids.length }} zones</h3>
    <template v-if="!mode">
      <div class="placement-tools">
        <button @click="begin('move')">Move</button>
        <button @click="begin('copy')">Copy</button>
        <button @click="begin('mirror')">Mirror</button>
      </div>
      <template v-if="ids.length>1">
        <button @click="begin('rename')">Rename zones</button>
        <button v-if="allSpeed" @click="begin('speed')">Change speed</button>
        <button @click="$emit('delete')">Delete zones</button>
      </template>
      <p>Shift-click to add or remove zones.</p>
    </template>
    <template v-else>
      <label v-if="mode==='rename'">Name prefix<input class="studio-id" v-model="options.prefix"></label>
      <label v-else-if="mode==='speed'">Speed (m/s)<input type="number" min=".01" step=".1" v-model.number="options.speed"></label>
      <template v-else>
        <h3>{{ mode==='copy' ? 'Copy zones' : mode==='move' ? 'Move zones' : 'Mirror zones' }}</h3>
        <label v-if="mode==='mirror'">Mirror axis<select v-model="options.axis"><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option></select></label>
        <div class="studio-pair">
          <label>ΔX (m)<input v-model.number="options.dx" type="number" step=".1"></label>
          <label>ΔY (m)<input v-model.number="options.dy" type="number" step=".1"></label>
        </div>
      </template>
      <p v-if="draft?.error" role="alert">{{ draft.error }}</p>
      <p v-else-if="mode==='rename'">{{ draft.changed[0].name }} … {{ draft.changed.at(-1).name }}</p>
      <div class="preview-actions">
        <button @click="apply" :disabled="!draft?.zones">Apply</button>
        <button @click="mode=''">Cancel</button>
      </div>
    </template>
  </div>
</template>
