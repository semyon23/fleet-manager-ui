<script setup>
import { ref } from 'vue'
import { NButton, NRadioButton, NRadioGroup, NSwitch } from 'naive-ui'
import { version } from '../../../package.json'
import { FLEET_INTERVALS, useRobotsStore } from '../../stores/robots'
import { MISSION_INTERVALS, missionSeconds, setMissionSeconds } from '../../composables/useMissionPolling'
import { EVENT_INTERVALS, eventSeconds, setEventSeconds } from '../../composables/useEventPolling'
import { useTheme } from '../../composables/useTheme'
import { askBeforeRisky, setAskBeforeRisky } from '../../composables/useRiskyAction'

const robots = useRobotsStore()
const { mode, setMode } = useTheme()
const ask = ref(askBeforeRisky())
const intervals = [
  { id: 'fleet', title: 'Robots', choices: FLEET_INTERVALS, read: () => robots.pollSeconds, set: robots.setPollSeconds },
  { id: 'mission', title: 'Missions', choices: MISSION_INTERVALS, read: () => missionSeconds.value, set: setMissionSeconds },
  { id: 'events', title: 'Events', choices: EVENT_INTERVALS, read: () => eventSeconds.value, set: setEventSeconds },
]
function confirmRisk(value) {
  ask.value = value
  setAskBeforeRisky(value)
}
function restore() {
  setMode('dark')
  robots.setPollSeconds(5)
  setMissionSeconds(3)
  setEventSeconds(5)
  confirmRisk(true)
}
</script>

<template>
  <section class="setting-block setting-line">
    <h3 id="theme">Theme</h3>
    <NRadioGroup aria-labelledby="theme" size="small" :value="mode" @update:value="setMode">
      <NRadioButton value="light">Light</NRadioButton>
      <NRadioButton value="dark">Dark</NRadioButton>
      <NRadioButton value="system">System</NRadioButton>
    </NRadioGroup>
  </section>
  <section class="setting-block">
    <h3>Polling intervals</h3>
    <p>These intervals do not affect live MQTT positions.</p>
    <div v-for="group in intervals" :key="group.id" class="setting-line timing">
      <span :id="group.id + '-interval'">{{ group.title }}</span>
      <NRadioGroup :aria-labelledby="group.id + '-interval'" size="small" :value="group.read()" @update:value="group.set">
        <NRadioButton v-for="seconds in group.choices" :key="seconds" :value="seconds">{{ seconds }} s</NRadioButton>
      </NRadioGroup>
    </div>
  </section>
  <section class="setting-block setting-line">
    <div>
      <h3>Ask before risky actions</h3>
      <p>Confirm server warnings before deleting a busy robot or saving a map with conflicts.</p>
    </div>
    <NSwitch :value="ask" aria-label="Ask before risky actions" size="small" @update:value="confirmRisk" />
  </section>
  <div class="setting-line">
    <p>COMPASS Fleet Manager System · v{{ version }}</p>
    <NButton size="small" @click="restore">Restore defaults</NButton>
  </div>
</template>

<style scoped>
.timing { margin-top: 14px; }
.timing :deep(.n-radio-button) { min-width: 46px; text-align: center; padding-inline: 8px; }
@media (max-width: 700px) {
  .timing { flex-direction: column; align-items: flex-start; }
  .timing :deep(.n-radio-button) { min-width: 0; padding-inline: 7px; }
}
</style>
