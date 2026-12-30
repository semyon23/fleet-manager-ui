import { ref, readonly } from 'vue'
import mqtt from 'mqtt'
import { brokerOptions, connections } from '../lib/connections'
import { getMockMode } from '../api/client'
import { useRobotsStore } from '../stores/robots'
import { robotPathOf } from '../lib/robotPath'
import { MQTT_PRIORITY_MS } from '../lib/livePositions'

/**
 * MQTT over WebSocket: живая поза и связь роботов напрямую от брокера (контракт v2, раздел 10).
 * Только чтение: пользователь брокера fleet-ui (ACL — deploy/mosquitto в репозитории fms).
 *
 * Топики робота (VDA 5050 v3):
 *   {interface}/{version}/{manufacturer}/{serialNumber}/visualization → mobileRobotPosition {x, y, theta, mapId}
 *   {interface}/{version}/{manufacturer}/{serialNumber}/connection    → connectionState
 * interface / version — mqttInterface / mqttVersion в config.js (по умолчанию amr / v3).
 *
 * В топике робот — manufacturer + serialNumber, в сторе — его id; связь между ними — карта subscriptions.
 * Подписки следуют за списком роботов из опроса (syncRobots): новых подписываем, удалённых отписываем.
 *
 * Конфиг: window.__FLEET_CONFIG__.mqttUrl / mqttUser / mqttPassword. Пустой mqttUrl или mock-режим → выключено.
 */

function cfg() {
  return (typeof window !== 'undefined' && window.__FLEET_CONFIG__) || {}
}

function topicPrefix() {
  const { mqttInterface, mqttVersion } = cfg()
  return `${mqttInterface || 'amr'}/${mqttVersion || 'v3'}`
}

// manufacturer/serialNumber — так робот назван в своих топиках
const robotKey = (robot) => `${robot.manufacturer}/${robot.serialNumber}`

function topicsFor(key) {
  const base = `${topicPrefix()}/${key}`
  return [`${base}/visualization`, `${base}/connection`]
}

const state = ref('idle')  // 'idle' | 'connecting' | 'open' | 'closed' | 'error' | 'disabled'
const lastError = ref(null)
const connectedAt = ref(null)
const lastPoseAt = ref(null)   // когда пришла последняя поза — для индикатора «живые позы» в шапке
let client = null
// manufacturer/serialNumber → id робота. Источник правды для подписок: при реконнекте переподписываемся по ней.
const subscriptions = new Map()

// visualization может идти с высокой частотой — копим последнее значение
// и применяем к стору раз в кадр.
const pendingPose = new Map()
// Диагностика читает только последний кадр выбранного робота по своему таймеру.
const samples = new Map()
export function latestVisualization(id, now = Date.now()) {
  const sample = samples.get(id)
  if (!sample || sample.track !== useRobotsStore().byId.get(id)?.track) return null
  return { ...sample, fresh: now - sample.at < MQTT_PRIORITY_MS }
}
let rafId = null

function flushPoses() {
  rafId = null
  const store = useRobotsStore()
  let latest = lastPoseAt.value
  for (const [robotId, pose] of pendingPose) {
    if (!store.applyTelemetry(robotId, pose)) continue
    latest = Math.max(latest ?? 0, pose.receivedAt)
  }
  lastPoseAt.value = latest
  pendingPose.clear()
}

function schedulePose(robotId, pose) {
  pendingPose.set(robotId, pose)
  if (rafId == null) rafId = requestAnimationFrame(flushPoses)
}

