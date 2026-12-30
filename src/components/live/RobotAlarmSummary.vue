<script setup>
import { computed } from 'vue'
import { severityOf } from '../../lib/alarms'
import { alarmSummaryText } from '../../lib/liveAlarms'

const props = defineProps({ summary: { type: Object, required: true } })
const alarm = computed(() => props.summary.primary)
const severity = computed(() => severityOf(alarm.value))
const description = computed(() => alarmSummaryText(props.summary))
</script>

<template>
  <span class="robot-alarm-summary" role="group" :title="description" :aria-label="description">
    <i :class="{ filled: summary.unacknowledged }" :style="{ color: severity.color }"></i>
    <span>{{ severity.label }}</span>
    <span class="reason">{{ alarm.title || alarm.code }}</span>
    <span v-if="summary.items.length > 1" class="count">×{{ summary.items.length }}</span>
  </span>
</template>

<style scoped>
.robot-alarm-summary {
  grid-column: 1 / -1;
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 12px;
  min-width: 0;
}
i { width: 8px; height: 8px; border: 1.5px solid; border-radius: 2px; flex: none; }
.filled { background: currentColor; }
.reason { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ui-muted); }
.count { margin-left: auto; font-variant-numeric: tabular-nums; }
</style>
