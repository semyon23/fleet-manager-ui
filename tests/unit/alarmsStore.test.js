import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { alarms as api } from '../../src/api'
import * as mockAlarms from '../../src/api/mocks/alarms.mock'
import { useAlarmsStore } from '../../src/stores/alarms'
import { useRobotsStore } from '../../src/stores/robots'

vi.mock('../../src/api', () => ({ alarms: { listAlarms: vi.fn(), ackAlarm: vi.fn() } }))

const page = (items, nextCursor = null) => ({ items, nextCursor })
const alarm = (id, robotId, fields = {}) => ({
  id, robotId, active: true, createdAt: '2026-11-22T20:00:00Z', acknowledgedAt: null, ...fields,
})
const robot = (id, registrationId) => ({ id, registrationId, createdAt: '2026-11-01T10:00:00Z' })

describe('active robot alarms', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('counts unique robot IDs across active pages, including acknowledged alarms', async () => {
    useRobotsStore().mergeRobots([robot('r1'), robot('r2'), robot('cleared')])
    const cleared = alarm('a', 'cleared', { active: false })
    const active = [alarm('b', 'r1'), alarm('c', 'r1'), alarm('d', null)]
    const acked = alarm('e', 'r2', { acknowledgedAt: '2026-11-22T20:45:00Z' })
    api.listAlarms.mockImplementation(({ acknowledged, before }) => {
      if (acknowledged) return page([cleared, active[0]])
      if (before === 'page2') return page([acked])
      return page(active, 'page2')
    })
    const store = useAlarmsStore()
    expect(store.hasLoaded).toBe(false)
    await store.refresh()
    expect(store.hasLoaded).toBe(true)
    expect([...store.activeByRobot.keys()]).toEqual(['r1', 'r2'])
    expect(store.activeByRobot.get('r1').items).toHaveLength(2)
    expect(store.activeByRobot.get('r2').unacknowledged).toBe(0)
    expect(store.open).toHaveLength(5)
    expect(store.open).toContainEqual(cleared)
  })

  it('keeps the last complete result when a later page fails or repeats its cursor', async () => {
    useRobotsStore().mergeRobots([robot('known'), robot('partial')])
    const store = useAlarmsStore()
    api.listAlarms.mockRejectedValue(new Error('Unavailable'))
    await store.refresh()
    expect(store.hasLoaded).toBe(false)
    expect(store.error).toBe('Unavailable')

    api.listAlarms.mockImplementation(({ active }) => page(active ? [alarm('a', 'known')] : []))
    await store.refresh()
    expect(store.error).toBeNull()
    expect(store.staleAt(store.checkedAt + 9999)).toBe(false)
    expect(store.staleAt(store.checkedAt + 10000)).toBe(true)
    const previous = store.activeByRobot
    expect(previous.has('known')).toBe(true)
    api.listAlarms.mockImplementation(({ acknowledged, before }) => {
      if (acknowledged) return page([])
      if (before) throw new Error('Unavailable')
      return page([alarm('b', 'partial')], 'next')
    })
    await store.refresh()
    expect(store.hasLoaded).toBe(true)
    expect(store.activeByRobot).toBe(previous)
    expect(store.error).toBe('Unavailable')
    expect(store.staleAt(store.checkedAt)).toBe(true)

    api.listAlarms.mockImplementation(({ active }) => active ? page([], 'same') : page([]))
    await store.refresh()
    expect(store.error).toMatch(/cursor/i)
    expect(store.activeByRobot).toBe(previous)
  })

  it('applies an acknowledgement immediately and ignores older in-flight data', async () => {
    useRobotsStore().mergeRobots([robot('r1')])
    const store = useAlarmsStore()
    const original = alarm('a', 'r1')
    api.listAlarms.mockResolvedValue(page([original]))
    await store.refresh()

    let finishOldPage
    const started = new Promise((start) => {
      api.listAlarms.mockImplementation(({ active }) => {
        if (!active) return page([original])
        return new Promise((resolve) => { finishOldPage = resolve; start() })
      })
    })
    const pending = store.refresh()
    await started
    const acknowledged = { ...original, acknowledgedAt: '2026-11-22T21:00:00Z' }
    api.ackAlarm.mockResolvedValue(acknowledged)
    await store.ack(original.id)
    expect(store.open).toEqual([acknowledged])
    expect(store.activeByRobot.get('r1')).toMatchObject({ primary: acknowledged, unacknowledged: 0 })
    finishOldPage(page([original]))
    await pending
    expect(store.open).toEqual([acknowledged])
    expect(store.badge).toBeNull()
  })

  it('keeps late alarm pages and acknowledgements with the original registration', async () => {
    const fleet = useRobotsStore()
    const store = useAlarmsStore()
    const old = alarm('a', 'r1')
    fleet.mergeRobots([robot('r1', 'old')])
    api.listAlarms.mockResolvedValue(page([old]))
    const pending = store.refresh()
    fleet.mergeRobots([robot('r1', 'new')])
    await pending
    expect(store.activeByRobot.size).toBe(0)
    api.ackAlarm.mockResolvedValue({ ...old, acknowledgedAt: '2026-11-22T21:00:00Z' })
    await store.ack(old.id)
    expect(store.activeByRobot.size).toBe(0)
    expect(store.open).toHaveLength(1)
    const current = alarm('b', 'r1')
    api.listAlarms.mockResolvedValue(page([old, current]))
    await store.refresh()
    expect(store.activeByRobot.get('r1').items).toEqual([current])
  })

  it('keeps new alarms when the fleet poll sees a newer registration after the alarm poll', async () => {
    const fleet = useRobotsStore()
    const store = useAlarmsStore()
    const old = robot('r1', 'old')
    const replacement = { ...old, registrationId: 'new', createdAt: '2026-11-22T20:01:00Z' }
    const prior = alarm('a', 'r1')
    const simultaneous = alarm('b', 'r1', { createdAt: replacement.createdAt })
    const recent = alarm('c', 'r1', { createdAt: '2026-11-22T20:01:01Z', severity: 'CRITICAL' })
    fleet.mergeRobots([old])
    api.listAlarms.mockResolvedValue(page([prior, simultaneous, recent]))
    await store.refresh()
    fleet.mergeRobots([replacement])
    expect(store.activeByRobot.get('r1').items).toEqual([recent])
    await store.refresh()
    expect(store.activeByRobot.get('r1').items).toEqual([recent])
  })

  it('binds an early alarm on the first fleet snapshot and keeps it off a replacement robot', async () => {
    const fleet = useRobotsStore()
    const store = useAlarmsStore()
    api.listAlarms.mockResolvedValue(page([alarm('a', 'r1')]))
    await store.refresh()
    expect(store.activeByRobot.size).toBe(0)
    fleet.mergeRobots([robot('r1', 'original')])
    const summary = store.activeByRobot
    expect(summary.has('r1')).toBe(true)
    fleet.applyTelemetry('r1', { x: 2, y: 3 })
    expect(store.activeByRobot).toBe(summary)
    fleet.removeRobot('r1', fleet.byId.get('r1'))
    fleet.addRobot(robot('r1', 'replacement'))
    await store.refresh()
    expect(store.activeByRobot.size).toBe(0)
  })

  it('continues a mock page after its last alarm has cleared', () => {
    const filter = { robotId: 'mock-pagination', active: 'true', limit: 1 }
    const firstRaised = mockAlarms.raiseAlarm(filter)
    const secondRaised = mockAlarms.raiseAlarm(filter)
    const firstPage = mockAlarms.listAlarms(filter)
    mockAlarms.clearAlarm(firstPage.items[0].id)
    const secondPage = mockAlarms.listAlarms({ ...filter, before: firstPage.nextCursor })
    expect(firstPage.nextCursor).toBeTruthy()
    expect(secondPage.nextCursor).toBeNull()
    expect([firstPage.items[0].id, secondPage.items[0].id].sort()).toEqual([firstRaised.id, secondRaised.id].sort())
  })

  it('keeps the original registration after clearing and disables ambiguous history links', async () => {
    const fleet = useRobotsStore()
    const store = useAlarmsStore()
    const open = alarm('a', 'r1')
    const cleared = { ...open, active: false }
    fleet.mergeRobots([robot('r1', 'original')])
    api.listAlarms.mockResolvedValue(page([open]))
    await store.refresh()
    api.listAlarms.mockResolvedValue(page([cleared]))
    await store.refresh()
    expect(store.hasCurrentRobot(cleared)).toBe(true)
    fleet.mergeRobots([robot('r1', 'replacement')])
    await store.refresh()
    expect(store.hasCurrentRobot(cleared)).toBe(false)
    const closed = { ...cleared, acknowledgedAt: '2026-11-22T21:00:00Z' }
    api.ackAlarm.mockResolvedValue(closed)
    await store.ack(open.id)
    expect(store.hasCurrentRobot(closed)).toBe(false)
    expect(store.hasCurrentRobot({ ...closed, registrationId: 'replacement' })).toBe(true)
  })

  it('keeps an explicit owner when a later alarm response omits the registration', async () => {
    const fleet = useRobotsStore()
    const store = useAlarmsStore()
    fleet.mergeRobots([robot('r1', 'current')])
    const old = alarm('a', 'r1', { registrationId: 'original' })
    api.listAlarms.mockResolvedValue(page([old]))
    await store.refresh()
    const cleared = alarm('a', 'r1', { active: false })
    api.listAlarms.mockResolvedValue(page([cleared]))
    await store.refresh()
    expect(store.hasCurrentRobot(cleared)).toBe(false)
  })
})

