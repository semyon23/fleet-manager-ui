import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { lastReliableState, mergeRobotState } from '../lib/robotState'
import { availabilityStateOf } from '../lib/availability'
import { isLastReported, sameRegistration } from '../lib/fleet'

export const FLEET_INTERVALS = [1, 2, 5, 10, 30]
const INTERVAL_KEY = 'fm.fleet.pollSeconds'

function savedInterval() {
  try {
    const seconds = Number(localStorage.getItem(INTERVAL_KEY))
    if (FLEET_INTERVALS.includes(seconds)) return seconds
  } catch { /* Хранилище браузера недоступно. */ }
  return 5
}

export const useRobotsStore = defineStore('robots', () => {
  // Стартуем ВСЕГДА с пустого списка — и в mock, и в real.
  // Демо-роботы удалены по фидбеку Семёна 2026-08-31: пользователь должен
  // видеть только реальных зарегистрированных роботов.
  const robots = ref([])
  const byId = computed(() => new Map(robots.value.map(r => [r.id, r])))

  // Сколько роботов в каждом состоянии готовности (availability.state, контракт v2).
  const byState = computed(() => {
    const result = { total: robots.value.length }
    for (const r of robots.value) {
      const state = availabilityStateOf(r)
      result[state] = (result[state] || 0) + 1
    }
    return result
  })

  // === Глобальный polling: GET /fms/robots ===
  // Запускается один раз из App.vue.onMounted, доступен во всех views.
  const pollSeconds = ref(savedInterval())
  let pending = false
  const lastPollAt = ref(null)
  const lastPollError = ref(null)
  // A GET already in flight when an operator clicks cannot report the result.
  const pollStarted = ref(0)
  const pollApplied = ref(0)
  let pollTimer = null
  let revision = 0
  // Local generation for in-flight route, mission and MQTT updates. Never sent to FMS.
  let track = 0

  async function pollOnce() {
    if (pending) return
    pending = true
    const poll = ++pollStarted.value
    // Старый ответ GET не должен отменять регистрацию, изменение или удаление.
    const started = revision
    try {
      const api = await import('../api')
      const fresh = await api.robots.listRobots()
      if (started !== revision) return
      mergeRobots(fresh)
      lastPollAt.value = new Date()
      lastPollError.value = null
      pollApplied.value = poll
    } catch (e) {
      if (started !== revision) return
      const now = Date.now()
      for (const robot of robots.value) robot.stateAfter = lastReliableState(robot, now)
      lastPollError.value = e.code ? `${e.code} — ${e.message}` : (e.message || 'poll failed')
    } finally {
      pending = false
    }
  }

  function schedulePoll() {
    clearInterval(pollTimer)
    pollTimer = setInterval(pollOnce, pollSeconds.value * 1000)
  }

  function setPollSeconds(seconds) {
    if (!FLEET_INTERVALS.includes(seconds) || pollSeconds.value === seconds) return
    pollSeconds.value = seconds
    try { localStorage.setItem(INTERVAL_KEY, String(seconds)) } catch { /* Только для текущей сессии. */ }
    if (pollTimer !== null) schedulePoll()
  }

  function stopTimer() {
    clearInterval(pollTimer)
    pollTimer = null
  }

  function syncVisibility() {
    if (typeof document !== 'undefined' && document.hidden) return stopTimer()
    if (pollTimer !== null) return
    pollOnce()
    schedulePoll()
  }

  function startPolling() {
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', syncVisibility)
    syncVisibility()
  }
  function stopPolling() {
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', syncVisibility)
    stopTimer()
  }

  // Only reconcile a late response through a read. Never retry an operator command.
  function refreshAfterConflict() {
    void pollOnce()
    return false
  }

  function addRobot(robot) {
    const current = byId.value.get(robot.id)
    if (current) return sameRegistration(robot, current) ? true : refreshAfterConflict()
    revision++
    robots.value.push({ ...robot, track: ++track, poseFrame: track })
    return true
  }

  function updateConfiguration(response, original) {
    const { id, name, labels, assignedMapId, configRevision } = response
    const robot = byId.value.get(id)
    if (!sameRegistration(original, robot) || !sameRegistration(original, response)) return refreshAfterConflict()
    if (robot.configRevision > configRevision) return refreshAfterConflict()
    revision++
    Object.assign(robot, { name, labels, assignedMapId, configRevision })
    return true
  }

  function removeRobot(id, original) {
    if (!sameRegistration(original, byId.value.get(id))) return refreshAfterConflict()
    revision++
    robots.value = robots.value.filter((r) => r.id !== id)
    return true
  }

  // Патч от MQTT (useRobotMqtt): поза из visualization, потеря связи из connection.
  // Только для уже известных роботов — нового подтянет опрос. Остальное не трогаем: это данные fms.
  function applyTelemetry(robotId, patch) {
    const cur = byId.value.get(robotId)
    if (!cur || (patch.track != null && patch.track !== cur.track)) return false
    // A visualization is only valid in the reference frame reported by Control.
    if (patch.mapId !== undefined && patch.mapId !== cur.mapId) return false
    if (patch.connection && patch.connection !== 'ONLINE') {
      cur.stateAfter = lastReliableState(cur, Date.now())
      cur.track = ++track
      cur.path = null
    }
    if (patch.x !== undefined) {
      if (cur.connection && isLastReported(cur)) return false
      cur.mqttPoseAt = patch.receivedAt ?? Date.now()
      cur.poseSource = 'MQTT'
    }
    // Обновление координат не должно перерисовывать таблицу всего парка.
    Object.assign(cur, {
      x: patch.x ?? cur.x,
      y: patch.y ?? cur.y,
      theta: patch.theta ?? cur.theta,
      positionInitialized: patch.positionInitialized ?? cur.positionInitialized,
      path: patch.path ?? cur.path,
      connection: patch.connection ?? cur.connection,
      availability: patch.availability ?? cur.availability,
    })
    return true
  }

  function mergeRobots(freshList) {
    const now = Date.now()
    const previous = byId.value
    robots.value = freshList.map(data => mergeRobotState(previous.get(data.id), data, ++track, now))
  }

  return {
    robots, byId, byState,
    addRobot, updateConfiguration, mergeRobots, removeRobot, applyTelemetry,
    pollSeconds, setPollSeconds, lastPollAt, lastPollError, pollStarted, pollApplied,
    startPolling, stopPolling, pollOnce,
  }
})
