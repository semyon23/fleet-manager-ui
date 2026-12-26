import { describe, expect, it } from 'vitest'
import { labelLayout, mapRoads, metricGrid, nearestHeading, wheelFactor } from '../../src/lib/liveMap'

describe('Live Map geometry', () => {
  it('keeps wheel motion proportional, reversible and bounded for each delta mode', () => {
    expect(wheelFactor(-100, 0)).toBeCloseTo(1.12)
    expect(wheelFactor(100, 0) * wheelFactor(-100, 0)).toBeCloseTo(1)
    expect(wheelFactor(0, 0)).toBe(1)
    expect(wheelFactor(-1, 0)).toBeLessThan(1.002)
    expect(wheelFactor(-3, 1)).toBeCloseTo(wheelFactor(-96, 0))
    expect(wheelFactor(1, 2)).toBeCloseTo(wheelFactor(200, 0))
    expect(wheelFactor(-10000, 0)).toBe(wheelFactor(-240, 0))
  })

  it('uses the same physical distance for the scale bar and the major grid cell', () => {
    expect(metricGrid(.05, 1)).toEqual({ metres: 5, size: 100, screen: 100 })
    for (const zoom of [.25, .6, 1, 2, 5]) {
      const grid = metricGrid(.032, 1 / zoom)
      expect(grid.screen).toBeCloseTo(grid.size * zoom)
      expect(grid.size * .032).toBeCloseTo(grid.metres)
      expect(grid.screen).toBeGreaterThanOrEqual(64)
      expect(grid.screen).toBeLessThanOrEqual(160)
    }
    expect(metricGrid(undefined, 1)).toBeNull()
  })

  it('turns across north and the ±180° seam without a full revolution', () => {
    expect(nearestHeading(179, -179)).toBe(181)
    expect(nearestHeading(-179, 179)).toBe(-181)
    expect(nearestHeading(719, 1)).toBe(721)
    expect(nearestHeading(-540, -179)).toBe(-539)
  })

  it('pairs opposite lanes, skips missing points and retains the one-way heading', () => {
    const roads = mapRoads({
      waypoints: [{ id: 'a', u: 10, v: 5 }, { id: 'b', u: 40, v: 5 }],
      stations: [{ id: 'c', u: 40, v: 25 }],
      edges: [['a', 'b'], ['b', 'a'], ['c', 'b'], ['c', 'b'], ['a', 'a'], ['a', 'gone']]
        .map(([from, to]) => ({ from, to })),
    }, 60)
    expect(roads).toHaveLength(2)
    expect(roads[0]).toMatchObject({ twoWay: true, x: 70, y: 65, length: 30 })
    expect(roads[1]).toMatchObject({ twoWay: false, angle: -90 })
  })

  it('keeps names clear of stations and other chassis and respects independent label switches', () => {
    const a = { id: 'AMR-01', px: 0, py: 0, robot: { mission: 'M-1' } }
    const b = { id: 'AMR-02', px: 0, py: 50, robot: {} }
    const both = { robotLabels: true, missions: true }
    const layout = labelLayout([a, b], [{ x: 0, y: -40 }], 1, 38, both)
    expect(layout.get(a.id).nameAt).toMatch(/ 0\)$/)
    expect(layout.get(a.id).missionAt).not.toEqual(layout.get(a.id).nameAt)
    expect(layout.get(b.id).nameAt).toBeTruthy()
    expect(labelLayout([a], [], 1, 38, { missions: true }).get(a.id).nameAt).toBeUndefined()
    expect(labelLayout([a], [], 1, 38, { robotLabels: true }).get(a.id).missionAt).toBeUndefined()
  })
})