describe('operator acknowledgements', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('counts cleared, unacknowledged alarms past page 1 without duplicating active ones', async () => {
    useRobotsStore().mergeRobots([robot('r1'), robot('r2')])
    const active = alarm('a', 'r1', { severity: 'ERROR' })
    const older = alarm('b', 'r2', { active: false, severity: 'CRITICAL' })
    api.listAlarms.mockImplementation(({ acknowledged, before }) => {
      if (!acknowledged) return page([active])
      return before ? page([older]) : page([active], 'cursor')
    })
    const store = useAlarmsStore()
    await store.refresh()
    expect(store.badge).toMatchObject({ count: 2, severity: 'CRITICAL' })
    expect([...store.activeByRobot.keys()]).toEqual(['r1'])
    api.listAlarms.mockImplementation(({ acknowledged }) => acknowledged ? page([], 'again') : page([]))
    await store.refresh()
    expect(store.error).toMatch(/cursor/i)
    expect(store.badge.count).toBe(2)
  })

  it('limits concurrent requests, retains failed alarms and applies each successful response once', async () => {
    const alarms = Array.from({ length: 10 }, (_, i) => alarm(String(i), 'r1', { active: i !== 0 }))
    api.listAlarms.mockResolvedValue(page(alarms))
    const store = useAlarmsStore()
    await store.refresh()
    let active = 0
    let peak = 0
    api.ackAlarm.mockImplementation(async id => {
      peak = Math.max(peak, ++active)
      await Promise.resolve()
      active--
      if (id === '2') throw new Error('Rejected')
      return { ...alarms[Number(id)], acknowledgedAt: '2026-12-26T14:00:00Z' }
    })
    const batch = store.ackMany([...alarms.map(a => a.id), '1'])
    await expect(store.ack('1')).rejects.toThrow('in progress')
    const result = await batch
    expect(peak).toBeLessThanOrEqual(4)
    expect(api.ackAlarm).toHaveBeenCalledTimes(10)
    expect(result.failed.map(f => f.id)).toEqual(['2'])
    expect(store.open).toHaveLength(9)
    expect(store.open.find(a => a.id === '1')).toMatchObject({ active: true, acknowledgedAt: expect.any(String) })
    expect(store.badge.count).toBe(1)
  })
})

it('stops event polling in a hidden tab and refreshes immediately on return', async () => {
  const { startEventPolling, eventSeconds } = await import('../../src/composables/useEventPolling')
  const { nextTick } = await import('vue')
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  vi.stubGlobal('document', doc)
  vi.useFakeTimers()
  const refresh = vi.fn()
  const stop = startEventPolling(refresh)
  const previous = eventSeconds.value
  try {
    expect(refresh).toHaveBeenCalledTimes(1)
    doc.visibilityState = 'hidden'
    doc.dispatchEvent(new Event('visibilitychange'))
    vi.advanceTimersByTime(60000)
    expect(refresh).toHaveBeenCalledTimes(1)
    doc.visibilityState = 'visible'
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(refresh).toHaveBeenCalledTimes(2)
    eventSeconds.value = 2
    await nextTick()
    vi.advanceTimersByTime(2000)
    expect(refresh).toHaveBeenCalledTimes(4)
  } finally {
    stop()
    eventSeconds.value = previous
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
