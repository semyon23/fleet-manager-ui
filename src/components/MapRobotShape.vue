<script setup>
import { computed } from 'vue'
import { nearestHeading } from '../lib/liveMap'

const props = defineProps({
  length: { type: Number, required: true },
  color: { type: String, required: true },
  rotate: { type: Number, required: true },
  selected: Boolean,
  detailed: Boolean,
  loaded: Boolean,
  driving: Boolean,
})

// Нос смотрит по +X; рамка выбора не входит в габарит корпуса.
const BODY_LENGTH = 76
const bearing = computed((previous = props.rotate) => nearestHeading(previous, props.rotate))
</script>

<template>
  <g :transform="`scale(${length / BODY_LENGTH})`">
    <g class="bearing" :style="{ transform: `rotate(${bearing}deg)` }">
      <path v-if="selected" class="selection-corners stroke-[#247233] dark:stroke-[#96df85]"
            d="M-42-19V-30H-31M31-30H42V-19M42 19V30H31M-31 30H-42V19"
            fill="none" stroke-width="1.9" stroke-linecap="round" vector-effect="non-scaling-stroke" />
      <g class="robot-chassis">
        <path class="robot-bumpers" fill="var(--color-accent)" stroke="light-dark(#22364d, #adbfd1)"
              stroke-width="1.65" paint-order="stroke"
              d="M-34-23Q-38-19-38 0T-34 23Q-31 26-25 26H25Q31 26 34 23Q38 19 38 0T34-23Q31-26 25-26H-25Q-31-26-34-23Z" />
        <path class="robot-deck" fill="#233348" d="M-26-25Q-30-22-30 0T-26 25H24Q30 24 30 0T24-25Z" />
        <path d="M-25-24H23M-25 24H23" stroke="#43566e" stroke-width="1.25" />
        <g v-if="detailed" fill="none" stroke-linecap="round">
          <path d="M-11-24H10M-11 24H10" stroke="#111f30" stroke-width="2.7" />
          <path d="M-32-19Q-34-14-34-10M32-19Q34-14 34-10M-32 19Q-34 14-34 10M32 19Q34 14 34 10"
                stroke="#ffb47c" stroke-width="1.3" />
        </g>
        <rect x="30" y="-3.6" width="7.8" height="7.2" rx="1.7" fill="#162336" />
        <rect x="-37.8" y="-6.5" width="6.6" height="13" rx="2.5" fill="#132339" />
        <rect class="robot-status-light" x="-37" y="-4.8" width="3.8" height="9.6" rx="1.5" :fill="color" />
      </g>
      <g v-if="loaded" class="robot-load">
        <rect x="-20" y="-18.7" width="36.5" height="37.4" rx="2.6" fill="#604824" />
        <rect x="-19" y="-18" width="34.5" height="35" rx="2" fill="#efc477" />
        <rect x="-4.3" y="-17.8" width="5" height="34.5" rx=".4" fill="#d7a24e" />
        <g v-if="detailed" fill="none" stroke-linecap="round">
          <path d="M-17 0H13M-1.8-16V15" stroke="#ad7c38" stroke-width=".9" />
          <path d="M-17-14V-16H-11M9 15H13V12" stroke="#ffe4ab" stroke-width="1.2" />
        </g>
      </g>
      <path class="robot-heading" d="M19-8L29.5 0L19 8Z" :fill="driving ? '#a0eb88' : '#fbfcfe'" />
    </g>
  </g>
</template>

<style scoped>
@media (prefers-reduced-motion: no-preference) {
  .bearing { transition: transform 190ms linear; }
}
</style>
