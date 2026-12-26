<script setup>
defineProps({ following: Boolean, canFollow: Boolean, grid: Object })
defineEmits(['zoom', 'fit', 'center', 'follow'])
</script>

<template>
  <div v-if="grid" class="scale">
    <div><i :style="{ width: grid.screen + 'px' }"></i> {{ grid.metres }} m</div>
    Large cell · {{ grid.metres }} × {{ grid.metres }} m
  </div>
  <div class="tools" role="group" aria-label="Map controls">
    <button title="Zoom out" aria-label="Zoom out" @click="$emit('zoom', -1)">−</button>
    <button title="Zoom in" aria-label="Zoom in" @click="$emit('zoom', 1)">+</button>
    <button title="Center map" aria-label="Center map" @click="$emit('center')">
      <svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6"/><path d="M10 1v5m0 8v5M1 10h5m8 0h5"/></svg>
    </button>
    <button title="Fit to map" aria-label="Fit to map" @click="$emit('fit')">
      <svg viewBox="0 0 20 20"><path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5"/></svg>
    </button>
    <button :disabled="!canFollow" :aria-pressed="following" :title="following ? 'Stop following' : 'Follow selected robot'"
            aria-label="Follow selected robot" @click="$emit('follow')">
      <svg viewBox="0 0 20 20"><path d="m3 9 14-6-6 14-2-6Z" :fill="following ? 'currentColor' : 'none'" /></svg>
    </button>
  </div>
</template>

<style scoped>
.tools, .scale {
  position: absolute;
  bottom: 12px;
  background: color-mix(in srgb, var(--ui-surface) 94%, transparent);
  border: 1px solid var(--ui-border);
  border-radius: 5px;
}
.tools { display: flex; right: 12px; }
button { display: grid; place-items: center; width: 35px; height: 34px; font-size: 19px; cursor: pointer; }
button + button { border-left: 1px solid var(--ui-border); }
button:hover:enabled, button[aria-pressed=true] { background: var(--ui-hover); color: var(--ui-link); }
button:disabled { opacity: .4; cursor: default; }
svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linejoin: round; }
.scale { left: 12px; padding: 5px 9px; font-size: 11px; color: var(--ui-muted); pointer-events: none; }
.scale div { display: flex; align-items: center; gap: 7px; color: var(--ui-text); }
.scale i { height: 6px; border: 1px solid currentColor; border-top: 0; }
@container (max-width: 455px) {
  .tools { flex-direction: column-reverse; right: 6px; bottom: 6px; }
  button + button { border-left: 0; border-bottom: 1px solid var(--ui-border); }
  .scale { left: 6px; bottom: 6px; }
}
</style>
