import { describe, it, expect } from 'vitest'
import { RobotRouteList } from '../../src/api/schemas'
import { remainingStops, releasedPoints, plannedPoints, goalPoints, toPolyline, routePolylines, routeGeometry, lastKnownProgress, nextRoutePoint } from '../../src/lib/robotRoutes'

// a ─ b ─ c ─ d по оси x, шаг 10
const nodes = { a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, c: { x: 20, y: 0 }, d: { x: 30, y: 0 } }
const position = (id) => nodes[id] || null
const route = (released, extra = {}) => ({
  robotId: 'amr-01', mapId: 'm', missionId: 'm-1', stepIndex: 0,
  released: { nodes: released, edges: [] }, planned: { nodes: [], edges: [] },
  goals: ['d'], nextMissionId: null, ...extra,
})

it('distinguishes the next node from the end of the released section on legacy routes', () => {
  const { items } = RobotRouteList.parse({ items: [route(['a','b','c'], { nextMissionId: undefined })] })
  expect(items[0].nextMissionId).toBeNull()
  const geometry = routeGeometry(items[0], position)
  expect(geometry.next.id).toBe('b')
  expect(geometry.end).toEqual({ id: 'c', x: 20, y: 0 })
  expect(routeGeometry(route(['a','b','a']), position).end.id).toBe('a')
  for (const ids of [[], ['a'], ['a','b','unknown']]) expect(routeGeometry(route(ids), position).end).toBeNull()
})

describe('robotRoutes — route nodes to points on the map', () => {
  it('released line starts at the robot, not at the node it already passed', () => {
    const robotAt = { x: 14, y: 0 }
    expect(releasedPoints(route(['b', 'c', 'd']), position, robotAt)).toEqual([robotAt, nodes.c, nodes.d])
  })

  it('without the robot position — from the last passed node', () => {
    expect(releasedPoints(route(['b', 'c']), position)).toEqual([nodes.b, nodes.c])
  })

  it('robot on the step node — no line', () => {
    expect(releasedPoints(route(['d']), position, { x: 30, y: 0 })).toEqual([])
  })

  it('nodes missing on the open map are skipped', () => {
    expect(releasedPoints(route(['b', 'gone', 'd']), position, { x: 10, y: 0 })).toEqual([{ x: 10, y: 0 }, nodes.d])
  })

  it('planned continues from the end of released', () => {
    const r = route(['a', 'b'], { planned: { nodes: ['c', 'd'], edges: [] } })
    expect(plannedPoints(r, position)).toEqual([nodes.b, nodes.c, nodes.d])
    expect(plannedPoints(route(['a', 'b']), position)).toEqual([])
  })

  it('draws the boundary node returned by FMS only once when a plan starts at the last released node', () => {
    const r = route(['a', 'b'], { planned: { nodes: ['b', 'c', 'd'], edges: ['bc', 'cd'] } })
    expect(plannedPoints(r, position)).toEqual([nodes.b, nodes.c, nodes.d])
    const boundaryOnly = route(['a', 'b'], { planned: { nodes: ['b'], edges: [] } })
    expect(routePolylines(plannedPoints(boundaryOnly, position))).toEqual([])
  })

  it('draws only contiguous route segments with coordinates on the open map', () => {
    const r = route(['a', 'b', 'missing', 'c', 'd'], {
      planned: { nodes: ['missing', 'a', 'b'], edges: [] },
    })
    const robotAt = { x: 4, y: 2 }
    expect(routePolylines(releasedPoints(r, position, robotAt, { keepGaps: true })))
      .toEqual(['4,2 10,0', '20,0 30,0'])
    expect(routePolylines(plannedPoints(r, position, { keepGaps: true }))).toEqual(['0,0 10,0'])
    expect(routePolylines(releasedPoints(route(['a', 'missing']), position, robotAt, { keepGaps: true })))
      .toEqual([])
  })

  it('goals with positions, unknown goals skipped', () => {
    expect(goalPoints(route(['a'], { goals: ['b', 'nope', 'd'] }), position))
      .toMatchObject([{ id: 'b', x: 10, y: 0, steps: [1] }, { id: 'd', x: 30, y: 0, steps: [3] }])
  })

  it('polyline points attribute', () => {
    expect(toPolyline([nodes.a, nodes.b])).toBe('0,0 10,0')
    expect(toPolyline([])).toBe('')
  })
})

describe('Live Map traffic overlays', () => {
  it('distinguishes confirmed, last known and legacy progress', () => {
    for (const progressSource of [undefined, null, 'mission_stream', 'scoped_read'])
      expect(lastKnownProgress({ progressSource })).toBe(false)
    for (const progressSource of ['last_known', 'future_source'])
      expect(lastKnownProgress({ progressSource })).toBe(true)
  })

  it('does not combine a previous route with a new mission step', () => {
    const path = route(['a','b'], {progressSource:'mission_stream'})
    expect(lastKnownProgress(path, {currentStep:0})).toBe(false)
    expect(lastKnownProgress(path, {currentStep:1})).toBe(true)
  })

  it('distinguishes a released node from a pending node with either plan boundary format', () => {
    expect(nextRoutePoint(route(['a','b']))).toEqual({ id:'b', pending:false })
    for (const planned of [['a','b'], ['b']]) {
      expect(nextRoutePoint(route(['a'], { planned:{ nodes:planned } }))).toEqual({ id:'b', pending:true })
    }
    expect(nextRoutePoint(route(['a'], { planned:{ nodes:['a'] } }))).toBeNull()
  })

  it('reuses the graph across position updates and keeps gaps and the original start', () => {
    const data = route(['a','b','missing','c','d'], { goals:['b','unknown','d'] })
    let reads = 0
    const shape = routeGeometry(data, id => { reads++; return position(id) })
    const count = reads
    expect(shape.releasedFrom()).toEqual(['0,0 10,0','20,0 30,0'])
    expect(shape.releasedFrom({x:4,y:7})).toEqual(['4,7 10,0','20,0 30,0'])
    expect(reads).toBe(count)
    expect(shape.goals.map(g => [g.id,g.current,g.final])).toEqual([['b',true,false],['d',false,true]])
  })

  it('never promotes a later node to next or final when coordinates are missing', () => {
    const data = route(['a','missing','c','d'], {goals:['b','missing']})
    const shape = routeGeometry(data, position)
    expect(shape.next).toBeNull()
    expect(shape.goals[0].final).toBe(false)
    expect(shape.releasedFrom({x:2,y:4})).toEqual(['20,0 30,0'])
  })
})

it('keeps individual actions for repeated stops and never borrows an action from a different target', () => {
  const snapshot = route(['a'], { stepIndex:1, goals:['a','b','a'] })
  const mission = { currentStep:1, steps:['d','a','c','a'].map((nodeId,i) => ({ nodeId, actions:[{ actionType:'a'+i }] })) }
  expect(goalPoints(snapshot,position)).toMatchObject([
    {id:'a',steps:[2,4],current:true,final:true}, {id:'b',steps:[3],current:false,final:false},
  ])
  expect(remainingStops(snapshot,mission)).toEqual([
    { id:'a', number:2, actions:[{ actionType:'a1' }] },
    { id:'b', number:3, actions:null },
    { id:'a', number:4, actions:[{ actionType:'a3' }] },
  ])
  expect(remainingStops(null,mission).map(stop => stop.id)).toEqual(['a','c','a'])
  expect(remainingStops(null,null)).toEqual([])
})
