// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { effectScope } from 'vue'
import { usePositionStatus } from '../../src/composables/usePositionStatus'

// Брокер подменён: клиент запоминает подписки и отдаёт сообщения, которые «пришли» из теста
const fake = vi.hoisted(() => ({ client: null }))
vi.mock('mqtt', () => ({
  default: {
    connect: () => {
      const handlers = {}
      fake.client = {
        connected: true,
        subscribed: new Set(),
        on: (event, cb) => { handlers[event] = cb },
        subscribe(topics) { topics.forEach((t) => this.subscribed.add(t)) },
        unsubscribe(topics) { topics.forEach((t) => this.subscribed.delete(t)) },
        end() {},
        emit: (event, ...args) => handlers[event]?.(...args),
      }
      return fake.client
    },
  },
}))

const mqttModule = await import('../../src/composables/useRobotMqtt')
const { useRobotsStore } = await import('../../src/stores/robots')

const robot = { id: 'amr-01', manufacturer: 'ktc', serialNumber: 'amr1', x: 0, y: 0, theta: 0, mapId: null,
  connection: 'ONLINE', availability: { state: 'IDLE', reasons: [] } }

function publish(topic, message) {
  fake.client.emit('message', topic, Buffer.from(JSON.stringify(message)))
}

describe('useRobotMqtt — VDA 5050 v3 topics by serialNumber', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.setItem('fm.api.useMocks', '0')
    window.__FLEET_CONFIG__ = { mqttUrl: 'ws://broker:9001' }
    globalThis.requestAnimationFrame = (cb) => { cb(); return 1 }
    mqttModule.disconnect()
    mqttModule.unsubscribeRobot('amr-01')
    mqttModule.connect()
    fake.client.emit('connect')
    useRobotsStore().robots.push({ ...robot })
  })

  it('subscribes to amr/v3/<manufacturer>/<serialNumber> topics', () => {
    mqttModule.subscribeRobot(robot)
    expect([...fake.client.subscribed].sort()).toEqual([
      'amr/v3/ktc/amr1/connection',
      'amr/v3/ktc/amr1/visualization',
    ])
  })

  it('applies mobileRobotPosition to the robot with that id', () => {
    useRobotsStore().robots[0].mapId = 'map_1'
    mqttModule.subscribeRobot(robot)
    publish('amr/v3/ktc/amr1/visualization', { mobileRobotPosition: { x: 1.5, y: -2, theta: 0.3, mapId: 'map_1', localized: true } })
    const stored = useRobotsStore().robots[0]
    expect([stored.x, stored.y, stored.theta, stored.mapId]).toEqual([1.5, -2, 0.3, 'map_1'])
    expect(stored.positionInitialized).toBe(true)
  })

  it('keeps the previous pose when a visualization is missing a coordinate', () => {
    const stored = useRobotsStore()
    stored.robots[0].x = 4
    stored.robots[0].mapId = 'map_1'
    mqttModule.subscribeRobot(robot)
    publish('amr/v3/ktc/amr1/visualization', { mobileRobotPosition: { y: 6, theta: 0, mapId: 'map_1', localized: true } })
    expect(stored.robots[0]).toMatchObject({ x: 4, mapId: 'map_1' })
  })

  it('connection not ONLINE makes the robot offline at once', () => {
    mqttModule.subscribeRobot(robot)
    publish('amr/v3/ktc/amr1/connection', { connectionState: 'CONNECTION_BROKEN' })
    const stored = useRobotsStore().robots[0]
    expect(stored.connection).toBe('CONNECTION_BROKEN')
    expect(stored.availability.state).toBe('OFFLINE')
  })

  it('discards a queued frame on broker loss before reconnecting', () => {
    useRobotsStore().robots[0].mapId = 'w'
    mqttModule.subscribeRobot(robot)
    let flush
    globalThis.requestAnimationFrame = cb => { flush = cb; return 2 }
    publish('amr/v3/ktc/amr1/visualization', { mobileRobotPosition: { x: 8, y: 1, theta: 0, mapId: 'w' } })
    fake.client.emit('close')
    fake.client.emit('connect')
    flush()
    expect(useRobotsStore().robots[0].x).toBe(0)
    expect(mqttModule.useRobotMqtt().lastPoseAt.value).toBeNull()
  })

  it('ignores robots it is not subscribed to', () => {
    publish('amr/v3/ktc/amr1/visualization', { mobileRobotPosition: { x: 9, y: 9, theta: 0, mapId: 'm' } })
    expect(useRobotsStore().robots[0].x).toBe(0)
  })

  it('drops reordered and wrong-map frames and clears a queued sample on re-registration', () => {
    const store = useRobotsStore()
    const current = { ...robot, mapId: 'A', createdAt: '2026-01-01T10:00:00Z' }
    store.mergeRobots([current])
    mqttModule.syncRobots([current])
    let flush
    globalThis.requestAnimationFrame = cb => { flush = cb; return 3 }
    const send = (mapId, second) => publish('amr/v3/ktc/amr1/visualization', {
      timestamp: '2026-01-01T10:00:0' + second + 'Z', mobileRobotPosition: { x: second, y: 1, theta: 0, mapId },
    })
    send('A', 3)
    send('A', 2)
    send('B', 4)
    flush()
    expect(store.robots[0]).toMatchObject({ mapId: 'A', x: 3 })
    send('A', 6)
    store.mergeRobots([{ ...current, createdAt: '2026-01-01T10:00:07Z' }])
    flush()
    expect(store.robots[0].x).toBe(0)
    expect(mqttModule.latestVisualization(robot.id)).toBeNull()
    send('A', 5)
    expect(mqttModule.latestVisualization(robot.id)).toBeNull()
  })

  it('syncRobots unsubscribes robots that left the list', () => {
    mqttModule.syncRobots([robot])
    expect(fake.client.subscribed.size).toBe(2)
    mqttModule.syncRobots([])
    expect(fake.client.subscribed.size).toBe(0)
  })

  it('resets a route on a new mission but not the order of poses on the same map', () => {
    const store = useRobotsStore()
    const current = { ...robot, mapId: 'w', mission: 'first' }
    store.mergeRobots([current])
    mqttModule.syncRobots([current])
    const now = Date.now()
    const send = (sec, x) => publish('amr/v3/ktc/amr1/visualization', {
      timestamp: new Date(now - sec * 1000).toISOString(),
      mobileRobotPosition: { x, y: 1, theta: 0, mapId: 'w' },
      intermediatePath: { polyline: [{ x, y: 1 }, { x: 2, y: 0 }] },
    })
    let flush
    globalThis.requestAnimationFrame = cb => { flush = cb; return 3 }
    send(1, 3)
    flush()
    store.mergeRobots([{ ...current, mission: 'next' }])
    send(8, 8)
    flush()
    send(1, 3)
    flush()
    expect(store.robots[0].x).toBe(3)
    expect(store.robots[0].path?.intermediate || []).toEqual([])
    send(0, 5)
    flush()
    expect(store.robots[0].x).toBe(5)
    expect(store.robots[0].path.intermediate).toHaveLength(2)
  })

  it('orders velocity and pose separately and recovers from malformed or future frames', () => {
    const store = useRobotsStore()
    store.mergeRobots([{ ...robot, mapId: 'w' }])
    mqttModule.subscribeRobot(robot)
    const at = seconds => new Date(Date.now() + seconds * 1000).toISOString()
    const pose = { x: 1, y: 2, theta: 0, mapId: 'w' }
    const send = message => publish('amr/v3/ktc/amr1/visualization', message)
    send({ timestamp: at(3600), velocity: { vx: 9 }, mobileRobotPosition: { ...pose, x: 9 } })
    expect(mqttModule.latestVisualization(robot.id)).toBeNull()
    send({ timestamp: 'invalid', velocity: { vx: 8 } })
    expect(mqttModule.latestVisualization(robot.id)).toBeNull()
    send({ timestamp: at(0), velocity: { vx: 2 } })
    send({ timestamp: at(-1), mobileRobotPosition: pose, intermediatePath: { polyline: [null] } })
    expect(store.robots[0]).toMatchObject({ x: 1, poseSource: 'MQTT', path: { intermediate: [] } })
    expect(mqttModule.latestVisualization(robot.id).speed).toBe(2)
  })

  it('topic prefix comes from config', () => {
    window.__FLEET_CONFIG__.mqttInterface = 'uagv'
    window.__FLEET_CONFIG__.mqttVersion = 'v2'
    mqttModule.subscribeRobot(robot)
    expect(fake.client.subscribed.has('uagv/v2/ktc/amr1/visualization')).toBe(true)
  })
})

