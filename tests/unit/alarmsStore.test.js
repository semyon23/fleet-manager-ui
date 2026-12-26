import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { alarms as api } from '../../src/api'
import * as mockAlarms from '../../src/api/mocks/alarms.mock'
import { useAlarmsStore } from '../../src/stores/alarms'

vi.mock('../../src/api', () => ({ alarms: { listAlarms: vi.fn(), ackAlarm: vi.fn() } }))

const page = (items, nextCursor = null) => ({ items, nextCursor })
const alarm = (id, robotId, fields = {}) => ({ id, robotId, active: true, acknowledgedAt: null, ...fields })

describe('active robot alarms', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('counts unique robot IDs across active pages, including acknowledged alarms', async () => {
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
    expect(store.activeRobotIds).toEqual(new Set(['r1', 'r2']))
    expect(store.open).toHaveLength(5)
    expect(store.open).toContainEqual(cleared)
  })

  it('keeps the last complete result when a later page fails or repeats its cursor', async () => {
    const store = useAlarmsStore()
    api.listAlarms.mockRejectedValue(new Error('Unavailable'))
    await store.refresh()
    expect(store.hasLoaded).toBe(false)
    expect(store.error).toBe('Unavailable')

    api.listAlarms.mockImplementation(({ active }) => page(active ? [alarm('a', 'known')] : []))
    await store.refresh()
    expect(store.error).toBeNull()
    const previous = store.activeRobotIds
    api.listAlarms.mockImplementation(({ acknowledged, before }) => {
      if (acknowledged) return page([])
      if (before) throw new Error('Unavailable')
      return page([alarm('b', 'partial')], 'next')
    })
    await store.refresh()
    expect(store.hasLoaded).toBe(true)
    expect(store.activeRobotIds).toBe(previous)
    expect(store.error).toBe('Unavailable')

    api.listAlarms.mockImplementation(({ active }) => active ? page([], 'same') : page([]))
    await store.refresh()
    expect(store.error).toMatch(/cursor/i)
    expect(store.activeRobotIds).toBe(previous)
  })

  it('applies an acknowledgement immediately and ignores older in-flight data', async () => {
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
    expect(store.activeRobotIds).toEqual(new Set(['r1']))
    finishOldPage(page([original]))
    await pending
    expect(store.open).toEqual([acknowledged])
    expect(store.badge).toBeNull()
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
})

describe('operator acknowledgements', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  it('counts cleared, unacknowledged alarms past page 1 without duplicating active ones', async () => {
    const active = alarm('a', 'r1', { severity: 'ERROR' })
    const older = alarm('b', 'r2', { active: false, severity: 'CRITICAL' })
    api.listAlarms.mockImplementation(({ acknowledged, before }) => {
      if (!acknowledged) return page([active])
      return before ? page([older]) : page([active], 'cursor')
    })
    const store = useAlarmsStore()
    await store.refresh()
    expect(store.badge).toMatchObject({ count: 2, severity: 'CRITICAL' })
    expect(store.activeRobotIds).toEqual(new Set(['r1']))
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
