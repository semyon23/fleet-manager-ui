<script setup>
const layers = defineModel({ type: Object, required: true })
</script>

<template>
  <select :value="layers.routeMode" aria-label="Route display"
          @change="layers = { ...layers, routeMode: $event.target.value }">
    <option value="highlight">Highlight selected</option>
    <option value="all">All routes</option>
    <option value="selected">Selected route</option>
  </select>
  <div v-if="layers.sharedRoutes && (!layers.roads || !(layers.routes || layers.planned))" class="legend">
    Enable Roads and at least one FMS route layer to see shared sections.
  </div>
  <div v-else-if="layers.sharedRoutes" class="legend">
    <span>Same direction</span><span>Opposite directions</span>
    <small>Ring · shared node</small>
    <small>Solid · shared released section<br>Dashed · overlap depends on a plan</small>
    <small>Route overlap only. No reservation data.</small>
  </div>
</template>

<style scoped>
select { padding: 5px 8px; border: 1px solid var(--ui-border); border-radius: 4px; background: var(--ui-surface); color: var(--ui-text); }
.legend { display: grid; gap: 3px; color: var(--ui-muted); font-size: 12px; }
span::before { content: ''; display: inline-block; vertical-align: middle; margin-right: 7px; width: 20px; border-top: 5px solid #53b5ec; }
span + span::before { border-color: #e8a12a; }
small { font: inherit; }
</style>
