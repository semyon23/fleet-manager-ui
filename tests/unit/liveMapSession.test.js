import { describe, expect, it } from 'vitest'
import { cameraSnapshot, compatibleFrame, restoreCamera, resumeView, sameViewRobot, viewSnapshot } from '../../src/lib/liveMapSession'

const map = {
  id: 'A', version: 3, width: 200, height: 140, meta: { resolution: .05, origin: [-2, 0] },
  createdAt: '2026-09-10T12:00:00Z', mapInstanceId: 'A-1', pgmDataUrl: 'image', waypoints: [{ id: 'N1' }],
}
const robot = {
  id: 'R1', registrationId: 'reg-1', createdAt: '2026-10-10T12:00:00Z', manufacturer: 'KTC', serialNumber: '1',
  mapId: 'A', x: 8, y: 7, mission: 'M1', path: { planned: [] }, battery: 44,
}
const view = { robot, group: 'WAITING', activity: 'mission', query: 'R1', listOpen: true, detailsOpen: false, following: true }
const center = { x: 100, y: 210 }

describe('Live Map session policy', () => {
  it('restores validated station filters only for the same entry and never stores visit data', () => {
    const filters = { tab: 'stations', query: 'dock', scope: 'current', type: 'loading', activity: 'pick' }
    const saved = viewSnapshot(map, { ...view, stationFilters: { ...filters, visits: ['M-42'] } }, 5)
    expect(saved.stationFilters).toEqual(filters)
    expect(resumeView(saved, {}, 5).stationFilters).toEqual(filters)
    const defaults = { tab: 'objects', query: '', scope: 'all', type: '', activity: '' }
    expect(resumeView(saved, {}, 6).stationFilters).toEqual(defaults)
    saved.stationFilters = { tab: 'other', query: 42, scope: 'bad', activity: '__proto__', type: 'unknown' }
    expect(resumeView(saved, {}, 5).stationFilters).toEqual(defaults)
  })
  it('restores only the station ID on return to the same entry, without saving operations', () => {
    const saved = viewSnapshot(map, { ...view, stationId: 'ST-01', visits: [{ missionId: 'sensitive' }] }, 5)
    expect(saved).not.toHaveProperty('visits')
    expect(resumeView(saved, {}, 5).stationId).toBe('ST-01')
    expect(resumeView(saved, {}, 7).stationId).toBeNull()
    expect(resumeView(saved, { mapId: 'A', nodeId: 'N1' }, 5)).toBeNull()
    expect(resumeView({ ...saved, stationId: [] }, {}, 5).stationId).toBeNull()
  })
  it('only keeps the reference frame and registration, without telemetry or graph data', () => {
    const saved = viewSnapshot(map, view, 5)
    expect(saved.robot).toEqual({ id: 'R1', mapId: 'A', manufacturer: 'KTC', serialNumber: '1',
      createdAt: robot.createdAt, registrationId: 'reg-1' })
    expect(saved.map).not.toHaveProperty('pgmDataUrl')
    expect(saved.map).not.toHaveProperty('waypoints')
    expect(resumeView(JSON.parse(JSON.stringify(saved)), {}, 9)).toMatchObject({
      group: 'WAITING', activity: 'mission', query: 'R1', following: true, listOpen: true, detailsOpen: false,
    })
  })

  it('recognises Back and reload without overriding an explicit navigation, even to the same robot', () => {
    const saved = viewSnapshot(map, view, 5)
    expect(resumeView(saved, { robotId: 'R1' }, 5)).toMatchObject({ query: 'R1' })
    expect(resumeView(saved, { robotId: 'R1' }, 6)).toBeNull()
    expect(resumeView(saved, { robotId: 'R2' }, 5)).toBeNull()
    expect(resumeView(saved, { mapId: 'A', nodeId: 'N1' }, 5)).toBeNull()
  })

  it('applies the camera across compatible revisions, never across frames, replacement or rollback', () => {
    const saved = cameraSnapshot(map, 2, center)
    const revised = { ...map, version: 4, meta: { ...map.meta, origin: [-2, 0, 0] } }
    expect(restoreCamera(saved, revised)).toEqual({ zoom: 2, center })
    for (const patch of [{ id: 'B' }, { mapInstanceId: 'A-2' }, { version: 1 }, { width: 180 },
      { meta: { ...map.meta, resolution: .1 } }, { meta: { ...map.meta, origin: [-2, 0, .1] } }]) {
      expect(restoreCamera(saved, { ...map, ...patch })).toBeNull()
    }
    const legacy = { ...map, mapInstanceId: undefined }
    expect(compatibleFrame(legacy, { ...legacy, createdAt: robot.createdAt })).toBe(false)
    expect(compatibleFrame(legacy, { ...legacy, version: 4 })).toBe(true)
  })

  it('requires the same registration and map but ignores movement and mission changes', () => {
    const saved = viewSnapshot(map, view, 7).robot
    expect(sameViewRobot(saved, { ...robot, x: 23, mission: null })).toBe(true)
    expect(sameViewRobot(saved, undefined)).toBe(false)
    for (const patch of [{ registrationId: 'reg-2' }, { mapId: 'B' }, { createdAt: map.createdAt }, { serialNumber: '2' }]) {
      expect(sameViewRobot(saved, { ...robot, ...patch })).toBe(false)
    }
  })

  it('rejects invalid stored numbers and unknown filters', () => {
    const saved = cameraSnapshot(map, 2, center)
    for (const patch of [{ zoom: 0 }, { zoom: 1e5 }, { zoom: '1' }, { center: { x: 5, y: Infinity } },
      { map: {} }, { center: false }]) expect(restoreCamera({ ...saved, ...patch }, map)).toBeNull()
    expect(resumeView(null, {}, 1)).toBeNull()
    expect(resumeView({ map, group: 'x', activity: 'x', query: 2, following: 'false' }, {}, 1))
      .toMatchObject({ group: 'ALL', activity: 'all', query: '', following: false })
  })
})
