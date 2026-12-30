<script setup>
import { computed, ref } from 'vue'
import { limits, TRANSPARENT } from '../../lib/slam/image'
import { downloadMap } from '../../storage/mapDownload'
import SlamFrame from './SlamFrame.vue'

const props=defineProps({ editor:Object,map:Object,tool:String })
const visible=defineModel('visible',{type:Boolean})
defineEmits(['choose','reset'])
const s=props.editor
const tab=ref(s.active ? 'Paint' : 'Map')
const tools=[
  ['brush','Brush','M4 13 14 3l3 3L7 16 3 17zM11 6l3 3'],
  ['eraser','Eraser','M3 12 12 3l5 5-9 9H6zM7 8l5 5M8 17h9'],
  ['line','Line','M4 16 16 4M2 14h4v4H2zM14 2h4v4h-4z'],
  ['rectangle','Rectangle','M2 4h16v12H2z'],
  ['polygon','Polygon','M2 8 8 2l10 4-2 10-10 2z'],
  ['fill','Fill','M4 2l9 9M3 10l7-7 7 7-7 7zM3 10h14M17 14v3'],
  ['pick','Picker','M3 17l2-5 9-9 3 3-9 9zM10 5l5 5'],
  ['select','Select area','M2 7V3h4M14 3h4v4M18 13v4h-4M6 17H2v-4M9 3h2M9 17h2M2 9v2M18 9v2'],
  ['pan','Pan','M10 2v16M2 10h16M7 5l3-3 3 3M7 15l3 3 3-3M5 7l-3 3 3 3M15 7l3 3-3 3'],
]
const cells=[['occupied','Occupied','#282e34'],['free','Free','#fcfcfc'],['unknown','Unknown','#969da7']]
const meta=computed(()=>props.map.meta)
const metres=n=>(n*meta.value.resolution).toFixed(2)
function switchTab(name) {
  tab.value=name
  s.choose('pan')
}
function ink(key) {
  s.kind=key
  if (['eraser','pick','pan','select'].includes(s.mode)) s.choose('brush')
}
</script>

