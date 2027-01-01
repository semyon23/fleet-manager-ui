import { describe, expect, it } from 'vitest'
import { missionDraft, toCreateRequest } from '../../src/lib/missions'
import {
  canCopyLoads, loadErrors, loadFlow, loadLabel, loadRequirements, needsLoadSupport, setLoadParam,
} from '../../src/lib/missionLoads'
import { assignmentMessages } from '../../src/lib/missionDiagnostics'
import { missionDestinations } from '../../src/lib/missionDestinations'
import { destinationsUnchanged, reviewDestinations } from '../../src/lib/reviewedDestinations'

function operation(actionType, id, loadRequirements) {
  const action = { actionType, blockingType: 'HARD', actionParameters: [] }
  if (id) setLoadParam(action, 'loadId', id)
  if (loadRequirements) action.loadRequirements = loadRequirements
  return action
}
const pick = (id, rules) => operation('pick', id, rules)
const drop = (id, rules) => operation('drop', id, rules)
const visit = (...actions) => ({ nodeId: 'Dock', actions })
const draft = (...steps) => ({ name: 'Supply', mapId: 'm', priority: 'NORMAL', steps })
const errors = (...steps) => Object.values(loadErrors(draft(...steps)))

describe('Mission loads and ordered visits', () => {
  it('keeps an exchange at one destination, with separate planning and robot fields', () => {
    const incoming = pick('002', { massKg: '0', position: ' front ', dimensions: { lengthM: '1,2', widthM: '.8', heightM: '' } })
    setLoadParam(incoming, 'loadType', 'EPAL')
    incoming.actionParameters.push({ key: 'height', value: 0.25 })
    const form = draft(visit(drop('001'), incoming))
    form.equipmentText = 'lift, fork'
    expect(loadErrors(form)).toEqual({})
    const request = toCreateRequest(form)
    expect(request.requiredEquipment).toEqual(['lift', 'fork'])
    expect(request.steps).toEqual([visit(drop('001'), {
      actionType: 'pick', blockingType: 'HARD', actionParameters: incoming.actionParameters,
      loadRequirements: { massKg: 0, position: 'front', dimensions: { lengthM: 1.2, widthM: 0.8 } },
    })])
    expect(needsLoadSupport(request)).toBe(true)
    expect(loadLabel(loadFlow(request.steps)[0][1])).toBe('Pick · 002 · EPAL · 0 kg · 1.2 × 0.8 m · Position front')
  })

  it('leaves old movement, anonymous loads, ID-only exchanges and custom actions unchanged', () => {
    const first = pick('001', { massKg: '  ', position: '', dimensions: { heightM: '' } })
    setLoadParam(first, 'loadType', 'Box')
    setLoadParam(first, 'loadType', '')
    const form = draft(visit(), visit(operation('wait')), visit(first), visit(drop('001'), pick('002')), visit(drop()))
    const request = toCreateRequest(form)
    expect(needsLoadSupport(request)).toBe(false)
    expect(request).not.toHaveProperty('requiredEquipment')
    expect(request.steps[2].actions[0]).toEqual(pick('001'))
    expect(request.steps[4].actions[0]).toEqual({ actionType: 'drop', blockingType: 'HARD' })
    expect(loadLabel(loadFlow(request.steps)[2][0])).toContain('Mass not checked')
    expect(loadErrors(form)).toEqual({})
  })

  it('copies editable constraints independently and never carries an assignment report into a new request', () => {
    const source = { ...draft(visit(pick('A', { massKg: 12, dimensions: { lengthM: 1, widthM: 2, heightM: 3 } }))),
      id: 'm1', robotId: 'R', requiredEquipment: ['lift'], assignmentDiagnostics: { exclusions: [] } }
    const form = missionDraft(source)
    const request = toCreateRequest(form)
    expect(request.steps).toEqual(source.steps)
    expect(request.requiredEquipment).toEqual(['lift'])
    expect(request).not.toHaveProperty('assignmentDiagnostics')
    expect(request).not.toHaveProperty('id')
    form.steps[0].actions[0].loadRequirements.dimensions.widthM = 5
    expect(source.steps[0].actions[0].loadRequirements.dimensions.widthM).toBe(2)
  })

  it('requires explicit capability even for equipment alone', () => {
    const form = draft(visit())
    form.equipmentText = 'lift'
    expect(needsLoadSupport(toCreateRequest(form))).toBe(true)
    form.equipmentText = 'lift, lift'
    expect(loadErrors(form).requiredEquipment).toContain('duplicate')
  })

  it('prevents a copy from dropping unsupported requirements on a mission from MES', () => {
    expect(canCopyLoads(draft(visit(pick('A', { massKg: 0 }))))).toBe(true)
    expect(canCopyLoads(draft(visit(pick('A', { unknown: 1 }))))).toBe(false)
    expect(canCopyLoads(draft(visit(pick('A', { dimensions: { diameterM: 1 } }))))).toBe(false)
    expect(canCopyLoads({ ...draft(visit()), requiredEquipment: 'lift' })).toBe(false)
  })

  it.each(['-3', 'NaN', '1kg', 'Infinity', '1.2.3', '9'.repeat(320)])('rejects invalid mass %s', massKg => {
    expect(errors(visit(pick('L', { massKg })))[0]).toContain('mass')
  })

  it.each([{ heightM: 1 }, { lengthM: 1 }, { lengthM: 1, widthM: 0 }, { lengthM: 1, widthM: 2, heightM: -1 }])(
    'requires a positive footprint for dimensions %j', dimensions => {
      expect(errors(visit(drop('L', { dimensions })))[0]).toContain('length and width')
    })

  it('allows only one load ID, type and position per operation', () => {
    const action = pick('A', { position: 'F,R' })
    expect(errors(visit(action))[0]).toContain('position')
    action.actionParameters.push({ key: ' loadId ', value: 'B' })
    expect(errors(visit(action))[0]).toContain('duplicate loadId')
    expect(errors(visit(operation('wait', null, { massKg: 1 })))[0]).toContain('Clear load details')
  })

  it('suggests only open IDs and links the drop without copying pickup fields into the action', () => {
    const steps = [visit(pick('001', { massKg: 65 }), pick('B')), visit(drop('001'), pick('C')), visit(drop('B'))]
    const rows = loadFlow(steps, 1)
    expect(rows[1][0].choices).toEqual(['001', 'B'])
    expect(rows[1][0].source).toBe(rows[0][0])
    expect(loadLabel(rows[1][0])).toContain('From step 1 · 65 kg')
    expect(loadRequirements(steps[1].actions[0])).toBeUndefined()
    expect(rows[1][1].exchange).toBe(true)
    expect(loadFlow(steps, 2)[2][0].choices).toEqual(['B', 'C'])
    steps.reverse()
    expect(loadFlow(steps, 1)[1][0].choices).toEqual([])
  })

  it('does not simulate initial inventory, robot capacity or unnamed operations', () => {
    expect(errors(visit(drop('carried'), pick('A')), visit(pick('B')), visit(drop('B')), visit(pick('B')))).toEqual([])
    expect(errors(visit(pick('A')), visit(drop()), visit(pick('A')))).toEqual([])
    expect(loadFlow([visit(pick('A'), pick('B')), visit(drop()), visit(drop('B'))], 2)[2][0].source).toBeUndefined()
  })

  it('flags contradictory dimensions, type and position only for an identified previous Pick', () => {
    const pickup = pick('A', { position: 'L', dimensions: { lengthM: 1, widthM: 0.8 } })
    setLoadParam(pickup, 'loadType', 'EPAL')
    const release = drop('A')
    setLoadParam(release, 'loadType', 'Box')
    expect(errors(visit(pickup), visit(release))[0]).toContain('type differs')
    expect(errors(visit(pickup), visit(drop('A', { position: 'R' })))[0]).toContain('position differs')
    const larger = { dimensions: { lengthM: 2, widthM: 0.8 } }
    expect(errors(visit(pickup), visit(drop('A', larger)))[0]).toContain('dimensions differ')
    expect(errors(visit(pickup), visit(drop('B', larger)))).toEqual([])
  })

  it('detects an unambiguous duplicate and requires distinct IDs in a serial exchange', () => {
    expect(errors(visit(pick('A')), visit(pick('A')))[0]).toContain('already picked')
    expect(errors(visit(drop('A')), visit(drop('A')))[0]).toContain('already dropped')
    expect(errors(visit(drop('A'), pick('A')))[0]).toContain('different load IDs')
    expect(errors(visit(drop(), pick('B')))[0]).toContain('different load IDs')
    expect(errors(visit(drop('A'), { ...pick('B'), blockingType: 'SOFT' }))[0]).toContain('HARD')
    expect(errors(visit(pick('B'), drop('A')))[0]).toContain('Drop followed by Pick')
    expect(errors(visit(drop('A'), operation('wait'), pick('B')))[0]).toContain('exactly Drop followed by Pick')
    expect(errors({ ...visit(drop('A'), pick('B')), afterDropMissionId: 'other' })[0]).toContain('Clear the source mission')
  })
})

