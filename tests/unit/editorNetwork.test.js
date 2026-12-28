import { it, expect } from 'vitest'
import { sectionIds, changeDirection, splitRoad, mergeRoad, renameNode } from '../../src/lib/editor/network'
import { copyPoints, pastePoints, transformPoints, pointArray } from '../../src/lib/editor/selection'
import { inspectMap, reachable } from '../../src/lib/editor/checks'
import { sampledTurn, resizeTurn } from '../../src/lib/editor/turn'
import { cornerAt, roundCorner } from '../../src/lib/roadEdit'

const edge = (from, to, fields) => ({ id: from + to, from, to, cost: 2, maxSpeed: 1, ...fields })
const a = { id: 'a', u: 0, v: 0 }, b = { id: 'b', u: 20, v: 0 }, c = { id: 'c', u: 40, v: 0 }
const station = { id: 's1', kind: 'parking', u: 50, v: 5, interactionNodeIds: ['b'] }
const map = { waypoints: [a, b, c], edges: [edge('a', 'b'), edge('b', 'c')], stations: [], zones: [] }
const loaded = { ...map, stations: [station] }

it('renames an approach point, preserving original edge IDs', () => {
  const result = renameNode(loaded, 'b', 'dock')
  expect(result.stations[0].interactionNodeIds).toEqual(['dock'])
  expect(result.edges[0]).toMatchObject({ id: 'ab', to: 'dock' })
  expect(result.edges[1].from).toBe('dock')
  expect(station.interactionNodeIds).toEqual(['b'])
})

it('does not merge or round through a station approach, a branch, or custom point properties', () => {
  expect(() => mergeRoad(loaded, b)).toThrow()
  expect(() => mergeRoad(map, { ...b, vendor: 'keep' })).toThrow()
  expect(cornerAt({ ...loaded, waypoints: [a, b, { ...c, v: 40 }] }, 'b')).toBeNull()
  expect(sectionIds(loaded, map.edges[0])).toEqual(['ab'])
  expect(sectionIds(map, map.edges[0])).toEqual(['ab', 'bc'])
  const branch = { ...map, edges: [...map.edges, edge('b', 'd')] }
  expect(sectionIds(branch, map.edges[0])).toEqual(['ab'])
})

it('splits both directions and merges with independent speed and cost', () => {
  const road = { ...map, waypoints: [a,c], edges: [edge('a','c'), edge('c','a',{ maxSpeed: 0.4, cost: 8 })] }
  const split = splitRoad(road, road.edges[0], b)
  expect(split.edges).toHaveLength(4)
  const merged = mergeRoad({ ...road, ...split }, b)
  expect(merged.edges).toEqual(road.edges)
  expect(merged.waypoints).toEqual(road.waypoints)
  expect(() => mergeRoad({ ...map, edges: [edge('a','b'), edge('b','c',{ cost: 6, maxSpeed: 2 })] }, b)).toThrow()
})

it('protects custom trajectories and preserves an entry action exactly once', () => {
  const t = edge('a','c',{ trajectory: { degree: 2 } })
  expect(() => splitRoad({ ...map, waypoints: [a,c], edges: [t] }, t, b)).toThrow()
  const e = edge('a','c',{ actions: [{ actionId: 'stop' }] })
  const split = splitRoad({ ...map, waypoints: [a,c], edges: [e] }, e, b)
  expect(split.edges.flatMap(e => e.actions || [])).toEqual(e.actions)
  expect(() => changeDirection([e], ['ac'], 'both')).toThrow()
})

it('converts and reverses roads without duplicate directions and swaps corridor sides', () => {
  const e = edge('a','b',{ corridor: { leftWidth: 3, rightWidth: 2 } })
  const both = changeDirection([e], ['ab'], 'both')
  expect(both).toHaveLength(2)
  expect(both[1].corridor.leftWidth).toBe(2)
  expect(changeDirection(both, ['ab'], 'both')).toHaveLength(2)
  expect(changeDirection(both, ['ab'], 'one')).toEqual([e])
  expect(changeDirection([e], ['ab'], 'reverse')[0]).toMatchObject({ id: 'ab', from:'b', to:'a' })
})

