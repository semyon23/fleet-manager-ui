import { describe, expect, it } from 'vitest'
import { sortAlarms } from '../../src/lib/alarms'
import { sortByAlarmPriority, summarizeActiveAlarms } from '../../src/lib/liveAlarms'

const start = '2026-12-30T12:00:00Z'
const later = '2026-12-30T12:00:15Z'
const fleet = new Map(['R1', 'R2', 'R3'].map(id => [id, { id, createdAt: start, registrationId: id + '-new' }]))
const alarm = (id, fields = {}) => ({
  id, robotId: 'R1', severity: 'WARNING', active: true, createdAt: start, acknowledgedAt: null, ...fields,
})

describe('Live Map alarm priorities', () => {
  it('uses the highest active severity even after ACK and leaves the Events order unchanged', () => {
    const warning = alarm('a', { createdAt: later })
    const stop = alarm('b', { severity: 'CRITICAL', acknowledgedAt: later })
    const summary = summarizeActiveAlarms([warning, stop, warning], fleet).get('R1')
    expect(summary).toEqual({ primary: stop, items: [stop, warning], unacknowledged: 1 })
    expect(sortAlarms([stop, warning])).toEqual([warning, stop])
  })

  it('breaks severity ties by ACK, actual time and a stable ID without reordering the fleet', () => {
    const alerts = [
      alarm('a', { acknowledgedAt: later, createdAt: later }),
      alarm('b', { robotId: 'R2' }),
      alarm('d', { robotId: 'R3', createdAt: '2026-12-30T11:00:10-01:00' }),
      alarm('c', { robotId: 'R3', createdAt: '2026-12-30T12:00:10Z' }),
    ]
    const summaries = summarizeActiveAlarms(alerts, fleet)
    const robots = [...fleet.values()]
    expect(sortByAlarmPriority(robots, summaries).map(r => r.id)).toEqual(['R3', 'R2', 'R1'])
    expect(robots.map(r => r.id)).toEqual(['R1', 'R2', 'R3'])
    expect(summaries.get('R3').primary.id).toBe('c')
  })

  it('excludes cleared, unassigned, deleted and previous-registration alarms', () => {
    const alerts = [
      alarm('cleared', { active: false }), alarm('system', { robotId: null }), alarm('missing', { robotId: 'R4' }),
      alarm('other', { registrationId: 'R1-old' }), alarm('past', { createdAt: '2026-12-30T11:59:59Z' }),
      alarm('current', { registrationId: 'R1-new' }),
    ]
    expect(summarizeActiveAlarms(alerts, fleet).get('R1').items).toEqual([alerts.at(-1)])
    expect(summarizeActiveAlarms(alerts.slice(0, -1), fleet).size).toBe(0)
  })
})
