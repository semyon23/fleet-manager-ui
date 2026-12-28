import { describe, expect, it } from 'vitest'
import { backup, copyPayload, readMapFile } from '../../src/lib/mapFiles'
import { assertPublishable, changeRules, connectionChanges, destinationError, pointRules, trafficIssues } from '../../src/lib/nodeTraffic'
import { checkRoute, routeNetwork } from '../../src/lib/editor/routeCheck'
import { sampledTurn, resizeTurn, reshapeTurn } from '../../src/lib/editor/turn'
import { splitRoad, mergeRoad } from '../../src/lib/editor/network'
import { cases } from '../fixtures/node-traffic/cases.json'

const maps = import.meta.glob('../fixtures/node-traffic/maps/*.json', {eager:true, import:'default'})
const read = i => readMapFile(JSON.stringify(maps['../fixtures/node-traffic/' + cases[i-1].file]))
const at = (map,id) => map.waypoints.find(p => p.id === id)
const transit = { version:1, usage:'transit' }
const reserve = n => Array.from({length:n}, (_,i) => 'extra' + i)

describe('compassNode v1 · reference maps', () => {
  for (const [i,{file,expected}] of cases.entries()) it(file, () => {
    const map = read(i+1)
    const source = structuredClone(map)
    const errors = trafficIssues(map).filter(item => item.error)
    expect(errors.length === 0).toBe(expected.status === 'ok')
    if (errors.length) expect(() => assertPublishable(map)).toThrow()
    else assertPublishable(map)
    expect(readMapFile(JSON.stringify(backup(map)))).toEqual(source)
    const copy = copyPayload(map, 'Copy', 'new')
    for (const p of source.waypoints) expect(at(copy,p.id).compassNode).toEqual(p.compassNode)
    expect(copy.stations).toEqual(source.stations)
    expect(map).toEqual(source)
  })
  it('does not migrate an unmarked point with two neighbours', () => {
    const m = read(1)
    expect(pointRules(at(m,'M')).usage).toBe('automatic')
    expect(checkRoute(routeNetwork(m),['A','M']).ok).toBe(true)
    expect(at(m,'M')).not.toHaveProperty('compassNode')
  })
  for (const i of [2,3,4]) it('preserves both directions and the stop boundaries · ' + i, () => {
    const map = read(i), graph = routeNetwork(map)
    const {transitCount,route,invalidDestination} = cases[i-1].expected
    for (const pair of [route,[...route].reverse()]) {
      const result = checkRoute(graph,pair)
      expect(result.roads).toHaveLength(transitCount+1)
      expect(result.roads.slice(1).every(r => destinationError(r.a))).toBe(true)
    }
    expect(checkRoute(graph,['C',invalidDestination]).ok).toBe(false)
    expect(checkRoute(graph,[invalidDestination,'D']).ok).toBe(true)
    const turn = sampledTurn(map,'arcMid')
    expect(turn.ids).toHaveLength(transitCount)
    const moved = resizeTurn(turn,50)
    const patch = reshapeTurn(map,turn,moved,i===2 ? 20 : 7,reserve)
    const changed = readMapFile(JSON.stringify(backup({...map,waypoints:patch.waypoints,edges:patch.edges})))
    expect(sampledTurn(changed,'arcMid').radius).toBeCloseTo(50)
    expect(checkRoute(routeNetwork(changed),['D','C']).ok).toBe(true)
    const edge = changed.edges.find(e => e.from==='arcMid')
    const split = splitRoad(changed,edge,{id:'split',u:0,v:0})
    expect(at(split,'split').compassNode).toEqual(transit)
    expect(sampledTurn({...changed,...split},'arcMid').radius).toBeCloseTo(50)
    expect(() => mergeRoad({...changed,...split},at(split,'split'))).toThrow()
  })
  it('keeps waiting, parking, shared approaches and direct addresses distinct', () => {
    const m = read(5), graph = routeNetwork(m)
    const {approaches,stationTypes} = cases[4].expected
    for (const [id,ids] of Object.entries(approaches)) expect(graph.approaches(id)).toEqual(ids)
    for (const [id,type] of Object.entries(stationTypes)) expect(graph.nodes.get(id).compassStation.type).toBe(type)
    at(m,'P2').compassNode.missionDestination = 'forbidden'
    expect(routeNetwork(m).approaches('park')).toEqual(['P1'])
    expect(routeNetwork(m).destinationProblem('load')).toContain('load')
  })
  it('finds an allowed detour, admits X as endpoint and rejects a fictitious via X', () => {
    const m = read(6), graph = routeNetwork(m)
    const expected = cases[5].expected
    for (const path of [expected.routeFromAToB,expected.routeFromAToX,expected.routeFromXToB]) {
      const result = checkRoute(graph,[path[0],path.at(-1)])
      expect([path[0],...result.roads.map(r => r.b.id)]).toEqual(path)
    }
    expect(checkRoute(graph,['A','X','B']).ok).toBe(false)
    expect(graph.destinationProblem('U')).toContain('U')
    const updated = changeRules(m,['X'],'rotationInPlace','forbidden')
    expect(at(updated,'X').compassNode.extensionExample).toEqual(at(m,'X').compassNode.extensionExample)
  })
  it('reports all incompatible fields, actions, branches and station links', () => {
    const issues = trafficIssues(read(7))
    const reasons = issues.filter(i=>i.id==='T').map(i=>i.message).join(' ')
    for (const term of ['conflicts','approach','Action','Branch']) expect(reasons).toContain(term)
    expect(issues.some(i=>i.id==='W' && i.error)).toBe(true)
  })
  it('does not reinterpret unsupported versions', () => {
    const m = read(8)
    expect(checkRoute(routeNetwork(m),['A','B']).ok).toBe(false)
    expect(() => changeRules(m,['T'],'usage','automatic')).toThrow(/T.*99/)
    expect(at(m,'T').compassNode.version).toBe(99)
  })
  it('does not classify a spur as parking', () => {
    const m = read(9)
    expect(m.stations.filter(s => s.kind==='parking')).toEqual([])
    expect([...new Set(routeNetwork(m).links.get('n067').map(l=>l.next))]).toEqual(['n053'])
  })
})

