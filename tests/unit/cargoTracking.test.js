import { describe, expect, it } from 'vitest'
import { cargoJourneys, linkedLoads, operationState, requestsLoad } from '../../src/lib/cargoTracking'
import { actionResults } from '../../src/lib/actionResults'

const operation = (actionType, id) => ({
  actionType, blockingType: 'HARD', actionParameters: [{ key: 'loadId', value: id }],
})
const visit = (nodeId, ...actions) => ({ nodeId, actions })
const pick = id => operation('pick', id)
const drop = id => operation('drop', id)
const report = (actionType, status, actionId) => ({ actionType, status, actionId })
const load = { loadId: '001', loadType: 'EUR' }
const robot = {
  id: 'R', mapId: 'M', mission: 'A', registrationId: 'reg', loads: [load],
  createdAt: '2026-12-01T00:00:00Z', lastStateAt: '2026-12-01T02:00:00Z',
}
const mission = {
  id: 'A', robotId: 'R', mapId: 'M', state: 'RUNNING', assignedAt: '2026-12-01T01:00:00Z',
  currentStep: 1, steps: [visit('S1', pick('001')), visit('N'), visit('S2', drop('001'), pick('002')), visit('S3', drop('002'))],
  stepStates: [{ actions: [report('pick', 'FINISHED', 'first')] }],
}
const links = (r = {}, m = {}, options = {}) => linkedLoads({ ...robot, ...r }, { ...mission, ...m }, { stale: false, ...options })

describe('cargo journeys', () => {
  it('keeps the intermediate visits and separates both sides of an exchange', () => {
    expect(cargoJourneys(mission)).toMatchObject([
      { id: '001', pick: { node: 'S1', status: 'FINISHED' }, via: ['N'], drop: { node: 'S2', step: 2 } },
      { id: '002', pick: { node: 'S2', step: 2 }, via: [], drop: { node: 'S3' } },
    ])
    expect(links().get('001').drop.node).toBe('S2')
    expect(links({ loads: [{ loadId: '002' }] }).size).toBe(0)
  })

  it('keeps open ends and selects only the current occurrence of a reused ID', () => {
    const steps = [visit('A', drop('001')), visit('B', pick('001')), visit('C', drop('001')), visit('D', pick('001'))]
    const trips = cargoJourneys({ steps })
    expect(trips).toHaveLength(3)
    expect(trips[0].pick).toBeUndefined()
    expect(trips[2].drop).toBeUndefined()
    expect(links({}, { steps, currentStep: 1, stepStates: [] }, { journeys: trips }).get('001')).toBe(trips[1])
  })

  it('does not turn a substring, a number, whitespace or duplicate parameters into an exact ID', () => {
    expect(requestsLoad(mission, '001')).toBe(true)
    expect(requestsLoad(mission, '01')).toBe(false)
    const duplicate = pick('001')
    duplicate.actionParameters.push({ key: 'loadId', value: '001' })
    for (const action of [duplicate, pick(1), pick(' 001'), pick('0010'), operation('scan', '001')]) {
      expect(requestsLoad({ steps: [visit('A', action)] }, '001')).toBe(false)
    }
  })

  it('never pairs a load through an unidentified drop or a repeated pickup', () => {
    for (const action of [drop(''), pick('001')]) {
      const steps = [visit('A', pick('001')), visit('N', action), visit('B', drop('001'))]
      expect(links({}, { steps }).size).toBe(0)
    }
  })

  it('requires a current report, the same map, registration, assignment and step', () => {
    expect(links({}, { state: 'PAUSED' }).has('001')).toBe(true)
    expect(links({}, {}, { stale: true }).size).toBe(0)
    for (const change of [{ loads: [] }, { lastStateAt: null }, { id: 'R2' }, { mission: 'B' }, { mapId: 'else' },
      { assignedMapId: 'else' }, { createdAt: robot.lastStateAt }, { lastStateAt: robot.createdAt }]) {
      expect(links(change).size).toBe(0)
    }
    for (const change of [{ state: 'COMPLETED' }, { robotRegistrationId: 'reg2' }, { currentStep: null }, { currentStep: 4 }]) {
      expect(links({}, change).size).toBe(0)
    }
  })

  it('rejects duplicate reports on the same robot or across the fleet and conflicting load types', () => {
    expect(links({ loads: [load, load] }).size).toBe(0)
    expect(links({}, {}, { fleet: [robot, { ...robot, id: 'other' }] }).size).toBe(0)
    const steps = structuredClone(mission.steps)
    steps[0].actions[0].actionParameters.push({ key: 'loadType', value: 'BOX' })
    expect(links({}, { steps }).size).toBe(0)
  })

  it('stops linking a finished Drop even if the fleet poll lags behind the action report', () => {
    const actions = [report('pick', 'RUNNING', 'in'), report('drop', 'FINISHED', 'out')]
    const exchange = { currentStep: 2, stepStates: [{}, {}, { actions }] }
    expect(links({}, exchange).size).toBe(0)
    const replacement = links({ loads: [{ loadId: '002' }] }, exchange)
    expect(replacement.get('002').pick.status).toBe('RUNNING')
    expect(links({ loads: [] }, exchange).size).toBe(0)
  })
})

describe('reported cargo operations', () => {
  it('does not attribute map actions or ambiguous results by array order', () => {
    const results = [report('scan', 'FINISHED', 'a'), report('pick', 'FAILED', 'b'), report('pick', 'RUNNING', 'c')]
    expect(actionResults([pick('001')], results)).toEqual({ results: [null], additional: results })
    const identified = { ...pick('001'), actionId: 'c' }
    expect(actionResults([identified], results).results).toEqual([results[2]])
    expect(actionResults([identified], [...results, results[2]]).results).toEqual([null])
    expect(actionResults([identified, identified], results).results).toEqual([null, null])
  })

  it('distinguishes actual results from a scheduled operation and a stale last report', () => {
    const current = { current: true, state: 'RUNNING' }
    const running = { result: { status: 'RUNNING' } }
    const state = status => operationState(current, { result: { status } }, false, false)
    expect(state('RUNNING').tone).toBe('active')
    expect(state('WAITING').label).toBe('Waiting')
    expect(state('FINISHED').tone).toBe('done')
    expect(state('FAILED').tone).toBe('failed')
    expect(operationState(current, running, false, true).tone).toBe('muted')
    expect(operationState(current, running, true, false).tone).toBe('muted')
    expect(operationState({ state: 'PENDING' }, {}, false, false).label).toBe('Planned')
    expect(operationState({ state: 'COMPLETED' }, {}, false, false).label).toBe('Not reported')
  })
})
