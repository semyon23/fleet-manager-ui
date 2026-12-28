import { arcThrough3, sampleArc, unitVector } from '../geometry'
import { isGeometryPoint, reserveEdgeId } from '../roadEdit'

// Recognize a sampled fillet from its geometry, including after reloading a legacy map.
// Only a single unbranched arc between two tangent straights can be resized this way.
export function sampledTurn(map, id) {
  const pos = new Map(map.waypoints.map(w => [w.id, { x: w.u, y: w.v }]))
  const links = new Map()
  const fixed = new Set(map.stations.flatMap(s => s.interactionNodeIds))
  for (const w of map.waypoints) if (!isGeometryPoint(w)) fixed.add(w.id)
  for (const e of map.edges) {
    for (const n of [e.from, e.to]) {
      if (!links.has(n)) links.set(n, new Set())
      links.get(n).add(n === e.from ? e.to : e.from)
      if (e.actions?.length || e.trajectory) fixed.add(n)
    }
  }
  if (links.get(id)?.size !== 2 || fixed.has(id)) return null
  const neighbours = [...links.get(id)]
  const [a, b] = neighbours.map(k => pos.get(k))
  if (!a || !b) return null
  const arc = arcThrough3(a, pos.get(id), b)
  if (!arc || Math.abs(arc.sweep) >= Math.PI) return null
  const center = { x: arc.cx, y: arc.cy }
  const seen = new Set([id])
  const arms = []
  for (const start of neighbours) {
    let prev = id, cur = start
    const points = []
    while (true) {
      if (seen.has(cur) || fixed.has(cur) || links.get(cur)?.size !== 2) return null
      seen.add(cur)
      points.push(cur)
      const next = [...links.get(cur)].find(k => k !== prev)
      const p = pos.get(cur), q = pos.get(next)
      if (!q) return null
      if (Math.abs(Math.hypot(q.x - center.x, q.y - center.y) - arc.r) > 1e-5) {
        const d = unitVector(p, q), normal = unitVector(center, p)
        if (!d || !normal || Math.abs(d.x * normal.x + d.y * normal.y) > 1e-5) return null
        arms.push({ points, p, q, d })
        break
      }
      prev = cur
      cur = next
    }
  }
  const [left, right] = arms
  const det = left.d.x * right.d.y - left.d.y * right.d.x
  if (Math.abs(det) < 1e-6) return null
  const dx = right.p.x - left.p.x, dy = right.p.y - left.p.y
  const t = (dx * right.d.y - dy * right.d.x) / det
  const corner = { x: left.p.x + t * left.d.x, y: left.p.y + t * left.d.y }
  if (arms.some(({ p, d }) => (corner.x - p.x) * d.x + (corner.y - p.y) * d.y >= 0)) return null
  const maxScale = Math.min(...arms.map(({ p, q }) => Math.hypot(q.x - p.x, q.y - p.y) / Math.abs(t) + 1))
  const ids = [...left.points.reverse(), id, ...right.points]
  return { ids, selected:id, center, corner, radius: arc.r, maxRadius: arc.r * maxScale, pos }
}

export function resizeTurn(turn, radius) {
  if (!turn || !(radius > 0 && radius < turn.maxRadius - 1e-6)) return null
  const { corner, ids, pos } = turn
  const scale = radius / turn.radius
  return ids.map(id => ({
    id, x: corner.x + (pos.get(id).x - corner.x) * scale,
    y: corner.y + (pos.get(id).y - corner.y) * scale,
  }))
}

// Keep both tangencies and the selected ID. Never simplify a change of lane profile.
export function reshapeTurn(map, turn, moved, count, reserve) {
  const { ids, selected } = turn
  const byId = new Map(map.waypoints.map(w => [w.id,w]))
  if (!Number.isInteger(count) || count < 3 || count > 2000) throw Error('Use 3 to 2000 arc points.')
  const positions = new Map(moved.map(p => [p.id,p]))
  if (count === ids.length) {
    return { removed:[], waypoints:map.waypoints.map(w => {
      const p = positions.get(w.id)
      return p ? { ...w, u:p.x, v:p.y } : w
    }) }
  }
  if (ids.slice(1,-1).some(id => byId.get(id).compassNode?.usage !== 'transit'))
    throw Error('Review the interior points and set them to Transit before changing spacing.')
  const inside = new Set(ids)
  const lanes = map.edges.filter(e => inside.has(e.from) && inside.has(e.to))
  const edges = map.edges.filter(e => !inside.has(e.from) || !inside.has(e.to))
  const used = new Set(map.edges.map(e => e.id))
  const arc = arcThrough3(moved[0], positions.get(selected), moved.at(-1))
  const samples = sampleArc(arc, 1, undefined, count)
  const next = Array(count)
  if (count > ids.length) {
    ids.forEach((id,i) => { next[Math.round(i*(count-1)/(ids.length-1))] = id })
    const fresh = reserve(count-ids.length)
    for (let i=1;i<count-1;i++) next[i] ??= fresh.shift()
  } else {
    for (let i=0;i<count;i++) next[i] = ids[Math.round(i*(ids.length-1)/(count-1))]
    if (!next.includes(selected)) {
      const at = Math.round(ids.indexOf(selected)*(count-1)/(ids.length-1))
      next[Math.max(1,Math.min(count-2,at))] = selected
    }
  }
  const retained = new Set(next)
  const removed = ids.filter(id => !retained.has(id))
  const waypoints = map.waypoints.filter(w => !inside.has(w.id))
  next.forEach((id,i) => {
    const source = byId.get(id) || { id, name:id, compassNode:{version:1,usage:'transit'} }
    waypoints.push({ ...source, u:samples[i].x, v:samples[i].y })
  })
  const index = new Map(ids.map((id,i) => [id,i]))
  for (const sign of [1,-1]) {
    const lane = lanes.filter(e => Math.sign(index.get(e.to)-index.get(e.from)) === sign)
    if (!lane.length) continue
    const profiles = lane.map(({id, from, to, cost, ...profile}) => JSON.stringify(profile))
    if (lane.length !== ids.length-1 || new Set(profiles).size !== 1 || new Set(lane.map(e=>e.from)).size !== lane.length)
      throw Error('Keep the same point count across changes of direction or lane profile.')
    const path = sign === 1 ? next : [...next].reverse()
    const total = lane.reduce((sum,e) => sum+(e.cost || 0),0)
    for (let i=1;i<count;i++) {
      const from = path[i-1], to = path[i]
      edges.push({ ...lane[0], id:reserveEdgeId(from,to,used), from,to, cost:i === 1 ? total : 0 })
    }
  }
  return { waypoints, edges, removed }
}
