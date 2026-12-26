import { arcThrough3, unitVector } from '../geometry'
import { isPlainPoint } from '../roadEdit'

// Recognize a sampled fillet from its geometry, including after reloading a legacy map.
// Only a single unbranched arc between two tangent straights can be resized this way.
export function sampledTurn(map, id) {
  const pos = new Map(map.waypoints.map(w => [w.id, { x: w.u, y: w.v }]))
  const links = new Map()
  const fixed = new Set(map.stations.flatMap(s => s.interactionNodeIds))
  for (const w of map.waypoints) if (!isPlainPoint(w)) fixed.add(w.id)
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
  return { ids, corner, radius: arc.r, maxRadius: arc.r * maxScale, pos }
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