function handleMessage(topic, payload, packet) {
  // {interface}/{version}/{manufacturer}/{serialNumber}/{subtopic}
  const parts = topic.split('/')
  if (parts.length !== 5) return
  const robotId = subscriptions.get(`${parts[2]}/${parts[3]}`)
  if (!robotId) return
  const robot = useRobotsStore().byId.get(robotId)
  if (!robot || robotKey(robot) !== `${parts[2]}/${parts[3]}`) return

  let msg
  try { msg = JSON.parse(payload.toString()) } catch { return }

  if (parts[4] === 'visualization') {
    if (packet?.retain) return
    const p = msg?.mobileRobotPosition
    const v = msg?.velocity
    if (robot.connection !== 'ONLINE' || (p && p.mapId !== robot.mapId)) return
    const track = robot.track
    const previous = samples.get(robotId)
    const timestamp = Date.parse(msg?.timestamp)
    const last = previous?.track === track ? previous?.timestamp : undefined
    if (timestamp < last || timestamp < Date.parse(robot.createdAt)) return
    const linear = Number.isFinite(v?.vx) || Number.isFinite(v?.vy)
    const valid = [v?.vx, v?.vy].every(n => n === undefined || Number.isFinite(n))
    if (p || v) samples.set(robotId, {
      at: Date.now(), mapId: p?.mapId, track, timestamp: Number.isFinite(timestamp) ? timestamp : last,
      speed: linear && valid ? Math.hypot(v.vx ?? 0, v.vy ?? 0) : null,
      omega: Number.isFinite(v?.omega) ? v.omega : null,
    })
    if (!p || ![p.x, p.y, p.theta].every(Number.isFinite)) return
    if (typeof p.mapId !== 'string' || !p.mapId) return
    schedulePose(robotId, {
      track,
      receivedAt: Date.now(),
      x: p.x,
      y: p.y,
      theta: p.theta,
      mapId: p.mapId,
      positionInitialized: typeof p.localized === 'boolean' ? p.localized : undefined,
      path: robotPathOf(msg),   // путь, который робот рассчитал сам (VDA 6.7: plannedPath, intermediatePath)
    })
  } else if (parts[4] === 'connection') {
    // Не ONLINE → сразу offline, не дожидаясь опроса. Обратно в online — только по данным fms (опрос).
    const connection = msg?.connectionState
    if (connection && connection !== 'ONLINE') {
      samples.delete(robotId)
      pendingPose.delete(robotId)
      useRobotsStore().applyTelemetry(robotId, {
        connection,
        availability: { state: 'OFFLINE', reasons: [{ code: 'NO_CONNECTION', message: `connection: ${connection}` }] },
      })
    }
  }
}

function doSubscribe(key) {
  if (!client?.connected) return  // подпишемся в on('connect')
  client.subscribe(topicsFor(key), { qos: 0 }, (err) => {
    if (err) lastError.value = `subscribe ${key}: ${err.message}`
  })
}

function doUnsubscribe(key) {
  if (!client?.connected) return
  client.unsubscribe(topicsFor(key))
}

export function connect() {
  const { mqttUrl } = connections()
  if (getMockMode() || !mqttUrl || !String(mqttUrl).trim()) { state.value = 'disabled'; return }
  if (client) return

  state.value = 'connecting'
  try {
    client = mqtt.connect(String(mqttUrl).trim(), {
      ...brokerOptions(mqttUrl),
      clientId: `fleet-ui-${Math.random().toString(16).slice(2, 10)}`,
      clean: true,
      reconnectPeriod: 2000,
      connectTimeout: 10000,
    })
  } catch {
    state.value = 'error'
    lastError.value = 'Invalid broker configuration'
    return
  }

  client.on('connect', () => {
    connectedAt.value = Date.now()
    lastPoseAt.value = null
    state.value = 'open'
    lastError.value = null
    // clean session: после каждого (пере)подключения подписки надо восстановить
    for (const key of subscriptions.keys()) doSubscribe(key)
  })
  client.on('message', handleMessage)
  client.on('error', (e) => { state.value = 'error'; lastError.value = e.message })
  client.on('close', () => {
    clearFrames()
    if (state.value !== 'idle') state.value = 'closed'
  })
}

function clearFrames() {
  connectedAt.value = null
  samples.clear()
  if (rafId != null) { cancelAnimationFrame(rafId); rafId = null }
  pendingPose.clear()
}

export function disconnect() {
  state.value = 'idle'
  clearFrames()
  lastPoseAt.value = null
  if (client) { client.end(true); client = null }
}

// Подписаться на робота ({ id, manufacturer, serialNumber }) — после регистрации и по списку из опроса
export function subscribeRobot(robot) {
  if (!robot?.manufacturer || !robot?.serialNumber) return
  const key = robotKey(robot)
  if (subscriptions.get(key) === robot.id) return
  subscriptions.set(key, robot.id)
  doSubscribe(key)
}

// Отписаться от робота по id — после удаления
export function unsubscribeRobot(robotId) {
  for (const [key, id] of subscriptions) {
    if (id !== robotId) continue
    doUnsubscribe(key)
    subscriptions.delete(key)
  }
  pendingPose.delete(robotId)
  samples.delete(robotId)
}

// Подписки = список роботов из опроса: новых подписать, тех, кого в списке нет, отписать
export function syncRobots(robots) {
  const keys = new Map(robots.map(r => [r.id, robotKey(r)]))
  for (const [key, id] of subscriptions) {
    if (keys.get(id) !== key) unsubscribeRobot(id)
  }
  for (const r of robots) subscribeRobot(r)
}

export function useRobotMqtt() {
  return {
    state: readonly(state),
    lastError: readonly(lastError),
    connectedAt: readonly(connectedAt),
    lastPoseAt: readonly(lastPoseAt),
    topicPrefix,
    connect,
    disconnect,
    subscribeRobot,
    unsubscribeRobot,
    syncRobots,
  }
}
