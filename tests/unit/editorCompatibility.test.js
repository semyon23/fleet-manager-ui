// @vitest-environment jsdom
import { it, expect } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { MapEntity } from '../../src/api/schemas'
import { useMapsStore } from '../../src/stores/maps'
import { exportLif } from '../../src/lib/exportLif'
import { parseLif } from '../../src/lib/importLif'
import { buildZoneSet } from '../../src/lib/vdaLayout'
import { exportNav2GeoJson } from '../../src/lib/exportGeoJson'

const action = { actionId: 'lift-1', actionType: 'lift', blockingType: 'HARD',
  actionParameters: [{ key: 'height', value: { mm: 120 }, unit: 'mm' }], extension: 7 }
const original = {
  id: 'm1', name: 'Existing floor', version: 1, width: 800, height: 500,
  meta: { resolution: 0.05, origin: [-7, -9, 0], negate: 0, mode: 'scale', vendor: 'a' },
  pgmDataUrl: 'data:image/png;base64,AAAA', assignedRobots: ['r01'],
  waypoints: [
    { id: 'entry', name: 'Dock', u: 20, v: 42, theta: 0, stopAllowed: false,
      allowedDeviationXY: { a: 1, b: 0.2, theta: 0, extra: true }, actions: [action] },
    { id: 'n002', u: 60, v: 42 },
  ],
  edges: [
    { id: 'custom:out', from: 'entry', to: 'n002', cost: 5, maxSpeed: 0.7,
      orientation: 0, direction: 'BACKWARD', corridor: { leftWidth: 0.4, rightWidth: 0.2, extra: 9 },
      trajectory: { degree: 2 }, actions: [{ ...action, actionId: 'lift-2' }] },
    { id: 'custom:in', from: 'n002', to: 'entry', maxSpeed: 1.2, cost: 0 },
  ],
  stations: [{ id: 's1', kind: 'charge', u: 70, v: 42, interactionNodeIds: ['n002'] }],
  zones: [{ id: 'zone', type: 'SPEED_LIMIT', maximumSpeed: 0.4,
    vertices: [{ u: 1, v: 2, extra: 3 }, { u: 90, v: 2 }, { u: 90, v: 90 }] }],
}

it('keeps graph IDs, nested extensions, station references and background through save and reopen', async () => {
  localStorage.clear()
  localStorage.setItem('fm.api.useMocks', '1')
  setActivePinia(createPinia())
  const store = useMapsStore()
  const loaded = MapEntity.parse(original)
  expect(loaded).toEqual(original)
  await store.create(loaded)
  store.update('m1', { name: 'Renamed floor' })
  await store.save('m1')
  setActivePinia(createPinia())
  const reopened = useMapsStore()
  await reopened.open('m1')
  expect(reopened.get('m1')).toMatchObject({ ...original, name: 'Renamed floor', version: 2 })
})

it('preserves supported LIF fields and exports the graph and zone set separately', () => {
  const imported = parseLif(exportLif(original), original)
  expect(imported.edges.map(e => [e.id, e.from, e.to, e.maxSpeed])).toEqual([
    ['custom:out', 'entry', 'n002', 0.7], ['custom:in', 'n002', 'entry', 1.2],
  ])
  expect(imported.waypoints[0].theta).toBe(0)
  expect(imported.waypoints[0].u).toBeCloseTo(20)
  expect(imported.stations[0].interactionNodeIds).toEqual(['n002'])
  expect(buildZoneSet(original).zones).toHaveLength(1)
  expect(exportNav2GeoJson(original).features.filter(f => f.geometry.type === 'MultiLineString')).toHaveLength(2)
})
