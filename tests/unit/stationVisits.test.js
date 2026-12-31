import { describe, expect, it } from 'vitest'
import { visitsByStation } from '../../src/lib/stationVisits'

const map = { id: 'Floor', version: 3, mapInstanceId: 'original', stations: [{ id: 'S' }] }
const robot = {
  id: 'R', mapId: map.id, mission: 'M', registrationId: 'reg', track: 9,
  createdAt: '2026-12-01T10:00:00Z', lastStateAt: '2026-12-01T12:00:00Z',
}
const step = (nodeId, ...actions) => ({ nodeId, actions })
const action = (actionType, id) => ({ actionType, actionParameters: [{ key: 'loadId', value: id }] })
const result = (actionType, status) => ({ actionType, status, actionId: actionType + '-1' })
const pick = { ...action('pick', '002'), actionId: 'pick-1' }
const drop = action('drop', '001')
const mission = {
  id: 'M', mapId: map.id, state: 'RUNNING', robotId: 'R', track: 9, assignedAt: '2026-12-01T11:00:00Z',
  currentStep: 1, steps: [step('P'), step('S', drop, pick), step('N'), step('S', action('drop', '002'))],
  stepStates: [{ state: 'COMPLETED' }, { state: 'RUNNING', actions: [
    result('pick', 'RUNNING'), result('scan', 'FINISHED'), result('drop', 'FINISHED'),
  ] }],
}
function visits(changes = {}, r = robot, staleStates = new Set()) {
  return visitsByStation({ map, missions: [{ ...mission, ...changes }],
    robots: new Map([['R', r]]), staleStates }).get('S')
}

describe('Live Map station visits', () => {
  it('keeps an exchange in request order and lists a second visit separately', () => {
    const data = visits()
    expect(data.incomplete).toBe(false)
    expect(data.current).toMatchObject([{ step: 2, exchange: true, missionId: 'M', robotId: 'R', actions: [
      { label: 'Drop', loadId: '001', state: { label: 'Finished' } },
      { label: 'Pick', loadId: '002', state: { label: 'Running' } },
    ] }])
    expect(data.upcoming).toMatchObject([{ step: 4, actions: [{ loadId: '002', state: { label: 'Planned' } }] }])
  })

  it('uses the exact map and station ID even when approaches or names coincide', () => {
    for (const changes of [{ mapId: 'Other' }, { steps: [step('P'), step('shared'), step('S1')] }]) {
      expect(visits(changes)).toEqual({ current: [], upcoming: [], incomplete: false })
    }
    expect(visits({ steps: [step('P'), step('S')] }).current[0].actions).toEqual([])
  })

  it('excludes earlier visits, completed steps and canceled, unassigned or finished jobs', () => {
    expect(visits({ currentStep: 2 }).current).toEqual([])
    expect(visits({ stepStates: [{}, { state: 'COMPLETED' }] }).current).toEqual([])
    for (const state of ['QUEUED', 'CANCELING', 'CANCELED', 'COMPLETED', 'FAILED']) {
      expect(visits({ state })).toEqual({ current: [], upcoming: [], incomplete: false })
    }
  })

  it('treats an explicit assignment as planned even if the robot is completing another mission', () => {
    const data = visits({ id: 'next', state: 'ASSIGNED', currentStep: null, stepStates: [] })
    expect(data.current).toEqual([])
    expect(data.upcoming.map(row => row.step)).toEqual([2, 4])
    expect(data.upcoming[0].actions.every(a => a.state.label === 'Planned')).toBe(true)
    expect(visits({ state: 'ASSIGNED', robotId: null }).upcoming).toEqual([])
  })

  it('does not present a paused mission or a traffic wait as an active transfer', () => {
    const paused = visits({ state: 'PAUSED' }).current[0]
    expect(paused.paused).toBe(true)
    expect(paused.actions[1].state.tone).toBe('muted')
    const waiting = visits({ stepStates: [{}, { ...mission.stepStates[1], waitingForTraffic: true }] }).current[0]
    expect(waiting.waiting).toBe(true)
    expect(waiting.actions[1].state.tone).toBe('muted')
  })

  it('distinguishes a missing current step report from a planned operation', () => {
    const data = visits({ stepStates: [] })
    expect(data.current[0].actions[0].state.label).toBe('Not reported')
    expect(data.upcoming[0].actions[0].state.label).toBe('Planned')
  })

  it('never pairs a result by index or promotes an invalid sequence to an exchange', () => {
    const steps = [step('P'), step('S', drop, action('drop', '003'), action('pick', '003'))]
    const row = visits({ steps }).current[0]
    expect(row.exchange).toBe(false)
    expect(row.actions[0].state.label).toBe('Not reported')
    expect(row.actions[1].state.label).toBe('Not reported')
    expect(visits({ steps: [step('P'), step('S', action('pick', ''))] }).current[0].actions[0].loadId).toBe('')
  })

  it('retains the declared type across intermediate steps and leaves missing data unknown', () => {
    const start = action('pick', '001')
    start.actionParameters.push({ key: 'loadType', value: 'EUR' })
    const row = visits({ steps: [step('A', start), step('S', drop, pick)] }).current[0]
    expect(row.actions.map(a => a.loadType)).toEqual(['EUR', ''])
  })

  it('does not attach visits to a stale, moved, replaced or reassigned robot', () => {
    const unknown = { current: [], upcoming: [], incomplete: true }
    expect(visits({}, robot, new Set(['R']))).toEqual(unknown)
    for (const changes of [{ mapId: 'B' }, { assignedMapId: 'B' }, { mission: 'other' },
      { createdAt: robot.lastStateAt }, { track: 10 }, { lastStateAt: null }]) {
      expect(visits({}, { ...robot, ...changes })).toEqual(unknown)
    }
    for (const changes of [{ currentStep: null }, { currentStep: 42 }, { robotRegistrationId: 'old' }, { mapVersion: 4 }, { mapInstanceId: 'new' }]) {
      expect(visits(changes)).toEqual(unknown)
    }
  })
})
