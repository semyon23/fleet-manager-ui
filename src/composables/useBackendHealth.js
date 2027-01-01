import { ref, computed, readonly, shallowRef } from 'vue'
import { readHealth } from '../lib/connections'
import { checkFailure, serverHealth } from '../lib/serverHealth'
import { getMockMode, getBaseUrl, getToken } from '../api/client'

const PING_MS = 3000
const TIMEOUT_MS = 2800
const FAIL_THRESHOLD = 3

// App owns a single polling loop. A failed gateway check says nothing about individual services.
const state = ref('unknown')
const latencyMs = ref(null)
const lastCheckedAt = ref(null)
const lastSuccessAt = ref(null)
const services = shallowRef(null)
// Old Control versions silently ignore unknown registration fields.
const robotMapAssignment = ref(null)
const missionLoadRequirements = ref(false)
const reason = ref('')
let failStreak = 0
let timer = null
let pending = null

async function pingOnce() {
  if (pending) return
  if (getMockMode()) {
    robotMapAssignment.value = true
    missionLoadRequirements.value = true
    state.value = 'mock'
    return
  }
  const controller = new AbortController()
  pending = controller
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
  const start = performance.now()
  try {
    const data = await readHealth(getBaseUrl(), controller.signal, getToken())
    if (pending !== controller) return
    robotMapAssignment.value = data.capabilities?.robotMapAssignment === true
    missionLoadRequirements.value = data.capabilities?.missionLoadRequirements === true
    const elapsed = performance.now() - start
    const result = serverHealth(data, elapsed)
    latencyMs.value = Math.round(elapsed)
    failStreak = 0
    state.value = result.state
    services.value = result.services
    reason.value = result.reason
    lastSuccessAt.value = new Date()
  } catch (e) {
    if (pending !== controller) return
    latencyMs.value = null
    robotMapAssignment.value = null
    missionLoadRequirements.value = false
    services.value = null
    failStreak++
    state.value = failStreak >= FAIL_THRESHOLD ? 'offline' : 'degraded'
    reason.value = checkFailure(e) + (failStreak < FAIL_THRESHOLD ? ' · Retrying…' : '')
  } finally {
    clearTimeout(timeout)
    if (pending === controller) {
      lastCheckedAt.value = new Date()
      pending = null
    }
  }
}

function startPing() {
  if (timer !== null) return
  pingOnce()
  timer = setInterval(pingOnce, PING_MS)
}
function stopPing() {
  clearInterval(timer)
  timer = null
  pending?.abort()
  pending = null
}

const colors = { online:'#22c55e', degraded:'#eab308', offline:'#ef4444', mock:'#f59e0b', unknown:'#94a3b8' }
const labels = { online:'Connected', offline:'Not connected', mock:'Local mocks', unknown:'Checking…' }
export function useBackendHealth() {
  return {
    robotMapAssignment: readonly(robotMapAssignment),
    registrationAvailable: computed(() => robotMapAssignment.value === true &&
      services.value?.control !== 'Offline' && services.value?.database !== 'Offline' &&
      services.value?.dispatch !== 'Offline'),
    missionLoadRequirements: readonly(missionLoadRequirements),
    state: readonly(state), latencyMs: readonly(latencyMs),
    lastCheckedAt: readonly(lastCheckedAt), lastSuccessAt: readonly(lastSuccessAt),
    services: readonly(services), reason: readonly(reason),
    startPing, stopPing,
    color: computed(() => colors[state.value]),
    label: computed(() => reason.value || labels[state.value]),
  }
}
