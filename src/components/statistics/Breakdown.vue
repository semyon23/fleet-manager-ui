<script setup>
import { computed } from 'vue'
const props = defineProps({ title: String, rows: Array, extra: String })
const peak = computed(() => Math.max(1, ...props.rows.map(r => r.count)))
</script>

<template>
  <section class="stats-card">
    <h2>{{ title }}<span>{{ extra }}</span></h2>
    <div class="breakdown">
      <div v-for="r in rows" :key="r.label" class="item">
        <span :title="r.label">{{ r.label }}</span>
        <div class="track"><div :style="{ width: (100 * r.count / peak) + '%', backgroundColor: r.color }" /></div>
        <span>{{ r.count }}</span>
      </div>
      <p v-if="!rows.length" class="stats-empty">No records</p>
    </div>
  </section>
</template>

<style scoped>
.breakdown { max-height: 154px; overflow: auto; scrollbar-width: thin; }
.item { display: grid; align-items: center; grid-template-columns: minmax(0, 46%) 1fr 38px; gap: 8px; min-height: 25px; font-size: 12px; }
.item span:first-child { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.item span:last-child { text-align: right; }
.track { background: var(--ui-canvas); height: 7px; border-radius: 2px; }
.track div { height: 100%; background: var(--ui-primary); opacity: .8; border-radius: 2px; }
</style>
