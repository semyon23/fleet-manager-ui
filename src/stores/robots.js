import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { availabilityStateOf } from '../lib/availability'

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

  const totalBattery = computed(() => {
    if (!robots.value.length) return 0
    return Math.round(robots.value.reduce((s, r) => s + r.battery, 0) / robots.value.length)
  })

  // === Глобальный polling: GET /fms/robots ===
  // Запускается один раз из App.vue.onMounted, доступен во всех views.
  const pollSeconds = ref(savedInterval())
  let pending = false
  const lastPollAt = ref(null)
  const lastPollError = ref(null)
  let pollTimer = null
  let revision = 0

  async function pollOnce() {
    if (pending) return
    pending = true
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
    } catch (e) {
      if (started !== revision) return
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
    if (!byId.value.has(robot.id)) robots.value.push({ ...robot })
  }

  function updateConfiguration({ id, name, labels }) {
    revision++
    const robot = byId.value.get(id)
    if (robot) Object.assign(robot, { name, labels })
  }

  // Локально убрать робота по id (после успешного api.robots.deleteRobot).
  function removeRobot(id) {
    revision++
    poseAt.delete(id)
    robots.value = robots.value.filter((r) => r.id !== id)
  }

  // Когда поза робота пришла из MQTT. Пока она свежая, опрос REST позу не трогает: в базе поза старше
  // (dispatch пишет её не чаще раза в секунду), и робот на карте прыгал бы назад раз в 5 с
  const POSE_FRESH_MS = 3000
  const poseAt = new Map()

  // Патч от MQTT (useRobotMqtt): поза из visualization, потеря связи из connection.
  // Только для уже известных роботов — нового подтянет опрос. Остальное не трогаем: это данные fms.
  function applyTelemetry(robotId, patch) {
    const cur = byId.value.get(robotId)
    if (!cur) return
    const sameMap = patch.mapId === undefined || patch.mapId === cur.mapId
    if (patch.x !== undefined) poseAt.set(robotId, Date.now())
    // Обновление координат не должно перерисовывать таблицу всего парка.
    Object.assign(cur, {
      x: patch.x ?? cur.x,
      y: patch.y ?? cur.y,
      theta: patch.theta ?? cur.theta,
      mapId: patch.mapId ?? cur.mapId,
      positionInitialized: patch.positionInitialized ?? (sameMap && cur.positionInitialized),
      path: patch.path ?? cur.path,
      connection: patch.connection ?? cur.connection,
      availability: patch.availability ?? cur.availability,
    })
  }

  // Заменить список свежим с бэка (GET /fms/robots). Поза — из MQTT, если она свежая (см. poseAt)
  function mergeRobots(freshList) {
    const now = Date.now()
    const previous = byId.value
    robots.value = freshList.map((r) => {
      const cur = previous.get(r.id)
      if (!cur || !(now - (poseAt.get(r.id) || 0) < POSE_FRESH_MS)) return { ...r }
      return { ...r, x: cur.x, y: cur.y, theta: cur.theta, mapId: cur.mapId,
        positionInitialized: cur.positionInitialized, path: cur.path }
    })
  }

  return {
    robots, byId, byState, totalBattery,
    addRobot, updateConfiguration, mergeRobots, removeRobot, applyTelemetry,
    pollSeconds, setPollSeconds, lastPollAt, lastPollError,
    startPolling, stopPolling, pollOnce,
  }
})
