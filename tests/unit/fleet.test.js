import { describe, expect, it } from 'vitest'
import { computed } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useRobotsStore } from '../../src/stores/robots'
import { fleetRows, filterFleet, liveGroups, liveMapId, sortFleet } from '../../src/lib/fleet'

const first = { id: 'AMR-2', name: 'Lift', operatingMode: 'AUTO', mapId: 'w', lastStateAt: '2026-01-01',
  availability: { state: 'IDLE' }, battery: 0 }
const second = { ...first, id: 'AMR-10', name: 'Loader', operatingMode: 'MANUAL', battery: 85 }
const fresh = { id: 'AMR-1', name: 'New', battery: 0 }
const alarms = new Map([[first.id, { items: [{ id: 'a' }, { id: 'b' }] }]])
const rows = fleetRows([second, first, fresh], [{ id: 'w', name: 'Workshop' }], alarms)
const all = { map: null, mode: null, search: '', states: [], withAlarms: false }

describe('Fleet', () => {
  it('scopes Live Map by reported map, separates assignment from position and counts overlapping groups', () => {
    const moving = { ...first, driving: true, availability: { state: 'BUSY' }, assignedMapId: 'other' }
    const stopped = { ...second, availability: { state: 'BUSY' } }
    const old = { ...moving, id: 'old' }
    const assigned = { ...fresh, assignedMapId: 'w' }
    const fleet = [moving, stopped, old, assigned, fresh, { ...second, mapId: 'other' }].filter(r => liveMapId(r) === 'w')
    const { counts, groups } = liveGroups(fleet, new Set(['old']), new Set([stopped.id, 'old']), new Set([moving.id]))
    expect(counts).toEqual({ total: 4, BUSY: 3, MOVING: 1, WAITING: 1, WITH_ALARMS: 1, UNKNOWN: 1 })
    expect(groups.get(moving.id)).toEqual(['BUSY', 'MOVING', 'WITH_ALARMS'])
    expect(groups.get(stopped.id)).toEqual(['BUSY', 'WAITING'])
    expect(groups.get('old')).toEqual(['BUSY'])
  })
  it('counts active alarms and distinguishes missing telemetry from zero charge', () => {
    expect(rows.map(r => r.alarms)).toEqual([0, 2, 0])
    expect(rows.map(r => r.battery)).toEqual([85, 0, null])
    expect(fleetRows([first], [], null)[0].alarms).toBeNull()
  })
  it('combines status, map, mode, text and alarm filters', () => {
    expect(filterFleet(rows, { ...all, map: 'w', mode: 'AUTO', search: ' LIFt ', states: ['IDLE', 'BUSY'], withAlarms: true })).toEqual([rows[1]])
    expect(filterFleet(rows, { ...all, search: 'amr-1', withAlarms: true })).toEqual([])
    expect(filterFleet(rows, { ...all, map: '', states: ['UNKNOWN'] })).toEqual([rows[2]])
  })
  it('sorts and filters by the single displayed map without changing telemetry', () => {
    const moved = { ...first, assignedMapId: 'a' }
    const maps = [{ id: 'a', name: 'Annex' }, { id: 'w', name: 'Workshop' }]
    const fleet = fleetRows([second, moved, { ...fresh, assignedMapId: 'a' }], maps, new Map())
    expect(fleet.map(r => r.mismatch)).toEqual([false, true, false])
    expect(sortFleet(fleet, 'map', 1).map(r => r.map)).toEqual(['Annex', 'Annex', 'Workshop'])
    expect(filterFleet(fleet, { ...all, map: 'a' })).toEqual(fleet.slice(1))
    expect(filterFleet(fleet, { ...all, map: 'w' })).toEqual([fleet[0]])
    expect(moved.mapId).toBe('w')
  })
  it('sorts numeric IDs naturally and keeps unknown values last', () => {
    expect(sortFleet(rows, 'id', 1).map(r => r.id)).toEqual(['AMR-1', 'AMR-2', 'AMR-10'])
    expect(sortFleet(rows, 'battery', -1).map(r => r.battery)).toEqual([85, 0, null])
  })
  it('searches registration, labels and all load IDs and separates missing telemetry', () => {
    const loaded = { ...first, manufacturer: 'KTC', serialNumber: 'SN-42', labels: { area: 'Workshop' },
      loads: [{ loadId: '' }, { loadId: 'PAL-3' }] }
    const fleet = fleetRows([loaded, second, fresh], [], new Map())
    for (const search of ['ktc', 'sn-42', 'area', 'WORKSHOP', 'area=workshop', 'pal-3']) {
      expect(filterFleet(fleet, { ...all, search, load: 'reported' })).toEqual([fleet[0]])
    }
    expect(filterFleet(fleet, { ...all, load: 'unreported' })).toEqual([fleet[1]])
    expect(filterFleet(fleet, { ...all, load: 'unknown' })).toEqual([fleet[2]])
    const missing = fleetRows([{ ...first, loads: [], loadsReported: false }], [], new Map())
    expect(filterFleet(missing, { ...all, load: 'missing' })).toEqual(missing)
    expect(filterFleet(missing, { ...all, load: 'unreported' })).toEqual([])
  })
  it('does not rebuild the fleet table on pose-only updates', () => {
    setActivePinia(createPinia())
    const store = useRobotsStore()
    store.mergeRobots([first, second])
    const table = computed(() => fleetRows(store.robots, [], new Map()))
    const previous = table.value
    store.applyTelemetry(first.id, { x: 8, y: 7, theta: 1, mapId: 'w' })
    expect(table.value).toBe(previous)
    expect(store.byId.get(first.id).x).toBe(8)
    store.applyTelemetry(first.id, { mapId: 'north' })
    expect(table.value).toBe(previous)
    store.mergeRobots([{ ...first, mapId: 'north' }, second])
    expect(table.value[0].mapId).toBe('north')
  })
})
