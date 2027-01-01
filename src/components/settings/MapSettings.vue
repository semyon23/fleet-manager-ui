<script setup>
import ZoneFilters from '../ZoneFilters.vue'
import MapDisplayProfile from '../MapDisplayProfile.vue'
import MapRouteOptions from '../MapRouteOptions.vue'
import { NButton, NCheckbox } from 'naive-ui'
import { layerGroups } from '../../lib/mapLayers'
import { useMapLayers } from '../../composables/useMapLayers'
const { profile, layers } = useMapLayers()
</script>

<template>
  <section class="setting-line profile-line">
    <MapDisplayProfile v-model="profile" />
    <p>Editing a layer saves the current selection as Custom.</p>
  </section>
  <section v-for="[title, options] in layerGroups" :key="title" class="setting-block">
    <h3>{{ title }}</h3>
    <div class="options">
      <NCheckbox v-for="[key, label] in options" :key="key" :checked="layers[key]"
                 @update:checked="value => layers = { ...layers, [key]: value }">{{ label }}</NCheckbox>
      <MapRouteOptions v-if="title === 'FMS routes'" v-model="layers" />
    </div>
  </section>
  <section class="setting-block"><h3>Zones</h3><ZoneFilters v-model="layers" class="options"/></section>
  <div class="setting-line">
    <p>Live Map and its Layers menu share these settings.</p>
    <NButton size="small" @click="profile = 'Operator'">Restore defaults</NButton>
  </div>
</template>

<style scoped>
.profile-line { margin-bottom: 14px; }
.options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 235px), 1fr)); gap: 12px; margin-top: 14px; align-items: start; }
</style>