it('rejects a conflicting batch atomically, enforces both inbound directions and protects linked Transit', () => {
  const m = read(1), before = structuredClone(m)
  expect(() => changeRules(m,['A','M'],'usage','transit')).toThrow(/A ·/)
  expect(m).toEqual(before)
  const waypoints = changeRules(m,['M'],'usage','transit').waypoints
  const road = {...m,waypoints,edges:[{from:'A',to:'M'},{from:'M',to:'B'}]}
  assertPublishable(road)
  expect(() => assertPublishable({...road,edges:[...road.edges,{from:'B',to:'M'}]})).toThrow(/passage/)
  expect(connectionChanges(road,{...road,edges:[...road.edges,{from:'M',to:'X'}]})).toEqual(['M'])
  expect(connectionChanges(road,{...road,stations:[{id:'s',interactionNodeIds:['M']}]})).toEqual(['M'])
  expect(changeRules(road,['M'],'usage','waypoint').waypoints.find(w=>w.id==='M').compassNode.usage).toBe('waypoint')
})

it('retains the lane profiles and total cost, protects explicit extensions from resampling', () => {
  const map = read(2)
  const inner = map.edges.filter(e => !['C','D'].includes(e.from) && !['C','D'].includes(e.to))
  for (const e of inner) e.corridor = {leftWidth:.6,rightWidth:.3,extra:'v1'}
  inner[0].cost = 12
  const turn = sampledTurn(map,'arcMid')
  const result = reshapeTurn(map,turn,resizeTurn(turn,55),12,reserve)
  expect(result.edges.reduce((n,e)=>n+e.cost,0)).toBe(12)
  expect(result.edges.filter(e=>e.corridor?.extra==='v1')).toHaveLength(22)
  inner[0].maxSpeed = .1
  expect(() => reshapeTurn(map,turn,resizeTurn(turn,55),8,reserve)).toThrow(/profile/)
  at(map,'arcMid').compassNode.custom = true
  expect(sampledTurn(map,'arcMid')).toBeNull()
})

it('rejects unsupported values and preserves explicit settings until a conversion is accepted', () => {
  const map = read(1)
  const w = at(map,'M')
  w.compassNode = {version:1,usage:'automatic',missionDestination:'future'}
  expect(() => assertPublishable(map)).toThrow(/M.*future/)
  w.compassNode.missionDestination = 'allowed'
  expect(() => changeRules(map,['M'],'plannedStop','forbidden')).toThrow(/requires a stop/)
  expect(changeRules(map,['M'],'usage','transit').reset).toEqual(['M · Mission destination = allowed'])
  expect(w.compassNode.missionDestination).toBe('allowed')
})

it('does not highlight a forbidden exit as reachable or blame it for a disconnected target', () => {
  const m = read(6)
  m.edges = m.edges.filter(e=>e.from!=='U' && e.to!=='U')
  m.waypoints.push({id:'outside',u:1000,v:1000},{id:'other',u:1100,v:1000})
  m.edges.push({id:'extra',from:'outside',to:'other'})
  const graph = routeNetwork(m)
  const result = checkRoute(graph,['A','B'])
  expect(result.reason).toMatch(/Through traffic forbidden.*X/)
  expect(result.accessible.some(r=>r.a.id==='X')).toBe(false)
  expect(checkRoute(graph,['A','other']).reason).toMatch(/Disconnected/)
})