it('copies a connected selection with independent point and action IDs', () => {
  const source = { ...loaded, edges: [edge('a','b',{ actions: [{ actionId:'act' }] })] }
  const clip = copyPoints(source, ['a','b','s1'])
  const pasted = pastePoints(source, clip, 10)
  expect(pasted.edges[0].actions[0].actionId).not.toBe('act')
  expect(pasted.stations[0].interactionNodeIds).toEqual([pasted.waypoints[1].id])
  expect(pasted.waypoints[0].v).toBe(10)
  expect(pasted.edges[0].to).toBe(pasted.waypoints[1].id)
})

it('builds a metric array and transforms only the selected points', () => {
  const grid = pointArray({ u: 10, v: 20 }, { rows: 2, columns: 3, dx: 1, dy: 2, links: 'grid' }, .05)
  expect(grid.pairs).toHaveLength(7)
  expect(grid.points.at(-1)).toEqual({ u: 50, v: 60 })
  expect(pointArray(a, { rows: 50, columns: 50, dx: 1, dy: 1 }, .05)).toBeNull()
  const turned = transformPoints(map,['a','b'],'rotate',90)
  expect(turned.waypoints[0].v).toBeCloseTo(10)
  expect(turned.waypoints[2]).toBe(c)
  expect(transformPoints(map,['a','b'],'alignX').waypoints[1].u).toBe(10)
})

it('checks directed reachability and locates disconnected roads and stale station links', () => {
  expect(reachable(map, 'a', 'c')).toBe(true)
  expect(reachable(map, 'c', 'a')).toBe(false)
  const issues = inspectMap({ ...map, stations: [{ ...station, interactionNodeIds: ['missing'] }],
    waypoints: [...map.waypoints,{ ...c, id:'d' }], edges: [...map.edges, edge('d','s1')] })
  expect(issues.some(i => i.error && i.id === 's1')).toBe(true)
  expect(issues.some(i => i.message.startsWith('Disconnected'))).toBe(true)
})


it('resizes a sampled right-angle turn after reopening without regenerating the graph', () => {
  const source = { ...map, waypoints: [a,b,{ ...c, u:20, v:20 }] }
  const rounded = roundCorner(source, 'b', 8, 2, n => Array.from({ length:n }, (_, i) => 'p' + i), 13)
  const reopened = JSON.parse(JSON.stringify({ ...source, ...rounded }))
  const turn = sampledTurn(reopened, 'b')
  expect(turn.radius).toBeCloseTo(8)
  const points = resizeTurn(turn, 12)
  expect(points).toHaveLength(13)
  expect(points[0].x).toBeCloseTo(8)
  expect(points.at(-1).y).toBeCloseTo(12)
  expect(points.map(p => p.id)).toContain('b')
  expect(resizeTurn(turn, 20)).toBeNull()
  expect(sampledTurn({ ...reopened, stations: [station] }, 'b')).toBeNull()
})

it('keeps the direction of the clicked lane on shuffled two-way sections', () => {
  const edges = [edge('b','a'), edge('b','c'), edge('c','b'), edge('a','b')]
  const section = sectionIds({ ...map, edges }, edges[3])
  expect(changeDirection(edges, section, 'one').map(e => e.id).sort()).toEqual(['ab','bc'])
})

it('rotates a point and its tolerance ellipse together without changing the source', () => {
  const tolerance = { a: .6, b: .2, theta: Math.PI / 4, extra: 7 }
  const point = { ...a, theta: 0, allowedDeviationXY: tolerance }
  const rotated = transformPoints({ ...map, waypoints: [point,b] }, ['a','b'], 'rotate', 90)
  expect(rotated.waypoints[0].theta).toBeCloseTo(Math.PI / 2)
  expect(rotated.waypoints[0].allowedDeviationXY).toEqual({ ...tolerance, theta: 3 * Math.PI / 4 })
  expect(rotated.waypoints[1]).not.toHaveProperty('allowedDeviationXY')
  expect(tolerance.theta).toBe(Math.PI / 4)
})

it('protects the endpoints of custom trajectories during group transforms', () => {
  const network = { ...map, edges: [edge('a', 'b', { trajectory: { degree: 2 } })] }
  for (const operation of ['rotate', 'alignX', 'spreadY']) {
    expect(() => transformPoints(network, ['b', 'c'], operation, 90)).toThrow(/trajectory/)
  }
})
