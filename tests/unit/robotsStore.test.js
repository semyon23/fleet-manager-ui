import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useRobotsStore } from '../../src/stores/robots'
import { stateIsFresh } from '../../src/lib/livePositions'

const fromRest = (x) => ({ id: 'amr-01', x, y: 0, theta: 0, mapId: 'map_1', availability: { state: 'BUSY', reasons: [] } })

describe('robots store — pose from MQTT is not overwritten by the older REST pose', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.useFakeTimers() })
  afterEach(() => vi.useRealTimers())

  it('fresh MQTT pose stays, the rest of the robot comes from REST', () => {
    const store = useRobotsStore()
    store.mergeRobots([fromRest(1)])
    store.applyTelemetry('amr-01', { x: 5, y: 2, theta: 1, mapId: 'map_1', positionInitialized: false })
    store.mergeRobots([{ ...fromRest(4), positionInitialized: true, availability: { state: 'IDLE', reasons: [] } }])
    expect(store.robots[0]).toMatchObject({ x: 5, y: 2, theta: 1, positionInitialized: false })
    expect(store.robots[0].availability.state).toBe('IDLE')
  })

  it('no MQTT for 3 s — the REST pose wins (broker down)', () => {
    const store = useRobotsStore()
    store.mergeRobots([fromRest(1)])
    store.applyTelemetry('amr-01', { x: 5, y: 2, theta: 1, mapId: 'map_1' })
    vi.advanceTimersByTime(3500)
    store.mergeRobots([fromRest(7)])
    expect(store.robots[0].x).toBe(7)
  })

  it('connection-only patches do not freeze the pose', () => {
    const store = useRobotsStore()
    store.mergeRobots([fromRest(1)])
    store.applyTelemetry('amr-01', { connection: 'OFFLINE' })
    store.mergeRobots([fromRest(2)])
    expect(store.robots[0].x).toBe(2)
  })

  it('changes the frame only on REST and never carries an MQTT path to another map or registration', () => {
    const store = useRobotsStore()
    const r = { ...fromRest(1), createdAt: 'original', connection: 'ONLINE' }
    store.mergeRobots([r])
    const pose = { x: 8, mapId: r.mapId, path: { planned: [1, 2] }, track: store.robots[0].track }
    expect(store.applyTelemetry(r.id, pose)).toBe(true)
    store.mergeRobots([{ ...r, mapId: 'B', x: 2 }])
    expect(store.applyTelemetry(r.id, { ...pose, track: undefined })).toBe(false)
    expect(store.robots[0]).toMatchObject({ mapId: 'B', x: 2 })
    expect(store.robots[0].path).toBeUndefined()
    store.mergeRobots([r])
    expect(store.applyTelemetry(r.id, pose)).toBe(false)
    const active = { ...pose, track: store.robots[0].track }
    store.mergeRobots([{ ...r, createdAt: 'new' }])
    expect(store.applyTelemetry(r.id, active)).toBe(false)
    expect(store.robots[0].x).toBe(1)
  })

  it('discards the MQTT pose and path when only the registration ID changes', () => {
    const store = useRobotsStore()
    const r = { ...fromRest(1), registrationId: 'reg-1' }
    store.mergeRobots([r])
    const pose = { x: 8, path: { planned: [1, 2] }, track: store.robots[0].track }
    expect(store.applyTelemetry(r.id, pose)).toBe(true)
    store.mergeRobots([{ ...r, registrationId: 'reg-2' }])
    expect(store.applyTelemetry(r.id, pose)).toBe(false)
    expect(store.robots[0].path).toBeUndefined()
    expect(store.robots[0].x).toBe(1)
  })

  it('requires a newer State after a robot connection break even with fresh visualization', () => {
    const store = useRobotsStore()
    const r = { ...fromRest(1), connection: 'ONLINE', lastStateAt: new Date().toISOString() }
    store.mergeRobots([r])
    store.applyTelemetry(r.id, { connection: 'CONNECTION_BROKEN' })
    store.mergeRobots([r])
    store.applyTelemetry(r.id, { x: 5 })
    expect(stateIsFresh(store.robots[0], Date.now(), 5)).toBe(false)
    vi.advanceTimersByTime(1000)
    store.mergeRobots([{ ...r, lastStateAt: new Date().toISOString() }])
    expect(stateIsFresh(store.robots[0], Date.now(), 5)).toBe(true)
  })

  it('keeps the last point until REST advances, without transferring it to another registration', () => {
    const store = useRobotsStore()
    const first = { ...fromRest(1), positionInitialized: true, lastStateAt: new Date().toISOString() }
    store.mergeRobots([first])
    vi.advanceTimersByTime(500)
    const receivedAt = Date.now()
    store.applyTelemetry(first.id, { x: 5, receivedAt })
    vi.advanceTimersByTime(4000)
    store.mergeRobots([first])
    expect(store.robots[0]).toMatchObject({ x: 5, poseSource: 'MQTT', mqttPoseAt: receivedAt })
    store.mergeRobots([{ ...first, x: 6, lastStateAt: new Date().toISOString() }])
    expect(store.robots[0]).toMatchObject({ x: 6, mqttPoseAt: receivedAt })
    expect(store.robots[0].poseSource).toBeUndefined()
    store.applyTelemetry(first.id, { x: 7 })
    store.mergeRobots([{ ...first, serialNumber: 'different' }])
    expect(store.robots[0].x).toBe(1)
    expect(store.robots[0].mqttPoseAt).toBeUndefined()
  })
})

