<script setup>
import { ref } from 'vue'
import ShiftSettings from '../components/statistics/ShiftSettings.vue'
import { NCard, NInput, NButton, NTabs, NTabPane, NSwitch, NTag, NRadioGroup, NRadioButton, useMessage } from 'naive-ui'
import { getMockMode, setMockMode, getBaseUrl } from '../api'
import { FLEET_INTERVALS, useRobotsStore } from '../stores/robots'
import { MISSION_INTERVALS, missionSeconds, setMissionSeconds } from '../composables/useMissionPolling'
import { EVENT_INTERVALS, eventSeconds, setEventSeconds } from '../composables/useEventPolling'
import { useTheme } from '../composables/useTheme'
import { askBeforeRisky, setAskBeforeRisky } from '../composables/useRiskyAction'

const msg = useMessage()
const robots = useRobotsStore()
const useMocks = ref(getMockMode())
const baseUrl = ref(getBaseUrl())
const { mode: themeMode, setMode: setThemeMode } = useTheme()
const askRisky = ref(askBeforeRisky())

function toggleAskRisky(v) {
  askRisky.value = v
  setAskBeforeRisky(v)
}

function toggleMocks(v) {
  useMocks.value = v
  setMockMode(v)
  msg.success(v ? 'Mock mode ON — data from localStorage' : 'Real mode — live HTTP requests to backend')
}
</script>

<template>
  <NCard title="Settings" size="small">
    <NTabs type="line">
      <NTabPane name="api" tab="API">
        <div class="grid max-w-2xl grid-cols-1 gap-6">
          <div class="rounded border border-(--ui-border) p-4">
            <div class="mb-3 flex items-center justify-between">
              <div>
                <div class="text-sm font-semibold">Mock mode</div>
                <div class="text-xs text-(color:--ui-muted)">
                  ON — all requests go to localStorage stubs.
                  OFF — real HTTP requests to the backend.
                </div>
              </div>
              <NSwitch :value="useMocks" @update:value="toggleMocks" />
            </div>
            <div class="flex items-center gap-2 text-xs">
              Status:
              <NTag v-if="useMocks" type="warning" size="small">MOCKS</NTag>
              <NTag v-else type="success" size="small">REAL</NTag>
              <span class="text-(color:--ui-muted)">·</span>
              <span class="font-mono text-(color:--ui-muted)">{{ baseUrl }}</span>
            </div>
          </div>

          <label class="text-sm text-(color:--ui-muted)">
            REST API base URL
            <NInput v-model:value="baseUrl" placeholder="/api" class="mt-1" />
            <div class="mt-1 text-[10px] text-(color:--ui-muted)">
              Configured via <code class="rounded bg-(--ui-raised) px-1">VITE_API_BASE_URL</code> at build time.
              Runtime override — planned for the next iteration.
            </div>
          </label>
        </div>
      </NTabPane>

      <NTabPane name="conn" tab="Backend connection">
        <div class="grid max-w-lg grid-cols-1 gap-4">
          <label class="text-sm text-(color:--ui-muted)">
            MQTT broker URL
            <NInput placeholder="mqtt://backend.local:1883" class="mt-1" />
          </label>
          <label class="text-sm text-(color:--ui-muted)">
            WebSocket endpoint (visualization)
            <NInput placeholder="ws://backend.local:9090" class="mt-1" />
          </label>
          <NButton type="primary" class="self-start" disabled>
            Save & reconnect (coming soon)
          </NButton>
        </div>
      </NTabPane>

      <NTabPane name="users" tab="Users">
        <p class="text-sm text-(color:--ui-muted)">Admin can register operators / engineers here.</p>
      </NTabPane>

      <NTabPane name="general" tab="General">
        <div class="grid max-w-lg grid-cols-1 gap-6">
          <ShiftSettings />
          <div class="rounded border border-(--ui-border) p-4">
            <div id="fleet-interval" class="mb-2 text-sm font-medium">Robot polling interval</div>
            <NRadioGroup aria-labelledby="fleet-interval" size="small" :value="robots.pollSeconds" @update:value="robots.setPollSeconds">
              <NRadioButton v-for="seconds in FLEET_INTERVALS" :key="seconds" :value="seconds">{{ seconds }} s</NRadioButton>
            </NRadioGroup>
            <p class="mt-2 text-xs text-(color:--ui-muted)">
              Updates robot status from FMS Server. MQTT positions are independent.
            </p>
          </div>

          <div class="rounded border border-(--ui-border) p-4">
            <div id="mission-interval" class="mb-2 text-sm font-medium">Mission polling interval</div>
            <NRadioGroup aria-labelledby="mission-interval" size="small" :value="missionSeconds" @update:value="setMissionSeconds">
              <NRadioButton v-for="seconds in MISSION_INTERVALS" :key="seconds" :value="seconds">{{ seconds }} s</NRadioButton>
            </NRadioGroup>
            <p class="mt-2 text-xs text-(color:--ui-muted)">Updates the queue, active mission details and timeline.</p>
          </div>

          <div class="rounded border border-(--ui-border) p-4">
            <div id="events-interval" class="mb-2 text-sm font-medium">Events polling interval</div>
            <NRadioGroup aria-labelledby="events-interval" size="small" :value="eventSeconds" @update:value="setEventSeconds">
              <NRadioButton v-for="seconds in EVENT_INTERVALS" :key="seconds" :value="seconds">{{ seconds }} s</NRadioButton>
            </NRadioGroup>
            <p class="mt-2 text-xs text-(color:--ui-muted)">Updates open alarms and the live journal.</p>
          </div>

          <div class="rounded border border-(--ui-border) p-4">
            <div class="flex items-center justify-between gap-4">
              <div>
                <div class="text-sm font-semibold">Ask before risky actions</div>
                <div class="text-xs text-(color:--ui-muted)">
                  When an action has consequences — a map save leaves a dead end or removes the node a robot
                  stands on, deleting a robot cancels its mission — show them and ask first.
                  Off — do it at once and show the consequences as a notification.
                  Saved in this browser.
                </div>
              </div>
              <NSwitch :value="askRisky" @update:value="toggleAskRisky" />
            </div>
          </div>

          <div class="rounded border border-(--ui-border) p-4">
            <div class="mb-3 text-sm font-semibold">Theme</div>
            <NRadioGroup :value="themeMode" @update:value="setThemeMode">
              <NRadioButton value="light">☀ Light</NRadioButton>
              <NRadioButton value="dark">🌙 Dark</NRadioButton>
              <NRadioButton value="system">🖥 System</NRadioButton>
            </NRadioGroup>
            <div class="mt-2 text-[10px] text-(color:--ui-muted)">
              System follows your device theme. Your choice is saved in this browser.
            </div>
          </div>
        </div>
      </NTabPane>
    </NTabs>
  </NCard>
</template>
