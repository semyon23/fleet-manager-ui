import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SHIFTS, normalizeShifts, reportPeriod } from '../../src/lib/shifts'
import { batterySummary, breakdown, loadStatistics, robotPerformance, statisticsCsv, summarize, timeSeries } from '../../src/lib/statistics'
import { sortFleet } from '../../src/lib/fleet'

const local = (day, hour, minute = 0) => new Date(2026, 0, day, hour, minute).getTime()
const period = { from: local(2, 6), to: local(2, 10) }
const iso = ms => new Date(ms).toISOString()
const state = (id, missionId, state, robotId = 'R1') => ({
  source: 'MISSION', type: 'STATE', id, at: iso(period.from + id * 60000), robotId, missionId, state,
})
const alarm = { id: 8, at: iso(period.from), source: 'ALARM', type: 'RAISED', alarmId: 'A', robotId: 'R1', code: 'LIFT' }

describe('local work shifts', () => {
  it('uses the previous date before dawn and changes shifts at the exact boundary', () => {
    const current = now => reportPeriod('current', DEFAULT_SHIFTS, null, now)
    expect(current(local(2, 3))).toEqual({ name: 'Shift 3', from: local(1, 22), to: local(2, 3) })
    expect(current(local(2, 6))).toEqual({ name: 'Shift 1', from: local(2, 6), to: local(2, 6) })
    expect(reportPeriod('previous', DEFAULT_SHIFTS, null, local(2, 6))).toEqual({
      name: 'Shift 3', from: local(1, 22), to: local(2, 6),
    })
  })

  it('supports a single daily shift, fractional hours, and year rollover', () => {
    const shifts = [{ name: 'Day', start: '08:30' }]
    expect(reportPeriod('previous', shifts, null, local(2, 5))).toEqual({
      name: 'Day', from: local(0, 8, 30), to: local(1, 8, 30),
    })
  })

  it('sorts starts, rejects duplicates, invalid times, missing names and empty schedules', () => {
    const a = { name: ' A ', start: '07:00' }
    const b = { name: 'B', start: '19:00' }
    expect(normalizeShifts([b, a])).toEqual([{ name: 'A', start: '07:00' }, b])
    for (const list of [[], [a, { ...b, name: 'a' }], [a, { ...b, start: a.start }], [{ ...a, start: '24:00' }], [{ ...a, name: '' }]]) {
      expect(() => normalizeShifts(list)).toThrow()
    }
  })

  it('uses calendar days, an exact rolling day and clips custom end dates to now', () => {
    const range = (name, custom) => reportPeriod(name, DEFAULT_SHIFTS, custom, local(2, 10))
    expect(range('yesterday')).toMatchObject({ from: local(1, 0), to: local(2, 0) })
    expect(range('today')).toMatchObject({ from: local(2, 0), to: local(2, 10) })
    expect(range('last24').from).toBe(local(2, 10) - 86400000)
    expect(range('custom', [local(1, 5), local(2, 11)]).to).toBe(local(2, 10))
    for (const value of [null, [], [2, 1], [1, NaN], [local(3, 0), local(4, 0)]]) {
      expect(() => range('custom', value)).toThrow()
    }
  })
})

