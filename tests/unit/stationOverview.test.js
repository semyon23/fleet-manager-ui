import { describe, expect, it } from 'vitest'
import { stationFilters, stationOverview } from '../../src/lib/stationOverview'
import { visitsByStation } from '../../src/lib/stationVisits'

const stations = [
  { id: 'S1', name: 'West dock', kind: 'loading', interactionNodeIds: ['shared'] },
  { id: 'S2', name: 'East dock', kind: 'custom', compassStation: { version: 1, type: 'conveyor' } },
  { id: 'S3', kind: 'parking', interactionNodeIds: ['shared'] },
]
const map = { id: 'A', version: 4, stations }
const robot = {
  id: 'AMR-07', name: 'Carrier', mapId: map.id, mission: 'M12', track: 9,
  createdAt: '2026-12-01T10:00:00Z', lastStateAt: '2026-12-01T12:00:00Z',
}
const action = (actionType, id) => ({ actionType, actionParameters: [{ key: 'loadId', value: id }] })
const mission = {
  id: 'M12', name: 'Replenish', mapId: map.id, state: 'RUNNING', robotId: robot.id, track: 9,
  assignedAt: '2026-12-01T11:00:00Z', currentStep: 0,
  steps: [
    { nodeId: 'S1', actions: [action('drop', 'OUT-1'), action('pick', 'IN-1')] },
    { nodeId: 'shared' }, { nodeId: 'S2' }, { nodeId: 'S1', actions: [action('drop', 'IN-1')] },
  ],
  stepStates: [{ state: 'RUNNING', actions: [{ actionType: 'pick', status: 'RUNNING' }] }],
}

function index(missions = [mission]) {
  return visitsByStation({ map, missions, robots: new Map([[robot.id, robot]]), staleStates: new Set() })
}
function overview(changes = {}, byId = index()) {
  return stationOverview(stations, byId, stationFilters(changes))
}
const ids = result => result.rows.map(row => row.id)

describe('Station overview', () => {
  it('indexes one pass of the mission list and counts stations independently from visits', () => {
    const assigned = { ...mission, id: 'M13', state: 'ASSIGNED', currentStep: null, stepStates: [] }
    const byId = index([mission, assigned, { ...mission, mapId: 'B' }].values())
    const all = overview({}, byId)
    expect(all.counts).toEqual({ all: 3, current: 1, upcoming: 2, none: 1 })
    expect(all.rows[0]).toMatchObject({ current: 1, upcoming: 3, preview: { missionId: 'M12' } })
    expect(all.rows[1].preview).toBeFalsy()
    expect(ids(overview({ scope: 'none' }, byId))).toEqual(['S3'])
    expect(ids(overview({ activity: 'visits' }, byId))).toEqual(['S1', 'S2'])
    expect(overview({ scope: 'upcoming' }, byId).counts).toEqual(all.counts)
  })

  it('resolves both legacy and extended station types without changing the map', () => {
    const before = structuredClone(map)
    expect(ids(overview({ type: 'conveyor' }))).toEqual(['S2'])
    expect(ids(overview({ type: 'parking' }))).toEqual(['S3'])
    expect(ids(overview({ type: 'loading' }))).toEqual(['S1'])
    expect(map).toEqual(before)
  })

  it('puts the exact ID before longer partial matches for keyboard selection', () => {
    const catalog = [{ id: 'S10', kind: 'loading' }, ...stations]
    expect(ids(stationOverview(catalog, null, stationFilters({ query: 's1' })))).toEqual(['S1', 'S10'])
  })

  it('finds station names, IDs, robots, missions and loads in the same visit', () => {
    for (const query of ['  amr-07  ', 'CARRIER', 'm12', 'replenish']) {
      expect(ids(overview({ query }))).toEqual(['S1', 'S2'])
    }
    expect(ids(overview({ query: 'east' }))).toEqual(['S2'])
    expect(ids(overview({ query: 's3' }))).toEqual(['S3'])
    expect(ids(overview({ query: 'out-1', activity: 'pick' }))).toEqual([])
    expect(ids(overview({ query: 'out-1', activity: 'exchange' }))).toEqual(['S1'])
    expect(overview({ query: 'in-1', activity: 'drop' }).rows[0]).toMatchObject({
      planned: true, preview: { step: 4 },
    })
    expect(ids(overview({ activity: 'pick', scope: 'upcoming' }))).toEqual([])
  })

  it('identifies traffic waits, pauses and operation failures using only confirmed reports', () => {
    const report = { state: 'RUNNING', waitingForTraffic: true }
    const waiting = index([{ ...mission, stepStates: [report] }])
    expect(ids(overview({ activity: 'waiting' }, waiting))).toEqual(['S1'])
    const paused = index([{ ...mission, state: 'PAUSED' }])
    expect(ids(overview({ scope: 'current', activity: 'paused' }, paused))).toEqual(['S1'])
    const failed = index([{ ...mission, stepStates: [{ state: 'RUNNING',
      actions: [{ actionType: 'drop', status: 'FAILED' }] }] }])
    expect(overview({ activity: 'failed' }, failed).rows[0].preview.failureNote).toBe(false)
    const stopped = index([{ ...mission, stepStates: [{ state: 'FAILED' }] }])
    expect(overview({ activity: 'failed' }, stopped).rows[0].preview.failureNote).toBe(true)
    expect(ids(overview({ activity: 'failed' }, index([{ ...mission, state: 'FAILED' }])))).toEqual([])
  })

  it('keeps catalog search available without turning missing reports into empty stations', () => {
    expect(ids(overview({ query: 'Dock' }, null))).toEqual(['S1', 'S2'])
    expect(ids(overview({ scope: 'none' }, null))).toEqual([])
    const unverified = index([{ ...mission, track: 8 }])
    expect(overview({}, unverified).incomplete).toBe(true)
    expect(ids(overview({ scope: 'none' }, unverified))).toEqual(['S3'])
    expect(ids(overview({ query: 'AMR-07' }, unverified))).toEqual([])
  })
})
