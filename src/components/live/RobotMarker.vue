<script setup>
import { computed } from 'vue'
import { alarmSummaryText } from '../../lib/liveAlarms'
import { robotLook } from '../../lib/robotLook'
import { percent } from '../../lib/factsheet'
import { routeColorFor } from '../../lib/robotRoutes'
import { worldAngleToSvgDeg } from '../../lib/geometry'
import MapRobotShape from '../MapRobotShape.vue'

defineEmits(['select'])
const props = defineProps({
  robot: { type: Object, required: true },
  x: Number, y: Number, unit: Number, length: Number,
  selected: Boolean, stale: Boolean, stateStale: Boolean, flag: String, readOnly: Boolean,
  alarm: Object, alarmsStale: Boolean,
  names: Boolean, nameAt: String, missionAt: String,
})
const look = computed(() => robotLook(props.robot))
const alarmIcons = {
  CRITICAL: { shape: 'M-3-8H3L8-3V3L3 8H-3L-8 3V-3Z', symbol: 'M-2-4V1M-2 2.5V4M2-4V1M2 2.5V4' },
  ERROR: { shape: 'M0-8A8 8 0 1 1 0 8A8 8 0 1 1 0-8Z', symbol: 'M0-4V1M0 2.5V4' },
  WARNING: { shape: 'M0-9 9 7H-9Z', symbol: 'M0-3V1M0 2.5V4' },
  INFO: { shape: 'M-7-7H7V7H-7Z', symbol: 'M0-4V-2.5M0-1V4' },
}
const alarmIcon = computed(() => alarmIcons[props.alarm?.primary.severity])
const alarmDescription = computed(() => {
  if (!props.alarm) return
  return (props.alarmsStale ? 'Last known alarms · ' : '') + alarmSummaryText(props.alarm)
})
const alarmCount = computed(() => {
  const count = props.alarm?.items.length ?? 0
  if (count < 2) return ''
  return count > 99 ? '99+' : String(count)
})
const countWidth = computed(() => 8 + alarmCount.value.length * 7)
const loadCount = computed(() => props.robot.loads.length > 99 ? '99+' : String(props.robot.loads.length))
const loadDescription = computed(() => props.robot.loads.length
  ? (props.stateStale ? 'Last reported loads · ' : 'Loads · ') + props.robot.loads.length : '')
const description = computed(() => [alarmDescription.value, loadDescription.value].filter(Boolean).join(' · ') || undefined)
const title = computed(() => {
  const { id, model, battery, mission } = props.robot
  const charge = battery == null ? '' : (props.stateStale ? 'Last battery ' : '') + percent(battery)
  return [id, model, look.value.label, charge, loadDescription.value, mission, props.flag === 'Stale' && 'Stale position',
    alarmDescription.value].filter(Boolean).join(' · ')
})
const labelWidth = computed(() => 18 + props.robot.id.length * 7.3)
const mission = computed(() => {
  const name = props.robot.mission
  return name?.length > 15 ? name.slice(0, 6) + '…' + name.slice(-7) : name
})
const missionWidth = computed(() => 14 + (mission.value?.length || 0) * 6.7)
</script>

