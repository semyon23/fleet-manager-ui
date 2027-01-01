import { expect, it } from 'vitest'
import { controlApplication, demoVisit, floor, mapScope, rawRoute, trafficFleet, trafficFrame } from '../fixtures/controlTraffic'
import { TrafficSnapshot } from '../../src/schemas/controlTraffic'
import { controlRouteGeometry, controlRouteView, splitControlRoute } from '../../src/lib/controlRoutes'
import { controlWaiting, indexTraffic, robotTraffic, trafficOwner } from '../../src/lib/controlTrafficView'
import { reservationShapes, reservationsAt } from '../../src/lib/trafficReservations'
import { regressedObservations, sameTrafficMap, trafficEndpointMissing, trafficLifetime, trafficScope } from '../../src/lib/trafficSnapshot'
import { toViewRobot } from '../../src/api/schemas'

it('gates the snapshot on the active publication and accepts old maps independently', () => {
  const scope = trafficScope(floor, controlApplication())
  expect(sameTrafficMap(scope, TrafficSnapshot.parse(trafficFrame()))).toBe(true)
  expect(sameTrafficMap(scope, { ...mapScope, environmentRevision: 43 })).toBe(false)
  expect(sameTrafficMap(scope, { ...mapScope, mapInstanceId: 'replaced' })).toBe(false)
  expect(trafficScope(floor, controlApplication(floor, { applicationStatus: 'PENDING' }))).toBeNull()
  const { mapInstanceId, ...legacy } = floor
  expect(trafficScope(legacy, null)).toBeNull()
  expect(trafficEndpointMissing({ status: 404, code: 'HTTP_404' })).toBe(true)
  expect(trafficEndpointMissing({ status: 404, code: 'MAP_NOT_FOUND' })).toBe(false)
  expect(trafficEndpointMissing({ status: 503, code: 'UNAVAILABLE' })).toBe(false)
})

it('separates two visits to B, pending edges, and the remaining plan', () => {
  const initial = splitControlRoute(rawRoute)
  expect(initial.released.edges).toEqual(['AB'])
  expect(initial.pending.edges).toEqual(['BC', 'CB'])
  expect(initial.pending.visits.at(-1)).toEqual(demoVisit('B', 6))
  expect(initial.planned.edges).toEqual(['BD'])
  const advanced = splitControlRoute({ ...rawRoute, confirmedEnd: demoVisit('B', 6), pendingEnd: null,
    lastNodeId: 'B', lastNodeSequenceId: 2 })
  expect(advanced.released.edges).toEqual(['BC', 'CB'])
  expect(advanced.pending.edges).toEqual([])
  expect(splitControlRoute({ ...rawRoute, confirmedEnd: demoVisit('C', 2) })).toBeNull()
})

it('renders confirmed geometry without drawing an unknown or reversed edge', () => {
  const route = controlRouteView(rawRoute, trafficFrame())
  const position = id => ({ A: { x: 1, y: 1 }, B: { x: 2, y: 1 }, C: { x: 3, y: 1 }, D: { x: 4, y: 2 } })[id]
  const geometry = controlRouteGeometry(route, position, (id, from, to) => id !== 'BC' && id === from + to)
  expect(geometry.releasedFrom({ x: 777, y: 888 })).toEqual(['1,1 2,1'])
  expect(geometry.pending).toEqual(['3,1 2,1'])
  expect(geometry.planned).toEqual(['2,1 4,2'])
})

it('keeps waiting unknown for an incomplete frame or for a different robot registration', () => {
  const fleet = new Map(trafficFleet().map(raw => [raw.id, toViewRobot(raw)]))
  const index = indexTraffic(TrafficSnapshot.parse(trafficFrame()))
  const ready = controlWaiting(index, fleet, new Set())
  expect([...ready]).toEqual(['R1'])
  expect(robotTraffic(index, fleet.get('R1')).wait.blockerIds).toEqual(['reg-R2'])
  expect(trafficOwner(index, 'reg-R2', fleet)).toEqual({ text: 'R2', robotId: 'R2' })
  expect(controlWaiting(indexTraffic(trafficFrame({ waits: null })), fleet, new Set())).toBeNull()
  fleet.get('R1').registrationId = 'replace'
  expect(controlWaiting(index, fleet, new Set())).toBeNull()
  expect(robotTraffic(index, fleet.get('R1'))).toBeNull()
})

it('expires at the earlier time and rejects regressed observations in one Dispatch session', () => {
  const at = 1_798_796_000_000
  const complete = trafficFrame({ at, revision: 3 })
  expect(trafficLifetime(complete, 500, at + 1500)).toBe(500)
  expect(trafficLifetime(complete, 2050, at - 1000)).toBe(0)
  expect(trafficLifetime({ ...complete, complete: false }, 0, at)).toBe(0)
  expect(regressedObservations(complete, trafficFrame({ at, revision: 2 }))).toBe(true)
  expect(regressedObservations(complete, trafficFrame({ at, revision: 2, dispatchInstanceId: 'dispatch-2' }))).toBe(false)
})

it('projects only reported protection and binds a directed reservation to its exact edge', () => {
  const { reservations } = trafficFrame()
  expect(reservationShapes(reservations, floor, 60)[0]).toMatchObject({ kind: 'PENDING', width: 2 })
  const road = id => ({ kind: 'road', road: { edges: [{ id }] } })
  expect(reservationsAt(reservations, road('BC'))).toHaveLength(1)
  expect(reservationsAt(reservations, road('CB'))).toHaveLength(0)
  expect(reservationShapes([{ ...reservations[0], kind: 'FORECAST' }], floor, 60)).toEqual([])
})
