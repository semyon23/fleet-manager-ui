<script setup>
import { useNow } from '@vueuse/core'

const now = useNow({ interval: 1000 })
const date = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
</script>

<template>
  <time class="clock" :datetime="now.toISOString()">
    <span>{{ date.format(now) }}</span>
    <span>{{ time.format(now) }}</span>
  </time>
</template>

<style scoped>
.clock {
  display: grid;
  padding: 0 12px;
  border-left: 1px solid #465361;
  color: #d9e3ef;
  text-align: center;
  font-size: 12px;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
</style>
