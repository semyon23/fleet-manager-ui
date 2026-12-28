import { describe, expect, it } from 'vitest'
import { missionDestinations, stepPins } from '../../src/lib/missionDestinations'
import { objectsAt } from '../../src/lib/mapInspection'
import { defaultLayers } from '../../src/lib/mapLayers'
import { readMapFile } from '../../src/lib/mapFiles'
import { cases } from '../fixtures/node-traffic/cases.json'

const maps = import.meta.glob('../fixtures/node-traffic/maps/*.json', { eager: true, import: 'default' })

describe('Mission destinations', () => {
  for (const {file, expected} of cases) it('reads without changing ' + file, () => {
    const map = readMapFile(JSON.stringify(maps['../fixtures/node-traffic/' + file]))
    const before = structuredClone(map)
    const result = missionDestinations(map)
    expect(result.items).toHaveLength(map.waypoints.length + map.stations.length)
    for (const point of result.items) {
      expect(result.nodes.get(point.id)).toBe(point)
      expect(point.problem).toBe(result.problem(point.id))
    }
    if (expected.invalidDestination) expect(result.nodes.get(expected.invalidDestination).problem).toBeTruthy()
    if (expected.noImplicitMigration) expect(result.items.every(p => !p.problem)).toBe(true)
    if (expected.status === 'ok') expect(result.invalid).toBeFalsy()
    expect(map).toEqual(before)
  })

  it('distinguishes overlapping destinations and retains all visits after reordering', () => {
    const map = { meta: {resolution: 0.1}, edges: [],
      waypoints: [{id: 'A', u: 10, v: 5}, {id: 'B', u: 40, v: 7}],
      stations: [{id: 'S', name: 'Loading', kind: 'loading', u: 10, v: 5, interactionNodeIds: ['A', 'B']}] }
    const result = missionDestinations(map)
    expect(objectsAt(result, {x: 10, y: 5}, 1, defaultLayers).map(p => p.id)).toEqual(['S', 'A'])
    expect(result.problem('S')).toBe('')
    const steps = ['S', 'B', 'S', 'A', null, 'removed'].map(nodeId => ({nodeId}))
    expect(stepPins(steps, result.nodes).map(p => p.indices)).toEqual([[0, 2, 3], [1]])
    steps.reverse()
    expect(stepPins(steps, result.nodes).map(p => p.indices)).toEqual([[2, 3, 5], [4]])
  })
})
