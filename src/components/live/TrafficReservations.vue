<script setup>
import { reservationLabels } from '../../lib/trafficReservations'

defineProps({ shapes: Array, stale: Boolean })
</script>

<template>
  <g class="traffic-reservations" :opacity="stale ? .42 : 1" pointer-events="none">
    <path v-for="shape in shapes" :key="shape.key" :d="shape.d" :data-kind="shape.kind"
          :stroke-width="shape.width" stroke-linejoin="round">
      <title>{{ stale ? 'Last known · ' : '' }}{{ reservationLabels[shape.kind] }}</title>
    </path>
  </g>
</template>

<style scoped>
path { fill: currentColor; fill-opacity: .18; stroke: currentColor; stroke-opacity: .22; }
[data-kind="OCCUPIED"] { color: light-dark(#277572, #71c7bc); }
[data-kind="COMMITTED"] { color: light-dark(#285e91, #6ea1cf); }
[data-kind="PENDING"], [data-kind="REQUIRED_EXIT"] { color: light-dark(#965b13, #dca35f); }
[data-kind="UNKNOWN"] { color: var(--ui-muted); }
</style>