describe('FMS assignment report', () => {
  const mission = { id: 'M', steps: [visit(operation('wait'), drop('A'), pick('B'))] }
  it('uses operation indices within the step and only classifications reported by Control', () => {
    const report = { exclusions: [
      { robotId: 'R1', stepIndex: 0, operationIndex: 1, classification: 'INCOMPATIBLE', position: 'L', reason: 'LoadDimensions' },
      { robotId: 'R2', reason: 'Busy', classification: 'TEMPORARY' },
      { robotId: 'R3', reason: 'NewReason', detail: 'Explanation' },
    ], missingMasses: [{ stepIndex: 0, operationIndex: 0 }] }
    expect(assignmentMessages({ ...mission, assignmentDiagnostics: report })).toEqual([
      'R1 · Incompatible · Step 1 · Dock · pick · B · Position L · LoadDimensions',
      'R2 · Temporarily unavailable · Busy', 'R3 · Excluded · NewReason · Explanation',
      'Step 1 · Dock · drop · A · Mass not checked',
    ])
  })
  it('ignores malformed reports, invalid references, and a report for another mission', () => {
    const exclusion = { robotId: 'R1', reason: 'Busy' }
    for (const assignmentDiagnostics of [null, { exclusions: {} }, { missionId: 'M2', exclusions: [exclusion] },
      { exclusions: [null, {}, { ...exclusion, stepIndex: 1 }], missingMasses: [{ stepIndex: 0, operationIndex: 2 }] }]) {
      expect(assignmentMessages({ ...mission, assignmentDiagnostics })).toEqual([])
    }
  })
})