<template>
  <div class="studio-form slam">
    <h3>SLAM Map</h3>
    <div class="summary">{{ map.width }} × {{ map.height }} px · {{ meta.resolution }} m/px
      <div>{{ metres(map.width) }} × {{ metres(map.height) }} m</div>
    </div>
    <div v-if="s.active" class="tabs">
      <button v-for="name in ['Paint','Clean','Frame','Map']" :key="name" :aria-pressed="tab===name" @click="switchTab(name)">{{ name }}</button>
    </div>
    <p v-if="s.error" role="alert">{{ s.error }}</p>
    <p v-else-if="s.active && !s.ready">Reading map…</p>
    <button v-if="s.active && !visible" @click="visible=true">Show SLAM background</button>
    <div v-if="s.selection" class="selection">
      {{ s.selection.width }} × {{ s.selection.height }} px selected
      <button title="Clear selection" @click="s.cancel(); s.selection=null">×</button>
    </div>
    <template v-if="tab==='Map' || !s.active">
      <dl>
        <dt>Origin X / Y (m)</dt><dd>{{ meta.origin.slice(0,2).map(n=>+n.toFixed(5)).join(' / ') }}</dd>
        <dt>Origin angle (rad)</dt><dd>{{ meta.origin[2] ?? 0 }}</dd>
        <dt>Occupied threshold</dt><dd>{{ limits(meta).occupied }}</dd>
        <dt>Free threshold</dt><dd>{{ limits(meta).free }}</dd>
        <dt>Negate</dt><dd>{{ meta.negate ?? 0 }}</dd>
        <dt>Mode</dt><dd>{{ meta.mode || 'trinary' }}</dd>
      </dl>
      <label class="studio-check"><input type="checkbox" v-model="visible">Show SLAM background</label>
      <button v-if="!s.active" @click="$emit('choose','background')">Back to SLAM Map</button>
      <button :aria-pressed="tool==='calibrate'" @click="$emit('choose','calibrate')">Calibrate distance</button>
      <button :aria-pressed="tool==='set-origin'" @click="$emit('choose','set-origin')">Set origin</button>
      <button @click="$emit('reset')">Reset to lower left</button>
      <p>Changing resolution or origin changes world coordinates.</p>
      <p v-if="s.transparent">Use PNG and YAML to preserve transparent cells.</p>
      <div v-if="s.ready" class="studio-pair">
        <button v-if="!s.transparent" @click="s.download('pgm')">Export PGM</button>
        <button @click="s.download('yaml')">Export YAML</button>
        <button v-if="s.transparent" @click="s.download('png')">Export PNG</button>
        <button @click="downloadMap(map)">COMPASS JSON</button>
      </div>
    </template>
    <template v-else-if="s.ready && tab==='Paint'">
      <div class="studio-pair tools">
        <button v-for="[key,name,d] in tools" :key="key" :aria-pressed="s.mode===key" @click="s.choose(key)">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path :d="d"/></svg>
          {{ name }}
        </button>
      </div>
      <div class="cells">
        <button v-for="[key,label,color] in cells" :key="key" :aria-pressed="(s.mode==='eraser'?'free':s.kind)===key" @click="ink(key)">
          <i :style="{background:color}"/>{{ label }}
        </button>
      </div>
      <p v-if="s.kind==='sample' && s.mode!=='eraser'">Sample · {{ s.sample===TRANSPARENT ? 'Transparent' : s.sample }}</p>
      <template v-if="['brush','eraser','line'].includes(s.mode)">
        <div class="studio-pair">
          <label>Size (px)<input type="number" min="1" max="100" v-model.number="s.size"></label>
          <label>Shape<select v-model="s.square"><option :value="false">Round</option><option :value="true">Square</option></select></label>
        </div>
        <label>{{ metres(s.size) }} m<input aria-label="Brush size" type="range" min="1" max="100" v-model.number="s.size"></label>
      </template>
      <button v-if="s.mode==='polygon'" :disabled="s.points.length<3" @click="s.finish">Finish polygon ↵</button>
      <p v-if="s.mode==='eraser'">Marks cells as free. Choose Unknown for unmapped space.</p>
      <p v-else-if="s.mode==='pan'">Select a tool to edit the image. Roads and stations stay locked.</p>
      <p v-if="meta.mode==='raw' || meta.negate">Image values follow {{ meta.mode || 'trinary' }} mode · negate {{ meta.negate ?? 0 }}.</p>
    </template>
    <template v-else-if="s.ready && tab==='Clean'">
      <h3>Remove isolated obstacles</h3>
      <button :aria-pressed="s.mode==='select'" @click="s.choose('select')">Select area</button>
      <label>Maximum group size (pixels)<input type="number" min="1" max="10000" v-model.number="s.limit"></label>
      <p>Check {{ s.selection ? 'the selected area' : 'the entire map' }}. Objects crossing the selection stay intact.</p>
      <template v-if="s.preview">
        <p>{{ s.preview.groups }} groups · {{ s.preview.count }} pixels highlighted. Mark these cells as free?</p>
        <div class="preview-actions"><button @click="s.confirm">Apply cleanup</button><button @click="s.cancel">Cancel</button></div>
      </template>
      <button v-else @click="s.showPreview('clean')">Preview cleanup</button>
    </template>
    <SlamFrame v-else-if="s.ready" :editor="s" :map="map"/>
  </div>
</template>

<style scoped>
.slam {gap:10px}
.summary,dl,.selection {font-size:12px;font-variant-numeric:tabular-nums;color:var(--ui-muted);line-height:1.65}
dl {display:grid;grid-template-columns:1fr auto;gap:6px}
dd {text-align:right;color:var(--ui-text)}
.selection {display:flex;align-items:center;justify-content:space-between;color:var(--ui-link)}
.tabs,.cells {display:grid;gap:4px;grid-template-columns:repeat(4,1fr)}
.cells {grid-template-columns:repeat(3,1fr)}
.slam button {font-size:12px;padding:5px}
.tools button {justify-content:flex-start;padding:7px;gap:8px}
.cells button {flex-direction:column;gap:4px}
i {width:20px;height:12px;border:1px solid #8794a2;border-radius:2px}
</style>
