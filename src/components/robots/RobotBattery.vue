<script setup>
import { computed } from 'vue'
import { cachedChargingLimits } from '../../composables/useFactsheet'
import { batteryBand, percent } from '../../lib/factsheet'
import { chargingNow } from '../../lib/fleet'

const props = defineProps({ robot: { type: Object, required: true }, stale: Boolean })
const level = computed(() => props.robot.lastStateAt ? props.robot.battery : null)
const charging = computed(() => chargingNow(props.robot, props.stale))
const band = computed(() => props.stale ? 'stale' : batteryBand(level.value, cachedChargingLimits(props.robot)))
const label = computed(() => {
  const charge = level.value == null ? 'Battery not reported' : 'Battery ' + percent(level.value)
  if (!props.robot.lastStateAt) return charge
  if (props.stale) return 'Last reported · ' + charge
  const state = props.robot.charging == null ? 'Charging not reported' : charging.value ? 'Charging now' : 'Not charging'
  const warning = { critical: ' · Below critical level', low: ' · Below minimum desired level' }
  return charge + ' · ' + state + (warning[band.value] || '')
})
</script>

<template>
  <span class="battery" :class="band" role="group" :title="label" :aria-label="label">
    <svg v-if="level != null" class="gauge" width="23" height="13" viewBox="0 0 23 13" aria-hidden="true">
      <rect x=".5" y=".5" width="19" height="12" rx="2" fill="none" stroke="currentColor" />
      <path d="M21 4h2v5h-2Z" fill="currentColor" />
      <rect x="2.5" y="2.5" :width="15 * level / 100" height="8" fill="var(--charge-color)" />
    </svg>
    {{ percent(level) }}
    <svg v-if="charging" class="charging" width="10" height="14" viewBox="0 0 10 14" aria-hidden="true">
      <path d="M6 0 0 8h4l-1 6 7-9H6Z" fill="currentColor" />
    </svg>
    <svg v-else-if="stale && level != null" width="13" height="13" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" />
      <path d="M7 3v4l3 2" fill="none" stroke="currentColor" />
    </svg>
  </span>
</template>

<style scoped>
.battery {
  --charge-color: var(--ui-primary);
  display: inline-flex;
  justify-content: flex-end;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.battery svg { flex: none; }
.gauge { color: var(--ui-muted); }
.charging { color: light-dark(#137458, #70d7b1); }
.critical { --charge-color: light-dark(#b23838, #ff9898); }
.low { --charge-color: light-dark(#9a5c04, #f3bf66); }
.critical, .low, .stale { color: var(--charge-color); }
.stale { --charge-color: var(--ui-muted); }
</style>
