<script setup>
import { computed, ref } from 'vue'
import { onClickOutside, useEventListener, useNow } from '@vueuse/core'
import { useBackendHealth } from '../composables/useBackendHealth'
import { useRobotMqtt } from '../composables/useRobotMqtt'
import { useAlarmNotifications } from '../composables/useAlarmNotifications'
import { useRobotsStore } from '../stores/robots'
import { brokerOptions, connections } from '../lib/connections'
import { formatEventTime } from '../lib/journal'
import { livePositionsStatus, LEVEL_COLORS } from '../lib/livePositions'

useAlarmNotifications()
const health = useBackendHealth()
const mqtt = useRobotMqtt()
const robots = useRobotsStore()
const now = useNow({ interval: 2000 })
const online = computed(() => robots.robots.filter(r => r.connection === 'ONLINE').length)
const hasPassword = !!brokerOptions(connections().mqttUrl).password
const live = computed(() => livePositionsStatus({
  state: mqtt.state.value, lastError: mqtt.lastError.value, lastPoseAt: mqtt.lastPoseAt.value,
  onlineRobots: online.value, hasPassword, prefix: mqtt.topicPrefix(), now: now.value.getTime(),
}))
const serverLabel = computed(() => ({
  online: 'Online', degraded: 'Degraded', offline: 'Offline', mock: 'Mock', unknown: 'Checking…',
})[health.state.value])

const container = ref(null)
const opened = ref(false)
let trigger
function toggle(event) {
  trigger = event.currentTarget
  opened.value = !opened.value
}
function close() {
  opened.value = false
  trigger?.focus()
}
onClickOutside(container, () => { opened.value = false })
useEventListener('keydown', e => {
  if (opened.value && e.key === 'Escape') close()
})
</script>

<template>
  <footer>
    <span class="section" aria-hidden="true">{{ $route.meta.title }}</span>
    <div ref="container" class="indicators">
      <button :title="health.label.value" aria-controls="system-status" :aria-expanded="opened" @click="toggle">
        <span class="dot" :style="{ background: health.color.value }"></span>
        FMS Server · {{ serverLabel }}
        <span v-if="health.latencyMs.value != null" class="latency">{{ health.latencyMs.value }} ms</span>
      </button>
      <button :title="live.hint" aria-controls="system-status" :aria-expanded="opened" @click="toggle">
        <span class="dot" :style="{ background: LEVEL_COLORS[live.level] }"></span>
        MQTT · {{ live.label }}
      </button>
      <section v-if="opened" id="system-status" role="dialog" aria-label="System Status">
        <div class="heading">System Status<button aria-label="Close" @click="close">×</button></div>
        <dl>
          <dt>FMS Server</dt><dd><span class="dot" :style="{ background: health.color.value }" />{{ serverLabel }}</dd>
          <dt>Response time</dt><dd>{{ health.latencyMs.value == null ? '—' : health.latencyMs.value + ' ms' }}</dd>
          <dt>MQTT Broker</dt><dd><span class="dot" :style="{ background: LEVEL_COLORS[live.level] }" />{{ mqtt.state.value === 'open' ? 'Connected' : live.label }}</dd>
          <dt>Robots online</dt><dd>{{ robots.lastPollAt ? online + ' / ' + robots.robots.length : '—' }}</dd>
          <dt>Last fleet update</dt><dd>{{ robots.lastPollAt ? formatEventTime(robots.lastPollAt) : '—' }}</dd>
          <dt>Last position update</dt><dd>{{ mqtt.lastPoseAt.value ? formatEventTime(mqtt.lastPoseAt.value) : '—' }}</dd>
        </dl>
        <p v-if="robots.lastPollError">Fleet updates unavailable. Showing last known values.</p>
        <p v-if="live.label === 'No positions'">Connected, but no recent robot positions.</p>
        <RouterLink to="/settings?tab=connection" @click="opened = false">Connection Settings →</RouterLink>
      </section>
    </div>
  </footer>
</template>

<style scoped>
footer { display: flex; align-items: center; flex: none; min-height: 28px; padding: 0 12px; font-size: 12px;
  color: var(--ui-muted); background: var(--ui-statusbar); border-top: 1px solid var(--ui-border); }
.section { margin-right: auto; }
.indicators { display: flex; gap: 14px; position: relative; font-variant-numeric: tabular-nums; }
button, dd { display: inline-flex; align-items: center; gap: 6px; min-height: 26px; }
button { cursor: pointer; }
button:hover, a { color: var(--ui-link); }
.dot { height: 7px; width: 7px; border-radius: 50%; }
section { position: absolute; bottom: calc(100% + 6px); right: 0; width: min(355px, 100vw - 16px); z-index: 20;
  background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: 5px;
  box-shadow: 0 5px 30px #0003; max-height: calc(100dvh - 45px); overflow: auto; }
.heading { display: flex; align-items: center; justify-content: space-between; padding: 6px 14px;
  background: var(--ui-raised); color: var(--ui-text); font-size: 14px; }
.heading button { font-size: 19px; padding-inline: 4px; }
dl { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 3px 4px; padding: 12px 14px; }
dd { justify-content: end; color: var(--ui-text); }
p { padding: 0 14px 12px; }
a { display: block; padding: 12px 14px; border-top: 1px solid var(--ui-border); }
@media (max-width: 499px) {
  footer { padding: 0 8px; }
  .indicators { width: 100%; gap: 6px; justify-content: space-between; }
  .section, .latency { display: none; }
}
</style>