it('reviews only the published requirements and applicable approaches, without modifying a station', () => {
  const station = { id: 'Dock', u: 1, v: 1, interactionNodeIds: ['p'], kind: 'loading',
    compassRequirements: { version: 1, station: { allowedActions: ['pick', 'drop'] } } }
  const map = { id: 'm', version: 1, height: 5, width: 5, meta: { resolution: 1, origin: [0, 0] },
    stations: [station], waypoints: [{ id: 'p', u: 2, v: 2 }], edges: [] }
  const nodes = () => missionDestinations(map).nodes
  const ids = ['Dock']
  const snapshot = structuredClone(map)
  const reviewed = reviewDestinations(map, nodes(), ids)
  expect(destinationsUnchanged(reviewed, map, nodes(), ids)).toBe(true)
  expect(map).toEqual(snapshot)
  station.compassRequirements.station.allowedActions.pop()
  expect(destinationsUnchanged(reviewed, map, nodes(), ids)).toBe(false)
  station.compassRequirements.station.allowedActions.push('drop')
  map.edges.push({ id: 'e', from: 'p', to: 'Dock' })
  expect(nodes().get('Dock').approaches).toEqual(['Dock'])
  expect(destinationsUnchanged(reviewed, map, nodes(), ids)).toBe(false)
})
