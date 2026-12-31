// Roads are a view over the existing directed edges. Never persist an editor-only road ID.
import { sampledTurn } from './turn'
import { remapApproaches } from './stationLinks'
import { reserveEdgeId, isPlainPoint } from '../roadEdit'

const nodePairs = (edges, id) => edges.filter(e => e.from === id || e.to === id)
const otherEnd = (edge, id) => edge.from === id ? edge.to : edge.from

export function sectionIds(map, seed) {
  const adjacency = new Map()
  const stops = new Set(map.stations.flatMap(s => [s.id, ...s.interactionNodeIds]))
  for (const e of map.edges) {
    for (const id of [e.from, e.to]) {
      if (!adjacency.has(id)) adjacency.set(id, new Map())
      const links = adjacency.get(id)
      const other = otherEnd(e, id)
      if (!links.has(other)) links.set(other, [])
      links.get(other).push(e.id)
    }
  }
  const result = new Set([seed.id, ...adjacency.get(seed.from).get(seed.to)])
  const byId = new Map(map.edges.map(e => [e.id, e]))
  for (let [prev, cur] of [[seed.from, seed.to], [seed.to, seed.from]]) {
    const seenFromStart = cur === seed.from
    while (!stops.has(cur) && adjacency.get(cur)?.size === 2) {
      const [next, ids] = [...adjacency.get(cur)].find(([id]) => id !== prev)
      if (result.has(ids[0])) break
      // Keep the direction of the clicked lane first, even on an unordered graph.
      const forward = ids.find(id => byId.get(id).from === (seenFromStart ? next : cur))
      if (forward) result.add(forward)
      for (const id of ids) result.add(id)
      prev = cur
      cur = next
    }
  }
  return [...result]
}

function canRedirect(edge) {
  return !edge.trajectory && !edge.actions?.length
}

function reversed(edge, id) {
  const next = { ...edge, id, from: edge.to, to: edge.from }
  if (edge.corridor) {
    const { leftWidth, rightWidth } = edge.corridor
    next.corridor = { ...edge.corridor, leftWidth: rightWidth, rightWidth: leftWidth }
  }
  return next
}

export function changeDirection(edges, ids, mode) {
  const selected = new Set(ids)
  const rank = new Map(ids.map((id,i) => [id, i]))
  const used = new Set(edges.map(e => e.id))
  const key = e => JSON.stringify([e.from, e.to])
  const existing = new Map(edges.map(e => [key(e), e]))
  const additions = [], removed = new Set()
  const result = edges.map(e => {
    if (!selected.has(e.id)) return e
    const reverse = reversed(e, e.id)
    const opposite = existing.get(key(reverse))
    if (mode === 'one') {
      if (opposite && (!selected.has(opposite.id) || rank.get(e.id) < rank.get(opposite.id))) {
        if (!canRedirect(opposite)) throw Error('Review actions or custom trajectories before removing a direction.')
        removed.add(opposite.id)
      }
    } else if (mode === 'both' && !opposite) {
      if (!canRedirect(e)) throw Error('Create the reverse road manually for actions or custom trajectories.')
      additions.push({ ...reverse, id: reserveEdgeId(reverse.from, reverse.to, used) })
      existing.set(key(reverse), reverse)
    } else if (mode === 'reverse') {
      if (opposite && !selected.has(opposite.id)) throw Error('The reverse road already exists. Select both directions.')
      if (!canRedirect(e)) throw Error('Review actions or custom trajectories before reversing.')
      return reverse
    }
    return e
  })
  return result.filter(e => !removed.has(e.id)).concat(additions)
}

// Split both directions in the same operation. Entry cost and actions apply only once.
export function splitRoad(map, edge, point) {
  if ([...map.waypoints, ...map.stations].some(n => Math.hypot(n.u - point.u, n.v - point.v) < 1e-6)) {
    throw Error('A point already exists at the midpoint.')
  }
  const transit = new Set(map.waypoints.filter(w => w.compassNode?.usage === 'transit').map(w => w.id))
  if (transit.has(edge.from) && transit.has(edge.to)) {
    point = { ...point, compassNode:{ version:1, usage:'transit' } }
    // A chord midpoint would make the original circle impossible to recognize.
    const turn = sampledTurn(map, edge.from) || sampledTurn(map, edge.to)
    if (turn && [edge.from, edge.to].every(id => turn.ids.includes(id))) {
      const a = turn.pos.get(edge.from), b = turn.pos.get(edge.to)
      const dx = (a.x+b.x)/2-turn.center.x, dy = (a.y+b.y)/2-turn.center.y
      const scale = turn.radius / Math.hypot(dx,dy)
      point.u = turn.center.x + dx*scale
      point.v = turn.center.y + dy*scale
    }
  }
  const used = new Set(map.edges.map(e => e.id))
  const edges = map.edges.flatMap(e => {
    if (!((e.from === edge.from && e.to === edge.to) || (e.from === edge.to && e.to === edge.from))) return [e]
    if (e.trajectory) throw Error('Cannot split a custom trajectory.')
    const next = { ...e, id: reserveEdgeId(point.id, e.to, used), from: point.id, cost: 0 }
    delete next.actions
    return [{ ...e, to: point.id }, next]
  })
  return { edges, waypoints: [...map.waypoints, point] }
}

export function mergeRoad(map, point) {
  const incident = nodePairs(map.edges, point.id)
  const ends = [...new Set(incident.map(e => otherEnd(e, point.id)))]
  const a = [...map.waypoints, ...map.stations].find(n => n.id === ends[0])
  const b = [...map.waypoints, ...map.stations].find(n => n.id === ends[1])
  if (ends.length !== 2 || !a || !b || !isPlainPoint(point) ||
      map.stations.some(s => s.interactionNodeIds.includes(point.id))) {
    throw Error('Select a plain point between two sections. Station links and junctions are protected.')
  }
  const distance = (x, y) => Math.hypot(x.u - y.u, x.v - y.v)
  if (distance(a, point) + distance(point, b) - distance(a, b) > 1e-6) {
    throw Error('Only straight sections can be merged without changing their shape.')
  }
  const edges = map.edges.filter(e => !incident.includes(e))
  const profile = ({ id, from, to, actions, cost, ...rest }) => JSON.stringify(Object.keys(rest).sort().map(key => [key, rest[key]]))
  const incoming = incident.filter(e => e.to === point.id)
  if (incoming.length * 2 !== incident.length || new Set(incoming.map(e => e.from)).size !== incoming.length) {
    throw Error('Directions must match on both sections.')
  }
  for (const e of incoming) {
    const next = incident.filter(f => f.from === point.id && f.to !== e.from)
    const f = next[0]
    if (next.length !== 1 || !canRedirect(e) || !canRedirect(f) || profile(e) !== profile(f) ||
        edges.some(x => x.from === e.from && x.to === f.to)) {
      throw Error('Directions and properties must match. Actions and trajectories are protected.')
    }
    edges.push({ ...e, to: f.to, cost: (e.cost || 0) + (f.cost || 0) })
  }
  return { edges, waypoints: map.waypoints.filter(w => w.id !== point.id) }
}

export function renameNode(map, oldId, id) {
  const replace = value => value === oldId ? id : value
  return {
    waypoints: map.waypoints.map(w => w.id === oldId ? { ...w, id } : w),
    edges: map.edges.map(e => ({ ...e, from: replace(e.from), to: replace(e.to) })),
    stations: map.stations.map(s => remapApproaches(s, replace)),
  }
}
