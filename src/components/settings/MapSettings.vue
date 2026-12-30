<script setup>
import ZoneFilters from '../ZoneFilters.vue'
import { NButton, NCheckbox } from 'naive-ui'
import { defaultLayers, layerGroups } from '../../lib/mapLayers'
import { useMapLayers } from '../../composables/useMapLayers'
const layers = useMapLayers()
</script>

<template>
  <section v-for="[title, options] in layerGroups" :key="title" class="setting-block">
    <h3>{{ title }}</h3>
    <div class="options">
      <NCheckbox v-for="[key, label] in options" :key="key" v-model:checked="layers[key]">{{ label }}</NCheckbox>
    </div>
  </section>
  <section class="setting-block"><h3>Zones</h3><ZoneFilters v-model="layers" class="options"/></section>
  <div class="setting-line">
    <p>Live Map and its Layers menu share these settings.</p>
    <NButton size="small" @click="layers = { ...defaultLayers }">Restore defaults</NButton>
  </div>
</template>

<style scoped>
.options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 235px), 1fr)); gap: 12px; margin-top: 14px; }
</style>
