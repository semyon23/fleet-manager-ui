import { effectScope, shallowRef } from 'vue'
import { expect, it } from 'vitest'
import { exchangeVisit, stationMap, stationReport } from '../fixtures/controlStations'
import { trafficFleet, trafficFrame } from '../fixtures/controlTraffic'
import { toViewRobot } from '../../src/api/schemas'
import { useStationFeed } from '../../src/composables/useStationFeed'
import { controlVisitsByStation } from '../../src/lib/controlStationVisits'
import { indexTraffic, withTrafficLoads } from '../../src/lib/controlTrafficView'
import { TrafficSnapshot } from '../../src/schemas/controlTraffic'

const now = Date.parse('2027-01-01T10:00:00Z')
const fleet = () => new Map(trafficFleet(now).map(robot => [robot.id, toViewRobot(robot)]))
const frame = overrides => TrafficSnapshot.parse(trafficFrame({
  at: now, visitsComplete: true, stations: stationReport(), ...overrides,
}))

it('keeps an exchange at its station, matches action IDs and requires evidence for physical state', () => {
  const [outside, incoming] = exchangeVisit.operations
  const wrongResult = { ...incoming, result: { ...incoming.result, actionId: 'prior-pick', status: 'FINISHED' } }
  const snapshot = frame({ stations: stationReport([{ ...exchangeVisit, operations: [outside, wrongResult] }], {
    occupancy: { state: 'OCCUPIED' },
    equipment: { state: 'READY', source: 'PLC', observedAt: new Date(now).toISOString() },
  }) })
  const visits = controlVisitsByStation({ map: stationMap, snapshot, current: true, robots: fleet() })
  expect(visits.get('Dock')).toMatchObject({
    queue: 'UNDETERMINED', occupancy: 'UNKNOWN', reservation: 'UNKNOWN', equipment: 'READY',
    current: [{ exchange: true, arrivalNodeId: 'B', step: 1, actions: [
      { kind: 'drop', loadId: '0001', state: { label: 'Finished' } },
      { kind: 'pick', loadId: '0002', state: { label: 'Not reported' } },
    ] }],
  })
  expect(visits.get('Side')).toMatchObject({ queue: 'EMPTY', current: [], upcoming: [] })
})

it('does not count missing or mismatched visits as an empty queue', () => {
  const snapshot = frame({ stations: stationReport([{ ...exchangeVisit, registrationId: 'removed' }], {
    queue: { stationId: 'Dock', state: 'EMPTY' },
  }) })
  const robots = fleet()
  const project = (data, current = true, missions) => controlVisitsByStation({
    map: stationMap, snapshot: data, current, robots, missions,
  }).get('Dock')
  expect(project(snapshot)).toMatchObject({ queue: 'UNKNOWN', incomplete: true, current: [] })
  const missions = new Map([['M1', { missionRevision: 26 }]])
  expect(project(frame(), true, missions)).toMatchObject({ queue: 'UNKNOWN', incomplete: true, current: [] })
  expect(project(frame(), false)).toMatchObject({ queue: 'UNKNOWN', stale: true, incomplete: true,
    current: [{ missionId: 'M1' }] })
  const malformed = frame({ stations: stationReport([{ ...exchangeVisit, stepAttempt: '2' }]) })
  expect(malformed.routes).toHaveLength(1)
  expect(project(malformed)).toMatchObject({ queue: 'UNKNOWN', incomplete: true, current: [] })
  const [drop] = exchangeVisit.operations
  const repeatedAction = { ...exchangeVisit, operations: [drop, drop] }
  expect(project(frame({ stations: stationReport([repeatedAction]) }))).toMatchObject({ incomplete: true, current: [] })
  robots.get('R1').mission = 'new-mission'
  expect(project(frame())).toMatchObject({ queue: 'UNKNOWN', incomplete: true, current: [] })
})

it('retains the last complete report only within the same active map and process', () => {
  const snapshot = shallowRef(frame())
  const controlStatus = shallowRef('ready')
  const scope = effectScope()
  try {
    const feed = scope.run(() => useStationFeed({ snapshot, controlStatus, legacyMode: shallowRef(false) }))
    const accepted = snapshot.value
    snapshot.value = frame({ visitsComplete: false, stations: stationReport([]) })
    expect(feed.frame.value).toBe(accepted)
    expect(feed.current.value).toBe(false)
    snapshot.value = frame({ mapInstanceId: 'recreated', visitsComplete: false, stations: stationReport([]) })
    expect(feed.frame.value).toBe(snapshot.value)
    snapshot.value = frame({ instanceId: 'next-process', stations: undefined, visitsComplete: undefined })
    expect(feed.legacy.value).toBe(true)
    expect(feed.frame.value).toBeNull()
  } finally { scope.stop() }
})

it('uses the newer registered State inventory with nullable identifiers and reports confirmed emptiness separately', () => {
  const robot = fleet().get('R1')
  const participants = trafficFrame({ at: now }).participants
  const project = patch => withTrafficLoads(indexTraffic(frame({
    participants: [{ ...participants[0], ...patch }, participants[1]],
  })), robot)
  expect(project({ loadsKnown: true, loads: [
    { loadId: null, loadType: null, position: 'L', weightKg: 0 }, { loadId: '0012', loadType: 'EUR' },
  ] })).toMatchObject({ loadsReported: true, loads: [
    { loadId: '', loadType: '', loadPosition: 'L', massKg: 0 }, { loadId: '0012', loadType: 'EUR' },
  ] })
  expect(project({ loadsKnown: true, loads: [] })).toMatchObject({ loadsReported: true, loads: [] })
  expect(project({ loadsKnown: false, loads: [] })).toMatchObject({ loadsReported: false, loads: [] })
  expect(project({ loadsKnown: true, loads: [], registrationId: 'old' })).toBe(robot)
  expect(project({ loadsKnown: true, loads: [], lastStateAt: new Date(now - 1).toISOString() })).toBe(robot)
})