<template>
  <g class="robot-marker" :class="{stale}" :role="readOnly ? 'img' : 'button'" :tabindex="readOnly ? null : 0"
     :style="{ transform: `translate(${x}px, ${y}px)`, '--route-color': routeColorFor(robot.id) }"
     :aria-label="`${robot.id} · ${look.label}`" :aria-pressed="readOnly ? null : selected" :aria-description="description"
     :data-state-stale="stateStale"
     @click.stop="$emit('select', robot.id)" @keydown.enter.prevent="$emit('select', robot.id)"
     @keydown.space.prevent="$emit('select', robot.id)">
    <title>{{ title }}</title>
    <circle :r="Math.max(length * .75, 22 * unit)" fill="transparent" />
    <MapRobotShape :length="length" :color="look.color" :rotate="worldAngleToSvgDeg(robot.theta)"
                   :selected="selected" :detailed="length / unit >= 44" :loaded="robot.loads.length > 0"
                   :driving="robot.driving && !stale" />
    <g v-if="robot.loads.length > 1" class="load-count" :data-count="robot.loads.length"
       :transform="`translate(${length * .39} ${length * .29}) scale(${unit})`">
      <rect :x="-4 - loadCount.length * 3.5" y="-7" :width="8 + loadCount.length * 7" height="14" rx="4"
            fill="#f3cd85" stroke="#674b23" />
      <text y="4">{{ loadCount }}</text>
    </g>
    <g v-if="flag === 'Waiting'" class="wait-indicator" :transform="`translate(${length * .45} ${-length * .4}) scale(${unit})`">
      <circle r="7" fill="#eab14c" stroke="var(--ui-surface)" />
      <path d="M0-4V0L3 2" stroke="#382706" stroke-width="1.6" fill="none" stroke-linecap="round" />
    </g>
    <g v-if="flag === 'Stale'" class="stale-position" :transform="`translate(${length * .45} ${-length * .4}) scale(${unit})`">
      <title>Stale position</title>
      <path d="M0-8 8 6H-8Z" fill="#eab14c" stroke="var(--ui-surface)" stroke-linejoin="round" />
      <path d="M0-3V1M0 2.5V4" stroke="#382706" stroke-width="1.6" />
    </g>
    <g v-if="missionAt" class="robot-mission"
       :transform="`scale(${unit}) ${missionAt} translate(0 10)`">
      <title>{{ robot.mission }}</title>
      <rect :x="-missionWidth / 2" y="-19" :width="missionWidth" height="17" rx="3"
            fill="var(--ui-surface)" stroke="var(--ui-border)" />
      <path :d="`M${2 - missionWidth / 2} -2h${missionWidth - 4}`" stroke="var(--route-color)" stroke-width="2" />
      <text y="-7">{{ mission }}</text>
    </g>
    <g v-if="nameAt" :transform="`scale(${unit}) ${nameAt} translate(0 ${names && flag ? -9 : 0})`">
      <g v-if="names" class="robot-name">
        <rect :x="-labelWidth / 2" y="-8" :width="labelWidth" height="17" rx="3" fill="var(--ui-surface)" fill-opacity=".95" />
        <circle :cx="7 - labelWidth / 2" r="3" :fill="look.color" />
        <text x="5" y="4">{{ robot.id }}</text>
      </g>
      <g v-if="flag" :class="{waiting: flag === 'Waiting'}" :transform="`translate(0 ${names ? 19 : 0})`">
        <rect x="-35" y="-8" width="70" height="16" rx="3" fill="var(--ui-surface)" />
        <text y="4">{{ flag }}</text>
      </g>
    </g>
    <g v-if="alarm" class="robot-alarm" :data-severity="alarm.primary.severity"
       :data-unacknowledged="alarm.unacknowledged" :data-count="alarm.items.length" :data-stale="alarmsStale"
       :transform="`translate(${-length * .52} ${-length * .4}) scale(${unit})`">
      <title>{{ alarmDescription }}</title>
      <g v-if="alarmCount">
        <rect :x="-countWidth - 8" y="-7" :width="countWidth + 7" height="14" rx="4"
              fill="var(--ui-surface)" stroke="var(--ui-border)" />
        <text :x="-countWidth / 2 - 8" y="4">{{ alarmCount }}</text>
      </g>
      <path :d="alarmIcon.shape" fill="var(--fill)" stroke="var(--rim)" stroke-width="1.5" stroke-linejoin="round" />
      <path :d="alarmIcon.symbol" stroke="var(--symbol)" stroke-width="2" />
    </g>
  </g>
</template>

<style scoped>
.robot-marker { cursor: pointer; }
.robot-marker:focus { outline: none; }
.robot-marker:focus-visible :deep(.robot-bumpers) {
  stroke: var(--ui-link);
  stroke-width: 3;
  vector-effect: non-scaling-stroke;
}
.robot-alarm { --badge: #c4452a; --fill: var(--badge); --symbol: white; --rim: var(--ui-surface); }
.robot-alarm[data-severity="CRITICAL"] { --badge: #bd2143; }
.robot-alarm[data-severity="WARNING"] { --badge: #efb343; --symbol: #382706; }
.robot-alarm[data-severity="INFO"] { --badge: #306bb0; }
.robot-alarm[data-unacknowledged="0"] {
  --fill: var(--ui-surface);
  --rim: light-dark(color-mix(in srgb, var(--badge) 72%, black), color-mix(in srgb, var(--badge) 65%, white));
  --symbol: var(--rim);
}
.robot-alarm[data-stale="true"] { opacity: .7; }
.robot-alarm text { font-variant-numeric: tabular-nums; font-weight: 500; }
text { text-anchor: middle; font: 11px var(--font-sans); fill: var(--ui-text); }
.load-count text { fill: #352714; font-weight: 500; font-variant-numeric: tabular-nums; }
.waiting text { fill: light-dark(#895300, #f3bf66); }
.robot-name text { font-size: 12px; }
.robot-mission text { fill: color-mix(in srgb, var(--route-color) 60%, var(--ui-text)); }
.stale :deep(.robot-chassis), .stale :deep(.robot-heading) { opacity: .63; }
[data-state-stale="true"] :deep(.robot-load), [data-state-stale="true"] .load-count { opacity: .6; }
@media (prefers-reduced-motion: no-preference) {
  .robot-marker:not(.stale) { transition: transform 190ms linear; }
}
</style>
