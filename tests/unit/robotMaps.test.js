// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import * as maps from '../../src/api/mocks/maps.mock'
import * as robots from '../../src/api/mocks/robots.mock'
import { createMission } from '../../src/api/mocks/missions.mock'
import { RobotV2, toViewRobot } from '../../src/api/schemas'
import { assignmentLocked, canRequestRobot, mapMismatch, robotsByMap } from '../../src/lib/robotMaps'
import { headingFromPoint, localizationReport, placementTarget } from '../../src/lib/robotPlacement'
import { selectableNodes } from '../../src/lib/mapInspection'

const floor = {
  id: 'a', name: 'Floor', width: 200, height: 100, meta: { resolution: 0.1, origin: [-1, -2, 0] },
  waypoints: [{ id: 'p', u: 20, v: 50, theta: 1 }], edges: [], stations: [], zones: [],
  assignedRobots: ['legacy'], extension: { dock: 3 },
}
const identity = { id: 'r', manufacturer: 'KTC', serialNumber: '1' }
const node = selectableNodes(floor).nodes.get('p')

describe('Work map', () => {
  it('keeps old robots readable and never infers assignment from the current map', () => {
    const { assignedMapId, ...legacy } = robots.registerRobot({ ...identity, id: 'old', serialNumber: '0' })
    const view = toViewRobot(RobotV2.parse(legacy))
    expect(view.assignedMapId).toBeNull()
    view.mapId = 'a'
    expect(mapMismatch(view)).toBe(false)
    expect(canRequestRobot(view, 'a', false)).toBe(true)
    expect(canRequestRobot(view, 'a', true)).toBe(false)
    expect(canRequestRobot(view, 'a', null)).toBe(false)
  })

  it('assigns one map without setting a pose, preserves map JSON and rejects a conflicting mission', () => {
    const before = maps.createMap(floor)
    maps.createMap({ ...floor, id: 'b' })
    expect(() => robots.registerRobot({ ...identity, assignedMapId: 'absent' })).toThrow(/Unknown map/)
    const registered = robots.registerRobot({ ...identity, assignedMapId: 'a' })
    const r = toViewRobot(RobotV2.parse(registered))
    expect(r.assignedMapId).toBe('a')
    expect(r.mapId).toBeNull()
    expect(r.positionInitialized).toBe(false)
    expect(canRequestRobot(r, 'a', true)).toBe(false)
    expect(() => maps.deleteMap('a')).toThrow(/Reassign/)
    expect(() => robots.setPosition('r', { mapId: 'b', nodeId: 'p' })).toThrow(/assigned map/)
    robots.setPosition('r', { mapId: 'a', nodeId: 'p' })
    expect(canRequestRobot(toViewRobot(robots.getRobot('r')), 'a', true)).toBe(true)
    const changed = toViewRobot(robots.updateRobot('r', { assignedMapId: 'b' }))
    expect(mapMismatch(changed)).toBe(true)
    for (const mapId of ['a','b']) {
      expect(canRequestRobot(changed, mapId, true)).toBe(false)
      expect(() => createMission({ name: 'Move', requestedRobotId: 'r', mapId, steps: [{ nodeId: 'p' }] })).toThrow(/current maps/)
    }
    expect(maps.getMap('a')).toEqual(before)
    expect(robotsByMap([changed, { id: 'r2', assignedMapId: 'b' }, { id: 'r3' }])).toEqual(new Map([['b', ['r', 'r2']]]))
  })

  it('locks reassignment during motion or an active mission', () => {
    for (const robot of [{ driving: true }, { mission: 'm' }, { availability: { state: 'BUSY' } }]) {
      expect(assignmentLocked(robot)).toBe(true)
    }
    expect(assignmentLocked({})).toBe(false)
  })
})

describe('Placement', () => {
  it('converts an SVG direction to a world angle and preserves auto heading', () => {
    expect(headingFromPoint(node, node)).toBeNull()
    expect(headingFromPoint(node, { x: 20, y: 30 })).toBe(90)
    expect(headingFromPoint(node, { x: 30, y: 60 })).toBe(-45)
    expect(placementTarget(floor, node, null).command.theta).toBeUndefined()
    expect(placementTarget(floor, node, null).expected).toEqual({ x: 1, y: 3, theta: 1 })
    expect(placementTarget(floor, node, 0).command.theta).toBe(0)
  })

  it('requires a new localized state on the exact node and ignores an MQTT overlay', () => {
    const now = Date.now()
    const target = { ...placementTarget(floor, node, 180), previousState: new Date(now - 100).toISOString(), sentAt: now }
    const robot = { connection: 'ONLINE', localized: true, lastNodeId: 'p', mapId: 'a', lastStateAt: new Date(now).toISOString(),
      statePose: { mapId: 'a', x: 1, y: 3, theta: -Math.PI } }
    const report = patch => localizationReport({ ...robot, ...patch }, target)
    expect(report({ lastStateAt: target.previousState })).toBeNull()
    expect(report({ lastStateAt: new Date(now - 1).toISOString() })).toBeNull()
    expect(report({ connection: 'OFFLINE' })).toBeNull()
    expect(report({ localized: false })).toMatch(/no localization/)
    expect(report({ lastNodeId: 'other' })).toMatch(/differs/)
    expect(report({ statePose: { ...robot.statePose, mapId: 'b' } })).toMatch(/differs/)
    expect(report({})).toMatch(/Localized at p · Offset 0.00 m · Heading difference 0.0°/)
  })
})
