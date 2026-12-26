import { it, expect } from 'vitest'
import { junctionNetwork, junctionAnchor, previewJunction, buildJunction } from '../../src/lib/editor/junction'
import { connectRoadCrossings } from '../../src/lib/roadEdit'
import { smoothRoad } from '../../src/lib/editor/smoothRoad'
import { routeNetwork, checkRoute } from '../../src/lib/editor/routeCheck'

const center = { x:10,y:10 }
const config = { type:'cross', align:true, length:2, angle:0, speed:.7, direction:'both' }
const empty = { waypoints:[], stations:[], edges:[], meta:{ resolution:.5 } }
const node = (id,u,v) => ({id,u,v})
const edge = (from,to,extra={}) => ({ id:from+to,from,to,cost:3,maxSpeed:1,...extra })
const horizontal = { ...empty, waypoints:[node('a',0,10), node('b',20,10)], edges:[
  edge('a','b',{actions:[{actionId:'once'}], corridor:{leftWidth:.5,rightWidth:.3,vendor:'x'}}),edge('b','a')] }
const crossing = { ...horizontal, waypoints:[...horizontal.waypoints,node('c',10,0),node('d',10,20)],
  edges:[...horizontal.edges,edge('c','d')] }
function build(map, overrides={}) {
  const options = {...config, ...overrides}
  const preview = previewJunction(junctionNetwork(map),center,options,map.meta.resolution)
  return {...map,...buildJunction(map,preview,options,n => Array.from({length:n},(_,i) => 'p'+i))}
}

it('X and rotated T use one hub, metric arms and explicit directions', () => {
  const cross = build(empty)
  expect(cross.waypoints).toHaveLength(5)
  expect(cross.edges).toHaveLength(8)
  expect(checkRoute(routeNetwork(cross),['p1','p3'])).toMatchObject({length:4,minSpeed:.7})
  const tee = build(empty,{type:'tee',angle:90,direction:'in'})
  expect(tee.edges).toHaveLength(3)
  expect(tee.edges.every(e => e.to==='p0')).toBe(true)
  expect(tee.waypoints[1].v).toBeCloseTo(6)
  expect(build(empty,{type:'tee',flip:true}).waypoints[3].v).toBeCloseTo(6)
})

it('snaps to a real crossing and joins existing roads without duplicating metadata', () => {
  const before = structuredClone(crossing)
  expect(junctionAnchor(junctionNetwork(crossing),{x:10.3,y:9.6},1,{})).toEqual(center)
  const map = build(crossing,{type:'join'})
  expect(map.waypoints).toHaveLength(5)
  expect(map.edges).toHaveLength(6)
  expect(new Set(map.edges.map(e=>e.id)).size).toBe(6)
  expect(map.edges.flatMap(e=>e.actions || [])).toEqual([{actionId:'once'}])
  expect(map.edges.reduce((n,e)=>n+e.cost,0)).toBe(9)
  expect(map.edges.filter(e=>e.corridor?.vendor==='x')).toHaveLength(2)
  expect(checkRoute(routeNetwork(map),['c','a']).ok).toBe(true)
  expect(checkRoute(routeNetwork(map),['a','c']).ok).toBe(false)
  expect(crossing).toEqual(before)
  expect(() => build(map,{type:'join'})).toThrow(/unconnected/)
})

it('T reuses an existing arm and splits the through road in both directions', () => {
  const map = build(horizontal,{type:'tee'})
  expect(map.waypoints).toHaveLength(4)
  expect(map.edges).toHaveLength(6)
  expect(map.edges.find(e=>e.id==='ab')).toMatchObject({from:'a',to:'p0'})
  const touch = {...horizontal,waypoints:[...horizontal.waypoints,node('c',10,0),node('hub',10,10)],
    edges:[...horizontal.edges, edge('c','hub')]}
  const joined = build(touch,{type:'join'})
  expect(joined.waypoints).toEqual(touch.waypoints)
  expect(joined.edges.find(e=>e.id==='ab').to).toBe('hub')
})

it('stops arms at the first road, protects custom paths and never rewrites another crossing', () => {
  const lower = { ...horizontal, waypoints:horizontal.waypoints.map(n=>({...n,v:12})) }
  const created = build(lower,{type:'tee'})
  expect(created.waypoints.at(-1).v).toBe(12)
  expect(created.edges.find(e=>e.id==='ab').to).toBe(created.waypoints.at(-1).id)
  const custom = { ...crossing, edges:crossing.edges.map(e=>({...e,trajectory:{degree:3}})) }
  expect(() => build(custom,{type:'join'})).toThrow(/trajectory/)
  const remote = edge('e','f')
  const joined = build({...crossing,waypoints:[...crossing.waypoints,node('e',15,0),node('f',15,20)],
    edges:[...crossing.edges,remote]},{type:'join'})
  expect(joined.edges).toContainEqual(remote)
})

const a = {x:0,y:0,nodeId:'a'}, b = {x:20,y:20,nodeId:'b'}
const curve = {type:'curve',start:'continue',end:'continue',startAngle:0,endAngle:90,bend:39}
it('smooth road preserves endpoints and honors the two tangent directions and spacing', () => {
  const out = smoothRoad(a,b,curve,2,{x:0,y:1},{x:1,y:0})
  expect(out.controls[0].x).toBe(0)
  expect(out.controls[1].y).toBe(20)
  expect(out.points[0]).toBe(a)
  expect(out.points.at(-1)).toBe(b)
  for (const [i,p] of out.points.entries()) {
    if (i) expect(Math.hypot(p.x-out.points[i-1].x,p.y-out.points[i-1].y)).toBeLessThanOrEqual(2.00001)
  }
  expect(smoothRoad(a,b,{...curve,start:'custom',startAngle:180},2).error).toMatch(/folds/)
  expect(smoothRoad(a,b,curve,.0001).error).toMatch(/spacing/)
})

it('180 degree turn uses the chosen diameter and can switch sides', () => {
  const end = {x:20,y:0}
  for (const flip of [true,false]) {
    const out = smoothRoad(a,end,{...curve,type:'uturn',flip},10)
    expect(out.radius).toBe(10)
    expect(out.points[12].y).toBeCloseTo(flip ? 10 : -10)
    expect(out.points.at(-1)).toBe(end)
  }
})

it('auto-connect keeps unrelated draft records and lane order when splitting a crossing', () => {
  const orphan = edge('a','missing',{metadata:{keep:true}})
  const loop = edge('b','b')
  const [forward,backward,added] = crossing.edges
  const draft = {...crossing,edges:[forward,orphan,backward,loop,added]}
  const result = connectRoadCrossings(draft,[added],()=>['hub'])
  expect(result.edges.map(e=>e.from+'-'+e.to)).toEqual([
    'a-hub','hub-b','a-missing','b-hub','hub-a','b-b','c-hub','hub-d',
  ])
  expect(result.edges[2]).toEqual(orphan)
})
