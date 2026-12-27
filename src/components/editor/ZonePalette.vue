<script setup>
import { zoneTypeMeta } from '../../lib/vda5050'
import { zoneIcons } from '../../lib/zoneLayers'
const type=defineModel({type:String,required:true})
const sections=[
  ['Access & speed',['BLOCKED','SPEED_LIMIT','RELEASE','ACTION']],
  ['Travel direction',['DIRECTED','BIDIRECTED','LINE_GUIDED','COORDINATED_REPLANNING']],
  ['Route preference',['PRIORITY','PENALTY']],
]
</script>
<template>
  <div class="zone-palette">
    <section v-for="[label,items] in sections" :key="label">
      <h4>{{ label }}</h4>
      <div class="studio-pair">
        <button v-for="key in items" :key="key" :aria-pressed="type===key" :title="zoneTypeMeta(key).hint" @click="type=key">
          <svg width="17" height="17" viewBox="0 0 20 20" fill="none" :stroke="zoneTypeMeta(key).color" stroke-width="1.8"
            stroke-linecap="round" stroke-linejoin="round"><path :d="zoneIcons[key]"/></svg>
          {{ zoneTypeMeta(key).label }}
        </button>
      </div>
    </section>
    <p>{{ zoneTypeMeta(type).hint }}</p>
  </div>
</template>
<style scoped>
.zone-palette {display:grid;gap:9px}
h4,p {font-size:12px;color:var(--ui-muted);margin-bottom:4px}
.zone-palette button {text-align:left;justify-content:flex-start;font-size:12px;line-height:1.3;padding:6px;overflow-wrap:anywhere}
svg {flex:none}
</style>
