<script setup>
const props = defineProps({ tool: String, browser: Boolean, collapsed: Boolean })
defineEmits(['choose', 'browse', 'collapse'])
const tools = [
  ['select', 'Select', 'V', 'M5 3l14 10-7 1-3 7z'],
  ['road', 'Road', 'W', 'M4 20v-6a6 6 0 016-6h10M4 16h0M16 4l4 4-4 4M2 20h4'],
  ['junction', 'Intersection', 'J', 'M9 2v7H2m20 0h-7V2M2 15h7v7m6 0v-7h7'],
  ['route', 'Route Check', 'P', 'M8 6a3 3 0 11-6 0 3 3 0 016 0M16 18a3 3 0 106 0 3 3 0 00-6 0M8 6h9a3 3 0 010 6H7a3 3 0 000 6h9'],
  ['node', 'Point', 'N', 'M5 12h14M12 5v14M19 12a7 7 0 11-14 0 7 7 0 0114 0'],
  ['station', 'Station', 'S', 'M4 4h16v16H4zM13 7l-4 6h6l-4 5'],
  ['zone', 'Zone', 'Z', 'M4 6l12-3 5 10-8 7-10-3zM7 14l6-6m-2 8l5-5'],
  ['array', 'Array', 'I', 'M4 4h5v5H4zM15 4h5v5h-5zM4 15h5v5H4zM15 15h5v5h-5z'],
  ['measure', 'Measure', 'D', 'M3 16L16 3l5 5L8 21zM7 12l2 2m2-6l2 2m2-6l2 2'],
  ['background', 'Background', 'K', 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M16 8h1'],
]
const groups = { smooth: 'road', arc: 'road', edge: 'road', 'batch-lines': 'road', 'batch-points': 'node', 'zone-rect': 'zone', 'zone-circle':'zone', 'zone-rotated':'zone', calibrate: 'background', 'set-origin': 'background' }
</script>

<template>
  <nav class="studio-rail" :class="{ compact: collapsed }" aria-label="Drawing tools">
    <button v-for="[key, label, hotkey, path] in tools" :key="key" class="tool-btn" :aria-label="label"
      :aria-pressed="(groups[props.tool] || props.tool) === key" :title="label + ' (' + hotkey + ')'" @click="$emit('choose', key)">
      <svg viewBox="0 0 24 24"><path :d="path" /></svg><span>{{ label }}</span>
    </button>
    <button title="Search map elements" aria-label="Elements" :aria-pressed="browser" @click="$emit('browse')">
      <svg viewBox="0 0 24 24"><path d="M17 10a7 7 0 11-14 0 7 7 0 0114 0m-2 5 6 6"/></svg><span>Elements</span>
    </button>
    <button class="rail-fold" :title="collapsed ? 'Expand tools' : 'Collapse tools'" @click="$emit('collapse')">
      <svg viewBox="0 0 24 24" :style="{ transform: collapsed ? 'rotate(180deg)' : '' }"><path d="M17 5l-7 7 7 7M12 5l-7 7 7 7"/></svg>
    </button>
  </nav>
</template>
