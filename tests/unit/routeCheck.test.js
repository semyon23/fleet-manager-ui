import { it, expect } from 'vitest'
import { checkRoute, routeNetwork } from '../../src/lib/editor/routeCheck'

const nodes = ['a','b','c','d'].map((id,i) => ({ id, u: i*10, v: i===1 ? 10 : 0 }))
const edge = (from,to,fields={}) => ({ id:from+to, from,to, maxSpeed:1, cost:0, ...fields })
const network = (edges,stations=[]) => routeNetwork({ meta:{resolution:.1}, waypoints:nodes, edges, stations })
const station = { id:'s', u:40, v:30, kind:'loading', interactionNodeIds:['b','c'] }

it('uses road cost and speed in Fastest, distance in Shortest, without mutating input', () => {
  const edges = [edge('a','c',{cost:3}), edge('a','b',{maxSpeed:.5}), edge('b','c',{cost:-2})]
  const before = structuredClone(edges)
  const graph = network(edges)
  const trip = checkRoute(graph,['a','c'])
  expect(trip.length).toBeCloseTo(2*Math.SQRT2)
  expect(trip.minSpeed).toBe(.5)
  expect(trip.seconds).toBeCloseTo(3*Math.SQRT2)
  expect(trip.weight).toBe(trip.seconds)
  expect(trip.roads.map(r=>r.edge.id)).toEqual(['ab','bc'])
  expect(checkRoute(graph,['a','c'],'shortest')).toMatchObject({length:2, seconds:2, weight:5})
  expect(edges).toEqual(before)
})

it('preserves ordered stops and chooses a viable approach for the following leg', () => {
  const graph = network([edge('a','b'),edge('a','c'),edge('c','d')],[station])
  expect(checkRoute(graph,['a','s']).stops).toEqual(['a','b'])
  const via = checkRoute(graph,['a','s','c','d'])
  expect(via.stops).toEqual(['a','c','c','d'])
  expect(via.roads.map(r => r.edge.id)).toEqual(['ac','cd'])
  expect(checkRoute(graph,['s','d']).length).toBe(1)
  expect(checkRoute(graph,['a','b','d'])).toMatchObject({ok:false,leg:2})
})

it('routes directly to a station on the road and explains missing approaches', () => {
  const graph = network([edge('a','s'),edge('a','b')],[station])
  expect(checkRoute(graph,['a','s']).stops).toEqual(['a','s'])
  const missing = network([], [{ ...station, interactionNodeIds:['gone'] }])
  expect(checkRoute(missing,['a','s']).reason).toMatch(/approach/)
  expect(checkRoute(missing,['a','gone']).reason).toMatch(/no longer exists/)
})

it('identifies reverse-only, isolated, disconnected and speed-zero boundaries', () => {
  const graph = network([edge('a','b'),edge('b','c',{maxSpeed:0})])
  expect(checkRoute(graph,['b','a']).reason).toMatch(/reverse/)
  expect(checkRoute(graph,['a','d']).reason).toMatch(/isolated/)
  const closed = checkRoute(graph,['a','c'])
  expect(closed.reason).toMatch(/closed/)
  expect(closed.blocked.map(r => r.edge.id)).toEqual(['bc'])
  expect(closed.reached).toEqual(new Set(['a','b']))
  const split = network([edge('a','b'),edge('c','d'),edge('b','ghost')])
  expect(checkRoute(split,['a','d']).reason).toMatch(/Disconnected/)
})

it('handles parallel edges, zero-length trips, cycles and incomplete inputs', () => {
  const graph = network([edge('a','b'),edge('a','b',{id:'fast',maxSpeed:3}),edge('b','a')])
  expect(checkRoute(graph,['a','b']).roads[0].edge.id).toBe('fast')
  expect(checkRoute(graph,['a','a'])).toMatchObject({ok:true,roads:[],length:0,stops:['a','a']})
  expect(checkRoute(graph,['a',null])).toBeNull()
  expect(checkRoute(graph,['a','b','a']).roads).toHaveLength(2)
})