describe('Robot diagnostics · MQTT speed', () => {
  it('accepts standalone velocity, expires it and clears it on a new pose or disconnect', () => {
    setActivePinia(createPinia())
    useRobotsStore().mergeRobots([{ ...robot, mapId: 'w' }])
    localStorage.setItem('fm.api.useMocks', '0')
    window.__FLEET_CONFIG__ = { mqttUrl: 'ws://broker:9001' }
    mqttModule.disconnect()
    mqttModule.connect()
    mqttModule.subscribeRobot(robot)
    const topic = 'amr/v3/ktc/amr1/visualization'
    const frame = { velocity: { vx: 0.3, vy: -0.4, omega: 0 } }
    publish(topic, frame)
    const sample = mqttModule.latestVisualization(robot.id)
    expect(sample).toMatchObject({ speed: 0.5, omega: 0, fresh: true })
    expect(mqttModule.latestVisualization(robot.id, sample.at + 3000).fresh).toBe(false)
    publish(topic, { mobileRobotPosition: { x: 3, y: 2, theta: 0, mapId: 'w' } })
    expect(mqttModule.latestVisualization(robot.id).speed).toBeNull()
    publish(topic, frame)
    fake.client.emit('close')
    expect(mqttModule.latestVisualization(robot.id)).toBeNull()
    mqttModule.unsubscribeRobot(robot.id)
    mqttModule.disconnect()
  })
})

