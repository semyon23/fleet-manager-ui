import { describe, expect, it } from 'vitest'
import { inspectionIndex, routeReferences } from '../../src/lib/mapInspection'
import { profiles } from '../../src/lib/mapProfiles'
import { sharedRouteSections } from '../../src/lib/sharedRoutes'

const edge = id => ({ id, from: id[0], to: id[1] })
const map = {
  waypoints: ['A', 'B', 'C'].map((id, i) => ({ id, u: i * 10, v: 10 })),
  edges: ['AB', 'BA', 'BC'].map(edge),
}
const segment = (nodes = '', edges = []) => ({ nodes: [...nodes], edges })
const route = (robotId, released, planned = segment()) => ({ robotId, released, planned, goals: ['C'] })
const first = route('R1', segment('AB', ['AB']), segment('BC', ['BC']))

function shared(routes, { active = routes, layers = {}, selected, floor = map } = {}) {
  return sharedRouteSections(inspectionIndex(floor), routeReferences(routes), new Set(active),
    { ...profiles.Traffic, ...layers }, selected)
}

describe('shared FMS routes', () => {
  it('distinguishes released and planned overlap, without editing the graph or routes', () => {
    const routes = [first, route('R2', segment('ABC', ['AB', 'BC']))]
    const before = structuredClone({ routes, map })
    const { nodes, roads } = shared(routes)
    expect(roads.map(r => [r.road.from, r.opposite, r.planned])).toEqual([['A', false, false], ['B', false, true]])
    expect(Object.fromEntries(nodes.map(n => [n.node.id, n.planned]))).toEqual({ A: false, B: false, C: true })
    expect({ routes, map }).toEqual(before)
  })

  it('marks opposing travel only when two distinct robots report it', () => {
    const back = segment('BA', ['BA'])
    expect(shared([first, route('R2', back)]).roads).toMatchObject([{ opposite: true, planned: false }])
    expect(shared([first, route('R2', segment(), back)]).roads).toMatchObject([{ opposite: true, planned: true }])
    const loop = route('R1', segment('ABABA', ['AB', 'BA', 'AB', 'BA']))
    expect(shared([loop, loop, route('R1', back)])).toEqual({ nodes: [], roads: [] })
  })

  it('does not connect different parallel lanes or guess a reverse pair', () => {
    const floor = { ...map, edges: [...map.edges, edge('AB2')] }
    for (const id of ['AB2', 'BA']) {
      expect(shared([first, route('R2', segment(id.slice(0, 2), [id]))], { floor }).roads).toEqual([])
    }
    expect(shared([first, { ...first, robotId: 'R2' }], { floor }).roads).toHaveLength(2)
  })

  it('ignores goals, missing IDs and geometric coincidences without explicit edges', () => {
    const missing = route('R2', segment('ABX', ['XX']))
    const overlap = shared([first, missing, { ...missing, robotId: 'R3' }])
    expect(overlap.roads).toEqual([])
    expect(overlap.nodes.map(n => n.node.id)).toEqual(['A', 'B'])
  })

  it('respects eligible routes, visible parts and selected robot scope', () => {
    const second = route('R2', segment('BC', ['BC']))
    const routes = [first, second]
    expect(shared(routes, { active: [second] })).toEqual({ nodes: [], roads: [] })
    expect(shared(routes, { layers: { planned: false } }).roads).toEqual([])
    const layers = { routeMode: 'selected' }
    expect(shared(routes, { layers, selected: 'other' })).toEqual({ nodes: [], roads: [] })
    expect(shared(routes, { layers, selected: 'R1' }).roads).toHaveLength(1)
  })

  it('keeps the selected planned route dashed when two other robots are released', () => {
    const issued = segment('BC', ['BC'])
    const routes = [first, route('R2', issued), route('R3', issued)]
    expect(shared(routes).roads[0].planned).toBe(false)
    const focused = shared(routes, { layers: { routeMode: 'selected' }, selected: 'R1' })
    expect(focused.roads[0].planned).toBe(true)
    expect(focused.nodes.find(n => n.node.id === 'C').planned).toBe(true)
  })
})
