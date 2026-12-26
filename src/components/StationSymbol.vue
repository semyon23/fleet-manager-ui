<script setup>
defineProps({ meta:Object, selected:Boolean })
</script>
<template>
  <g :data-station-type="meta.type">
    <rect x="-9" y="-9" width="18" height="18" rx="4" fill="var(--ui-surface)"
          :stroke="selected ? 'var(--ui-primary)' : meta.color" :stroke-width="selected ? 3 : 1.6"/>
    <path :d="meta.path" stroke="var(--ui-text)" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" fill="none"/>
  </g>
</template>