it('shares one timer for 1000 robots and avoids a fleet scan on each MQTT frame', () => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
  const scope = effectScope()
  try {
    mqttModule.connect()
    fake.client.emit('connect')
    const store = useRobotsStore()
    const lastStateAt = new Date().toISOString()
    store.mergeRobots(Array.from({ length: 1000 }, (_, i) =>
      ({ ...robot, id: String(i), mapId: 'w', positionInitialized: true, lastStateAt })))
    const { counts, staleIds, staleStates } = scope.run(usePositionStatus)
    expect(scope.run(usePositionStatus).counts).toBe(counts)
    expect(vi.getTimerCount()).toBe(1)
    const snapshot = counts.value
    const initial = staleIds.value
    const states = staleStates.value
    expect(states.size).toBe(0)
    expect(snapshot.online).toBe(1000)
    for (let i = 0; i < 500; i++) {
      store.applyTelemetry(String(i), { x: 1 })
      store.applyTelemetry(String(i), { x: 2 })
    }
    expect(counts.value).toBe(snapshot)
    expect(staleStates.value).toBe(states)
    vi.advanceTimersByTime(1000)
    expect(counts.value.live).toBe(500)
    expect(staleIds.value).toBe(initial)
    expect(staleStates.value).toBe(states)
    vi.advanceTimersByTime(9000)
    expect(counts.value.live).toBe(0)
    expect(staleIds.value.size).toBe(1000)
    expect(staleStates.value.size).toBe(1000)
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    scope.stop()
    mqttModule.disconnect()
    vi.useRealTimers()
  }
})
