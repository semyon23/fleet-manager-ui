<script setup>
import ZoneFilters from '../ZoneFilters.vue'
import { NCheckbox, NPopover } from 'naive-ui'

import { layerGroups as sections } from '../../lib/mapLayers'

const layers = defineModel({ type: Object, required: true })
</script>

<template>
  <NPopover trigger="click" placement="bottom-end">
    <template #trigger>
      <button class="layers" type="button" aria-label="Layers">
        <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <path d="M2 6 10 2 18 6 10 10ZM2 10l8 4 8-4M2 14l8 4 8-4" />
        </svg>
        Layers
      </button>
    </template>
    <div class="groups">
      <fieldset v-for="[title, options] in sections" :key="title">
        <legend>{{ title }}</legend>
        <select v-if="title === 'FMS routes'" v-model="layers.routeMode" aria-label="Route display">
          <option value="highlight">Highlight selected</option>
          <option value="all">All routes</option>
          <option value="selected">Selected route</option>
        </select>
        <NCheckbox v-for="[key, label] in options" :key="key" :checked="layers[key]"
                   @update:checked="value => layers = { ...layers, [key]: value }">
          <i v-if="['routes','planned','robotPath','intermediate'].includes(key)" :class="key" aria-hidden="true"></i>
          {{ label }}
        </NCheckbox>
      </fieldset>
      <fieldset><legend>Zones</legend><ZoneFilters v-model="layers"/></fieldset>
    </div>
  </NPopover>
</template>

<style scoped>
.layers { display: flex; align-items: center; gap: 6px; cursor: pointer; }
select { color: var(--ui-text); background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: 4px; padding: 5px 8px; }
.groups { max-height: min(74dvh, 550px); max-width: 77vw; overflow: auto; padding: 2px 6px; }
fieldset { display: grid; gap: 7px; padding: 4px 0; }
fieldset + fieldset { margin-top: 10px; }
legend { color: var(--ui-muted); font-size: 12px; padding-bottom: 4px; }
i { display: inline-block; vertical-align: middle; width: 23px; margin-right: 4px; border-top: 2px solid var(--ui-link); }
.planned { border-top-style: dashed; }
.robotPath { border-top-style: dotted; }
.intermediate { border: 0; height: 2px; background: repeating-linear-gradient(to right, var(--ui-link) 0 7px, transparent 7px 10px, var(--ui-link) 10px 12px, transparent 12px 15px); }
</style>
