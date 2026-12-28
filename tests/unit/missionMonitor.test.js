import { describe, expect, it } from 'vitest'
import { matchesText } from '../../src/lib/missions'
import { defaultLimits, isSystemMove, missionLinks, monitorMission, phaseTimes, readLimits, robotIssue } from '../../src/lib/missionMonitor'

const now = Date.parse('2026-12-28T15:00:00Z')
const min = 60000
const ago = minutes => new Date(now - minutes * min).toISOString()
const job = {
  id: 'm1', name: 'Supply line', state: 'RUNNING', mapId: 'west', robotId: 'amr1',
  createdAt: ago(20), assignedAt: ago(19), startedAt: ago(17), currentStep: 1,
  steps: [{ nodeId: 'dock' }, { nodeId: 'bay', actions: [{ actionType: 'pick',
    actionParameters: [{ key: 'loadId', value: '0023' }, { key: 'remark', value: 'hidden' }] }] }, { nodeId: 'line3' }],
  stepStates: [{ state: 'COMPLETED' }, { state: 'RUNNING', startedAt: ago(6), actions: [] }],
}
const assigned = { ...job, id: 'm2', state: 'ASSIGNED', createdAt: ago(4), assignedAt: ago(3),
  startedAt: null, currentStep: null, stepStates: [] }
const route = { missionId: 'm1', nextMissionId: 'm2', robotId: 'amr1', mapId: 'west', stepIndex: 1 }
const monitor = (patch, limits = defaultLimits) => monitorMission({ ...job, ...patch }, now, limits)

describe('Mission monitoring', () => {
  it('splits elapsed time by phase and only flags active limits', () => {
    expect(phaseTimes(job, now)).toEqual({ assignment: min, start: 2*min, execution: 17*min, step: 6*min, total: 20*min })
    expect(monitor({})).toMatchObject({ long: true, attention: true, reason: 'Reason unavailable', late: ['execution','step'] })
    expect(monitor({ state: 'PAUSED' })).toMatchObject({ long: false, attention: true, reason: 'Mission paused', late: [] })
    expect(monitor({ state: 'COMPLETED', finishedAt: ago(1) })).toMatchObject({ late: [], times: { execution: 16*min, step: null } })
  })

  it('does not turn a requeue into a fictitious continuous wait', () => {
    const requeued = monitor({ ...assigned, state: 'QUEUED', robotId: null, assignedAt: null, updatedAt: ago(0.01) })
    expect(requeued).toMatchObject({ unassigned: true, waiting: false, late: ['assignment'], times: { assignment: 4*min, start: null } })
    expect(monitor(assigned)).toMatchObject({ waiting: true, attention: false })
    expect(monitor({ ...assigned, assignedAt: ago(3.1) }).late).toEqual(['start'])
  })

  it('keeps missing or inconsistent intervals unknown and supports independent disabled limits', () => {
    expect(monitor({ startedAt: ago(-1), assignedAt: null, stepStates: [] })).toMatchObject({
      long: false, times: { assignment: null, start: null, step: null, execution: null },
    })
    expect(readLimits({ step: -1, assignment: 0, execution: 2.5, start: 'bad' })).toEqual({ ...defaultLimits, assignment: 0 })
    expect(monitor({}, { ...defaultLimits, execution: 0 }).late).toEqual(['step'])
    expect(monitor({}, { ...defaultLimits, execution: 0, step: 0 }).attention).toBe(false)
  })

  it('distinguishes reported traffic waits and running actions from failures', () => {
    const current = { state: 'RUNNING', actions: [{ actionType: 'pick', status: 'RUNNING' }] }
    expect(monitor({ stepStates: [{}, current] }).reason).toBe('Executing pick')
    expect(monitor({ stepStates: [{}, { ...current, waitingForTraffic: true }] }).traffic).toBe(true)
    expect(monitor({ stepStates: [{ waitingForTraffic: true }, current] }).traffic).toBe(false)
    expect(monitor({ state: 'FAILED', error: { message: 'Load missing' } })).toMatchObject({
      attention: true, failed: true, reason: 'Load missing', traffic: false,
    })
  })

  it('only links confirmed next missions of the same robot, step and map', () => {
    const links = missionLinks([job, assigned], [route])
    expect(links.get(job.id)).toEqual({ next: assigned.id })
    expect(links.get(assigned.id)).toEqual({ previous: job.id })
    expect(monitorMission(assigned, now, defaultLimits, '', links.get('m2')).reason).toBe('Waiting for previous mission')
    for (const patch of [{ stepIndex: 2 }, { progressSource: 'last_known' }, { mapId: 'east' }, { nextMissionId: null }]) {
      expect(missionLinks([job, assigned], [{ ...route, ...patch }]).size).toBe(0)
    }
    for (const patch of [{ state: 'QUEUED' }, { mapId: 'east' }, { robotId: 'amr2' }]) {
      expect(missionLinks([job, { ...assigned, ...patch }], [route]).size).toBe(0)
    }
  })

  it('requires matching telemetry and keeps actions separate from robot errors', () => {
    const robot = { id: 'amr1', mission: 'm1', mapId: 'west', connection: 'OFFLINE', lastStateAt: ago(1) }
    expect(robotIssue(job, robot)).toBe('Robot connection lost')
    expect(robotIssue(job, { ...robot, mapId: 'east' })).toBe('')
    expect(robotIssue(assigned, robot)).toBe('')
    expect(robotIssue(job, { ...robot, connection: 'ONLINE', availability: { state: 'ERROR' } })).toBe('Robot reported an error')
  })

  it('uses explicit system move metadata and searches all steps including exact load strings', () => {
    expect(isSystemMove({ id: 'fms-yield-1', name: 'System move' })).toBe(false)
    expect(isSystemMove({ yieldFrom: 'start' })).toBe(true)
    for (const q of ['0023', ' AMR1 ', 'PiCk', 'DOCK', 'bay', 'line3']) expect(matchesText(job, q)).toBe(true)
    expect(matchesText(job, 'hidden')).toBe(false)
    expect(matchesText({ ...assigned, robotId: null, requestedRobotId: 'r9' }, 'r9')).toBe(true)
  })
})
