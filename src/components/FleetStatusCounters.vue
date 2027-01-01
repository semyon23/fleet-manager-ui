<script setup>
import { computed } from 'vue'
import { AVAILABILITY, availabilityOf } from '../lib/availability'

const props = defineProps({
  controls: { type: String, default: 'live-map-robot-list' },
  byState: { type: Object, required: true },
  waitingCount: Number,
  alarmCount: { type: Number, default: null },
  fleetReady: { type: Boolean, default: false },
  selected: { type: String, default: 'ALL' },
  readOnly: Boolean,
})

const emit = defineEmits(['select'])

const primaryKeys = ['ALL', 'BUSY', 'IDLE', 'CHARGING', 'OFFLINE', 'WITH_ALARMS']
const extraKeys = ['ERROR', 'PAUSED', 'NOT_READY', 'DELETING', 'UNKNOWN']
const statuses = {
  ...AVAILABILITY,
  ALL: { label: 'All robots' },
  MOVING: { label: 'Moving', color: '#299890', hint: 'Motion reported in a current State. May include busy robots.' },
  BUSY: { ...AVAILABILITY.BUSY, hint: 'Busy in FMS, including stationary robots.' },
  CHARGING: { ...AVAILABILITY.CHARGING, hint: 'Charging status assigned by FMS. The battery icon shows actual charging.' },
  WAITING: { label: 'Waiting', color: '#ce9029' },
  WITH_ALARMS: {
    label: 'With alarms', color: AVAILABILITY.ERROR.color,
    hint: props.controls === 'live-map-robot-list'
      ? 'Robots with active alarms, highest severity first. Filled signs indicate unacknowledged alarms.'
      : 'Robots with active alarms, including acknowledged alarms.',
  },
  UNKNOWN: availabilityOf(null),
}

function countFor(key) {
  if (!props.fleetReady) return null
  if (key === 'ALL') return props.byState.total
  if (key === 'WAITING') return props.waitingCount
  if (key === 'WITH_ALARMS') return props.alarmCount
  return props.byState[key] || 0
}

const counters = computed(() => {
  const extras = extraKeys.filter((key) => props.byState[key] > 0 || props.selected === key)
  const keys = [...primaryKeys, ...extras]
  if (props.waitingCount !== undefined) keys.splice(2, 0, 'WAITING')
  if ('MOVING' in props.byState) keys.splice(2, 0, 'MOVING')
  return keys.map((key) => ({ key, ...statuses[key], count: countFor(key) }))
})
</script>

<template>
  <div class="fleet-counters" role="group" :aria-label="readOnly ? 'Fleet status' : 'Fleet status filters'">
    <component
      :is="readOnly ? 'span' : 'button'"
      v-for="counter in counters"
      :key="counter.key"
      class="fleet-counter"
      :type="readOnly ? null : 'button'"
      :aria-label="`${counter.label} (${counter.count ?? 'count unavailable'})`"
      :title="counter.hint"
      :aria-pressed="readOnly ? null : selected === counter.key"
      :aria-controls="readOnly ? null : controls"
      :disabled="!readOnly && counter.count == null"
      @click="!readOnly && emit('select', counter.key)"
    >
      <span
        v-if="counter.color"
        class="state-dot"
        :style="{ backgroundColor: counter.color }"
        aria-hidden="true"
      ></span>
      {{ counter.label }}
      <span class="count">{{ counter.count ?? '—' }}</span>
    </component>
  </div>
</template>

<style scoped>
.fleet-counters {
  display: flex;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: thin;
  align-items: center;
  gap: 2px;
}
.fleet-counter {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 6px;
  min-height: 30px;
  padding: 3px 9px;
  border-radius: 4px;
  color: var(--ui-muted);
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}
.fleet-counter:enabled:hover, .fleet-counter[aria-pressed='true'] {
  background: var(--ui-hover);
  color: var(--ui-text);
}
.fleet-counter[aria-pressed='true'] { box-shadow: inset 0 -2px var(--ui-primary); }
.fleet-counter:focus-visible { outline: 1px solid var(--ui-link); outline-offset: -1px; }
.fleet-counter:disabled { opacity: .7; cursor: default; }
span.fleet-counter { cursor: default; padding-inline: 6px; }
.state-dot { width: 7px; height: 7px; border-radius: 50%; }
.count { font-size: 14px; font-variant-numeric: tabular-nums; color: var(--ui-text); }
</style>
