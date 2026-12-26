<script setup>
import { computed } from 'vue'
import { formatEventTime } from '../../lib/journal'

const props = defineProps({ title: String, series: Object })
const peak = computed(() => Math.max(1, ...props.series.buckets.map(b => b.count)))
</script>

<template>
  <section class="stats-card">
    <h2>{{ title }} by {{ series.unit }}</h2>
    <div class="chart" :aria-label="title + ' by ' + series.unit" role="group">
      <div v-for="b in series.buckets" :key="b.from" class="column"
           :title="formatEventTime(b.from) + ' – ' + formatEventTime(b.to) + ' · ' + b.count">
        <div class="plot">
          <div class="bar" :style="{ height: (b.count / peak * 100) + '%' }"><span>{{ b.count }}</span></div>
        </div>
        <span>{{ b.label }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.chart { display: flex; padding: 23px 0 4px; overflow-x: auto; scrollbar-width: thin; }
.column { flex: 1 0 42px; text-align: center; color: var(--ui-muted); font-size: 11px; }
.plot { height: 100px; display: flex; align-items: flex-end; justify-content: center; margin-bottom: 6px;
  background: repeating-linear-gradient(to top, var(--ui-border) 0 1px, transparent 1px 25px); }
.bar { width: min(60%, 60px); position: relative; border-radius: 2px 2px 0 0; background: color-mix(in srgb, var(--ui-primary) 76%, var(--ui-raised)); }
.bar span { position: absolute; bottom: 100%; left: 50%; transform: translateX(-50%); color: var(--ui-text); font-size: 12px; }
.column:hover .bar { background: var(--ui-primary); }
</style>