vi.mock('../../src/api', () => ({ robots: { listRobots: vi.fn(async () => []) } }))
vi.mock('../../src/composables/useRobotMqtt', () => ({ syncRobots: vi.fn() }))

describe('Fleet polling interval', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.clearAllMocks()
  })
  afterEach(() => {
    useRobotsStore().stopPolling()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('reschedules one timer, skips hidden tabs and refreshes on return', async () => {
    const { robots } = await import('../../src/api')
    const tab = new EventTarget()
    vi.stubGlobal('document', tab)
    const store = useRobotsStore()
    expect(store.pollSeconds).toBe(5)
    store.startPolling()
    await vi.advanceTimersByTimeAsync(5000)
    expect(robots.listRobots).toHaveBeenCalledTimes(2)
    store.setPollSeconds(2)
    store.setPollSeconds(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(robots.listRobots).toHaveBeenCalledTimes(4)
    tab.hidden = true
    tab.dispatchEvent(new Event('visibilitychange'))
    store.setPollSeconds(1)
    await vi.advanceTimersByTimeAsync(5000)
    expect(robots.listRobots).toHaveBeenCalledTimes(4)
    tab.hidden = false
    tab.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(robots.listRobots).toHaveBeenCalledTimes(6)
    store.stopPolling()
    tab.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(robots.listRobots).toHaveBeenCalledTimes(6)
  })

  it('does not overlap slow requests', async () => {
    const { robots } = await import('../../src/api')
    let finish
    robots.listRobots.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const store = useRobotsStore()
    store.startPolling()
    store.setPollSeconds(1)
    await vi.advanceTimersByTimeAsync(3000)
    expect(robots.listRobots).toHaveBeenCalledTimes(1)
    finish([])
    await vi.advanceTimersByTimeAsync(1000)
    expect(robots.listRobots).toHaveBeenCalledTimes(2)
  })

  it('does not use a successful poll of the same State as recovery after REST loss', async () => {
    const { robots } = await import('../../src/api')
    const store = useRobotsStore()
    const r = { ...fromRest(1), connection: 'ONLINE', lastStateAt: new Date().toISOString() }
    store.mergeRobots([r])
    robots.listRobots.mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce([r])
    await store.pollOnce()
    expect(store.lastPollError).toBe('timeout')
    await store.pollOnce()
    expect(store.lastPollError).toBeNull()
    expect(stateIsFresh(store.robots[0], Date.now(), 5)).toBe(false)
    vi.advanceTimersByTime(100)
    robots.listRobots.mockResolvedValueOnce([{ ...r, lastStateAt: new Date().toISOString() }])
    await store.pollOnce()
    expect(stateIsFresh(store.robots[0], Date.now(), 5)).toBe(true)
  })
})
