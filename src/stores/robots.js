import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { MQTT_PRIORITY_MS } from '../lib/livePositions'
import { availabilityStateOf } from '../lib/availability'
import { isLastReported, sameRegistration } from '../lib/fleet'

// An ONLINE poll can still contain the last State from before a disconnect.
function waitForState(robot) {
  const at = Date.parse(robot.lastStateAt)
  if (Number.isFinite(at) && at <= Date.now() + 1000) {
    robot.stateAfter = Math.max(robot.stateAfter ?? 0, at)
  }
}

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
    // Ленивый импорт — иначе циклическая зависимость stores/api.
    try {
      const api = await import('../api')
      const fresh = await api.robots.listRobots()
      if (started !== revision) return
      mergeRobots(fresh)
      // Подписки MQTT следуют за списком роботов: новые — подписать, удалённые — отписать.
      const { syncRobots } = await import('../composables/useRobotMqtt')
      if (started !== revision) return
      syncRobots(fresh)
      lastPollAt.value = new Date()
      lastPollError.value = null
      pollApplied.value = poll
    } catch (e) {
      if (started !== revision) return
      robots.value.forEach(waitForState)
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

  // Только что зарегистрированный робот (ответ api.robots.registerRobot) — сразу в список,
  // не дожидаясь опроса. Статус и готовность догонит следующий опрос.
  function addRobot(robot) {
    revision++
    if (!byId.value.has(robot.id)) robots.value.push({ ...robot, track: ++track })
  }

  function updateConfiguration({ id, name, labels, assignedMapId }) {
    revision++
    const robot = byId.value.get(id)
    if (robot) Object.assign(robot, { name, labels, assignedMapId })
  }

  // Локально убрать робота по id (после успешного api.robots.deleteRobot).
  function removeRobot(id) {
    revision++
    robots.value = robots.value.filter((r) => r.id !== id)
  }

  // Патч от MQTT (useRobotMqtt): поза из visualization, потеря связи из connection.
  // Только для уже известных роботов — нового подтянет опрос. Остальное не трогаем: это данные fms.
  function applyTelemetry(robotId, patch) {
    const cur = byId.value.get(robotId)
    if (!cur || (patch.track != null && patch.track !== cur.track)) return false
    // A visualization is only valid in the reference frame reported by Control.
    if (patch.mapId !== undefined && patch.mapId !== cur.mapId) return false
    if (patch.connection && patch.connection !== 'ONLINE') {
      waitForState(cur)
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

  // Protect live coordinates against an older REST snapshot, but keep the server's status.
  function mergeRobots(freshList) {
    const now = Date.now()
    const previous = byId.value
    robots.value = freshList.map(data => {
      const r = { ...data }
      const cur = previous.get(r.id)
      const sameRobot = sameRegistration(cur, r)
      const sameMap = sameRobot && cur.mapId === r.mapId
      const sameTrack = sameMap && cur.mission === r.mission && cur.connection === r.connection
      r.track = sameTrack ? cur.track : ++track
      if (sameRobot && cur.stateAfter != null) r.stateAfter = cur.stateAfter
      if (sameRobot && isLastReported(r) && !r.lastStateAt) r.stateAfter = cur.stateAfter ?? Date.parse(cur.lastStateAt)
      if (!Number.isFinite(r.stateAfter) || Date.parse(r.lastStateAt) > r.stateAfter) delete r.stateAfter
      if (isLastReported(r)) waitForState(r)
      if (!sameMap || cur.mqttPoseAt == null) return r
      const { mqttPoseAt } = cur
      // Re-reading an older state must not move the marker backwards after a broker outage.
      const olderState = r.positionInitialized && cur.positionInitialized &&
        Date.parse(r.lastStateAt) < mqttPoseAt
      if (cur.poseSource === 'MQTT' && (now - mqttPoseAt < MQTT_PRIORITY_MS || olderState)) {
        return { ...r, mqttPoseAt, poseSource: 'MQTT', x: cur.x, y: cur.y, theta: cur.theta,
          positionInitialized: cur.positionInitialized, path: sameTrack ? cur.path : null }
      }
      return cur.positionInitialized ? { ...r, mqttPoseAt } : r
    })
  }

  return {
    robots, byId, byState,
    addRobot, updateConfiguration, mergeRobots, removeRobot, applyTelemetry,
    pollSeconds, setPollSeconds, lastPollAt, lastPollError, pollStarted, pollApplied,
    startPolling, stopPolling, pollOnce,
  }
})