describe('journal reports', () => {
  it('loads all pages once, checks robot and time boundaries, de-duplicates overlaps', async () => {
    const finish = state(2, 'A', 'COMPLETED')
    const list = vi.fn().mockResolvedValueOnce({ items: [alarm, finish], nextCursor: '2' })
      .mockResolvedValueOnce({ items: [finish, state(1, 'A', 'RUNNING'), state(0, 'B', 'FAILED'),
        state(-1, 'C', 'COMPLETED'), state(240, 'D', 'FAILED'), state(3, 'E', 'FAILED', 'R2')], nextCursor: null })
    const report = await loadStatistics(list, period, 'R1')
    expect(list.mock.calls[1][0]).toMatchObject({ before: '2', from: iso(period.from), to: iso(period.to), robotId: 'R1' })
    expect(report.counts).toEqual({ COMPLETED: 1, FAILED: 1, CANCELED: 0 })
    expect(report.missions[0].duration).toBe(60000)
    expect(report.alarms).toEqual([alarm])
  })

  it('rejects repeated cursors, does not report a partial result after cancellation', async () => {
    const list = vi.fn().mockResolvedValue({ items: [alarm], nextCursor: '4' })
    await expect(loadStatistics(list, period)).rejects.toThrow('cursor')
    expect(list).toHaveBeenCalledTimes(2)
    await expect(loadStatistics(list, period, null, () => true)).resolves.toBeNull()
    expect(list).toHaveBeenCalledTimes(3)
  })

  it('times known starts only, counts terminal outcomes and raised alarms once', () => {
    const events = [
      state(1, 'A', 'RUNNING'), state(2, 'A', 'PAUSED'), state(3, 'A', 'RUNNING'), state(4, 'A', 'COMPLETED'),
      state(5, 'B', 'COMPLETED'), state(6, 'C', 'FAILED'), state(7, 'D', 'CANCELED', null),
      alarm, { ...alarm, id: 9, type: 'ACKED' }, { ...alarm, id: 10, type: 'CLEARED' },
      { ...state(11, 'E', 'COMPLETED'), type: 'STEP' },
    ]
    const report = summarize(events.reverse(), period)
    expect(report).toMatchObject({ success: 66.7, rate: 0.5, counts: { COMPLETED: 2, FAILED: 1, CANCELED: 1 } })
    expect(report.alarms).toHaveLength(1)
    const rows = robotPerformance(report, [{ id: 'R2' }])
    expect(rows.find(r => r.id === 'R1')).toMatchObject({ current: false, timed: 1, average: 180000, alarms: 1 })
    expect(rows.find(r => r.id === null).canceled).toBe(1)
    expect(sortFleet(rows, 'average', -1)[0].id).toBe('R1')
    expect(summarize([], period).success).toBeNull()
  })

  it('discards starts before reassignment and resumes following an unknown start', () => {
    const report = summarize([state(1, 'A', 'RUNNING'), state(2, 'A', 'QUEUED'), state(3, 'A', 'COMPLETED'),
      state(4, 'B', 'PAUSED'), state(5, 'B', 'RUNNING'), state(6, 'B', 'COMPLETED'),
      state(7, 'C', 'RUNNING'), state(8, 'C', 'COMPLETED', 'R2')], period)
    expect(report.missions.map(m => m.duration)).toEqual([null, null, null])
  })

  it('keeps ID totals without a replacement name or battery in the table and CSV', () => {
    const robot = { id: 'R1', registrationId: 'new', name: 'Replacement', battery: 95,
      createdAt: iso(period.from + 120000), lastStateAt: iso(period.to) }
    const old = state(1, 'A', 'COMPLETED')
    const current = state(3, 'B', 'COMPLETED')
    for (const events of [[old], [old, current], [current, { ...alarm, at: current.at, registrationId: 'old' }]]) {
      const report = summarize(events, period)
      const rows = robotPerformance(report, [robot])
      expect(rows).toMatchObject([{ id: 'R1', name: '', current: false, battery: null, completed: report.counts.COMPLETED }])
      const csv = statisticsCsv('Robots', report, rows)
      expect(csv).not.toContain('Replacement')
      expect(csv).not.toContain('"95"')
    }
    expect(robotPerformance(summarize([current], period), [robot])).toMatchObject([{ current: true, battery: 95 }])
  })

  it('does not time a run across a change of registration', () => {
    const report = summarize([
      { ...state(1, 'A', 'RUNNING'), registrationId: 'old' },
      { ...state(2, 'A', 'COMPLETED'), registrationId: 'new' },
    ], period)
    expect(report.missions[0].duration).toBeNull()
  })

  it('preserves partial hours and empty buckets, switches to days and months', () => {
    const items = [{ at: iso(local(2, 1)) }, { at: iso(local(1, 23, 45)) }]
    const { buckets } = timeSeries(items, { from: local(1, 23, 30), to: local(2, 1, 30) })
    expect(buckets.map(b => b.count)).toEqual([1, 0, 1])
    expect(buckets[0].from).toBe(local(1, 23, 30))
    expect(timeSeries([], { from: local(1, 3), to: local(5, 6) }).unit).toBe('day')
    expect(timeSeries([], { from: local(1, 3), to: local(200, 1) }).unit).toBe('month')
    expect(breakdown([alarm, alarm, {}], a => a.code)).toEqual([{ label: 'LIFT', count: 2 }, { label: 'Unknown', count: 1 }])
  })

  it('exports only filtered rows with the applied interval and literal spreadsheet cells', () => {
    const report = summarize([{ ...state(1, 'A', 'FAILED'), reason: '=2+2' }, state(2, 'B', 'COMPLETED')], period, 'R1')
    const csv = statisticsCsv('Missions', report, [report.missions[1]])
    expect(csv).toContain(iso(period.from))
    expect(csv).toContain("'=2+2")
    expect(csv).not.toContain('COMPLETED')
    expect(statisticsCsv('Overview', report, [])).toContain('"Success (%)","50"')
    expect(statisticsCsv('Robots', report, robotPerformance(report, []))).toContain('"R1"')
    expect(statisticsCsv('Alarms', report, [alarm])).toContain('"LIFT"')
  })

  it('includes the whole fleet and excludes unknown readings from the average', () => {
    const robots = Array.from({ length: 25 }, () => ({ battery: 100, lastStateAt: iso(period.from) }))
    const summary = batterySummary([...robots, { battery: 0 }, { battery: 0, lastStateAt: iso(period.from) }])
    expect(summary.rows.map(r => r.count)).toEqual([1, 0, 0, 0, 25, 1])
    expect(summary.average).toBe(96)
    expect(batterySummary([{ battery: 0 }]).average).toBeNull()
  })
})
