<script setup>
import { computed } from 'vue'
import { useNow } from '@vueuse/core'
import { useBackendHealth } from '../composables/useBackendHealth'
import { useRobotMqtt } from '../composables/useRobotMqtt'
import { useRobotsStore } from '../stores/robots'
import { livePositionsStatus, LEVEL_COLORS } from '../lib/livePositions'

const health = useBackendHealth()
const mqtt = useRobotMqtt()
const robots = useRobotsStore()
const now = useNow({ interval: 2000 })
const live = computed(() => livePositionsStatus({
  state: mqtt.state.value,
  lastError: mqtt.lastError.value,
  lastPoseAt: mqtt.lastPoseAt.value,
  onlineRobots: robots.robots.filter(r => r.connection === 'ONLINE').length,
  hasPassword: !!window.__FLEET_CONFIG__?.mqttPassword,
  prefix: mqtt.topicPrefix(),
  now: now.value.getTime(),
}))

const serverLabel = computed(() => ({
  online: 'Online', degraded: 'Slow', offline: 'Offline', mock: 'Mock', unknown: 'Checking…',
})[health.state.value])

const healthTitle = computed(() => {
  const checked = health.lastCheckedAt.value?.toLocaleTimeString()
  return checked ? `${health.label.value} · checked ${checked}` : health.label.value
})
</script>

<template>
  <footer>
    <span class="section" aria-hidden="true">{{ $route.meta.title }}</span>
    <RouterLink to="/settings" :title="healthTitle">
      <span class="dot" :style="{ background: health.color.value }"></span>
      FMS Server · {{ serverLabel }}
      <span v-if="health.latencyMs.value != null" class="latency">{{ health.latencyMs.value }} ms</span>
    </RouterLink>
    <span class="mqtt" :title="live.hint">
      <span class="dot" :style="{ background: LEVEL_COLORS[live.level] }"></span>
      MQTT · {{ live.label }}
    </span>
  </footer>
</template>

<style scoped>
footer {
  display: flex;
  align-items: center;
  flex: none;
  flex-wrap: wrap;
  min-height: 28px;
  padding: 0 12px;
  gap: 0 14px;
  font-size: 12px;
  color: var(--ui-muted);
  background: var(--ui-statusbar);
  border-top: 1px solid var(--ui-border);
}
.section { margin-right: auto; }
a, .mqtt { display: inline-flex; align-items: center; gap: 6px; min-height: 26px; }
a:hover { color: var(--ui-link); }
.dot { height: 7px; width: 7px; border-radius: 50%; }
.latency { font-variant-numeric: tabular-nums; }
@media (max-width: 499px) {
  footer { justify-content: space-between; gap: 0 6px; padding: 0 8px; }
  .section, .latency { display: none; }
}
</style>
