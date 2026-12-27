<script setup>
import { NCheckbox } from 'naive-ui'
import { zoneOptions } from '../lib/zoneLayers'
const layers = defineModel({ type:Object, required:true })
</script>
<template>
  <div class="zone-filters">
    <NCheckbox v-for="[key,label] in zoneOptions" :key="key" :checked="layers[key]"
      @update:checked="value=>layers={...layers,[key]:value}">{{ label }}</NCheckbox>
    <label>Fill opacity · {{ layers.zoneOpacity }}%
      <input type="range" min="0" max="60" :value="layers.zoneOpacity" aria-label="Zone opacity"
        @input="layers={...layers,zoneOpacity:+$event.target.value}">
    </label>
  </div>
</template>
<style scoped>
.zone-filters {display:grid;gap:7px}
label {display:grid;gap:5px;font-size:12px;color:var(--ui-muted)}
input {width:100%;accent-color:var(--ui-link)}
</style>
