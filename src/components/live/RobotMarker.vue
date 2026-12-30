<script setup>
import { computed } from 'vue'
import { robotLook } from '../../lib/robotLook'
import { percent } from '../../lib/factsheet'
import { routeColorFor } from '../../lib/robotRoutes'
import { worldAngleToSvgDeg } from '../../lib/geometry'
import MapRobotShape from '../MapRobotShape.vue'

defineEmits(['select'])
const props = defineProps({
  robot: { type: Object, required: true },
  x: Number, y: Number, unit: Number, length: Number,
  selected: Boolean, stale: Boolean, stateStale: Boolean, alarm: Boolean, flag: String,
  names: Boolean, nameAt: String, missionAt: String,
})
const look = computed(() => robotLook(props.robot))
const title = computed(() => {
  const { id, model, battery, mission } = props.robot
  const charge = battery == null ? '' : (props.stateStale ? 'Last battery ' : '') + percent(battery)
  return [id, model, look.value.label, charge, mission, props.flag === 'Stale' && 'Stale position'].filter(Boolean).join(' · ')
})
const labelWidth = computed(() => 18 + props.robot.id.length * 7.3)
const mission = computed(() => {
  const name = props.robot.mission
  return name?.length > 15 ? name.slice(0, 6) + '…' + name.slice(-7) : name
})
const missionWidth = computed(() => 14 + (mission.value?.length || 0) * 6.7)
</script>

<template>
  <g class="robot-marker" :class="{stale}" role="button" tabindex="0"
     :style="{ transform: `translate(${x}px, ${y}px)`, '--route-color': routeColorFor(robot.id) }"
     :aria-label="`${robot.id} · ${look.label}`" :aria-pressed="selected"
     @click.stop="$emit('select', robot.id)" @keydown.enter.prevent="$emit('select', robot.id)"
     @keydown.space.prevent="$emit('select', robot.id)">
    <title>{{ title }}</title>
    <circle :r="Math.max(length * .75, 22 * unit)" fill="transparent" />
    <MapRobotShape :length="length" :color="look.color" :rotate="worldAngleToSvgDeg(robot.theta)"
                   :selected="selected" :detailed="length / unit >= 44" :loaded="robot.loads.length > 0"
                   :driving="robot.driving && !stale" />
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
    <g v-if="alarm" :transform="`translate(${-length * .48} ${-length * .41}) scale(${unit})`">
      <circle r="7" fill="#b8392d" stroke="var(--ui-surface)" />
      <path d="M0-4V1M0 2.5V4" stroke="white" stroke-width="1.7" />
    </g>
  </g>
</template>

<style scoped>
.robot-marker { cursor: pointer; }
text { text-anchor: middle; font: 11px var(--font-sans); fill: var(--ui-text); }
.waiting text { fill: light-dark(#895300, #f3bf66); }
.robot-name text { font-size: 12px; }
.robot-mission text { fill: color-mix(in srgb, var(--route-color) 60%, var(--ui-text)); }
.stale :deep(.robot-chassis), .stale :deep(.robot-heading) { opacity: .63; }
@media (prefers-reduced-motion: no-preference) {
  .robot-marker:not(.stale) { transition: transform 190ms linear; }
}
</style>
