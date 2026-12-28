/**
 * Правка дорог на графе карты: скругление угла дугой заданного радиуса.
 * Координаты — пиксели карты (u, v), как в map.waypoints / map.stations.
 *
 * Дорога из инструмента Straight road — это цепочка близких вершин на одной прямой,
 * поэтому скругление идёт вдоль прямых участков по обе стороны от угла: вершины,
 * попавшие внутрь поворота, убираются, дуга стыкуется с дорогой по касательной.
 */
import { isPureTransit } from './nodeTraffic'
import { unitVector, filletCorner, sampleArc } from './geometry'

const EPS_PX = 0.5 // допуск прямолинейности участка
const JOIN_EPS = 1e-6
const STRAIGHT_COS = Math.cos(Math.PI / 180)

export function reserveEdgeId(from, to, used) {
  const base = from + '_' + to
  let id = base
  for (let suffix = 2; used.has(id); suffix++) id = base + '_' + suffix
  used.add(id)
  return id
}

function positions(map) {
  const pos = new Map()
  for (const w of map.waypoints) pos.set(w.id, { x: w.u, y: w.v })
  for (const s of map.stations || []) pos.set(s.id, { x: s.u, y: s.v })
  return pos
}

function neighbourMap(map) {
  const nb = new Map()
  const add = (a, b) => {
    if (!nb.has(a)) nb.set(a, new Set())
    nb.get(a).add(b)
  }
  for (const e of map.edges) {
    add(e.from, e.to)
    add(e.to, e.from)
  }
  return nb
}

export function nearestRoadPoint(map, point, maxDistance) {
  const pos = positions(map)
  let best = null
  for (const { from, to } of map.edges) {
    const a = pos.get(from), b = pos.get(to)
    if (!a || !b) continue
    const dx = b.x - a.x, dy = b.y - a.y
    const t = ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy)
    if (!(t > JOIN_EPS && t < 1 - JOIN_EPS)) continue
    const x = a.x + t * dx, y = a.y + t * dy
    const distance = Math.hypot(x - point.x, y - point.y)
    if (distance <= maxDistance && (!best || distance < best.distance)) best = { x, y, distance }
  }
  return best
}

export function crossing(a, b, c, d) {
  if (Math.max(a.x, b.x) + JOIN_EPS < Math.min(c.x, d.x) ||
      Math.max(c.x, d.x) + JOIN_EPS < Math.min(a.x, b.x) ||
      Math.max(a.y, b.y) + JOIN_EPS < Math.min(c.y, d.y) ||
      Math.max(c.y, d.y) + JOIN_EPS < Math.min(a.y, b.y)) return null
  const dx = b.x - a.x, dy = b.y - a.y
  const ex = d.x - c.x, ey = d.y - c.y
  const det = dx * ey - dy * ex
  if (Math.abs(det) <= JOIN_EPS * Math.hypot(dx, dy) * Math.hypot(ex, ey)) return null
  const x = c.x - a.x, y = c.y - a.y
  const t = (x * ey - y * ex) / det
  const u = (x * dy - y * dx) / det
  if (t < -JOIN_EPS || t > 1 + JOIN_EPS || u < -JOIN_EPS || u > 1 + JOIN_EPS) return null
  return { x: a.x + t * dx, y: a.y + t * dy, t, u }
}

export function distanceToFirstCrossing(map, start, end) {
  const pos = positions(map)
  let fraction = 1
  for (const { from, to } of map.edges) {
    const a = pos.get(from), b = pos.get(to)
    if (!a || !b) continue
    const intersection = crossing(start, end, a, b)
    if (intersection && intersection.t > JOIN_EPS) fraction = Math.min(fraction, intersection.t)
  }
  return fraction * Math.hypot(end.x - start.x, end.y - start.y)
}

// Only connect roads touched by the new drawing. Directions on each physical segment share the same junction.
export function connectRoadCrossings(map, newEdges, newIds, protectedIds = new Set()) {
  const pos = positions(map)
  const newSet = new Set(newEdges)
  const segments = new Map()
  for (const edge of map.edges) {
    const [from, to] = [edge.from, edge.to].sort()
    const a = pos.get(from), b = pos.get(to)
    if (!a || !b || from === to) continue
    const key = JSON.stringify([from, to])
    if (!segments.has(key)) segments.set(key, { from, to, a, b, edges: [], cuts: [], drawn: false })
    const segment = segments.get(key)
    segment.edges.push(edge)
    segment.drawn ||= newSet.has(edge)
  }
  const drawn = [...segments.values()].filter(s => s.drawn)
  const existing = [...segments.values()].filter(s => !s.drawn)
  const transit = new Set(map.waypoints.filter(w => w.compassNode?.usage === 'transit').map(w => w.id))
  const junctions = []
  const replacements = new Map()
  const endId = (seg, t) => t <= JOIN_EPS ? seg.from : t >= 1 - JOIN_EPS ? seg.to : null
  for (const road of drawn) {
    for (const old of existing) {
      const p = crossing(road.a, road.b, old.a, old.b)
      if (!p) continue
      const oldId = endId(old, p.u), roadId = endId(road, p.t)
      if (oldId && oldId === roadId) continue
      let junction = junctions.find(j => Math.hypot(j.x - p.x, j.y - p.y) < JOIN_EPS)
      if (!junction) {
        junction = { x: p.x, y: p.y, oldId: null, roadIds: new Set() }
        junctions.push(junction)
      }
      if (junction.oldId && oldId && junction.oldId !== oldId) return { error: 'ambiguous-crossing' }
      junction.onCurve ||= [road, old].some(s => transit.has(s.from) && transit.has(s.to))
      junction.oldId ||= oldId
      if (roadId) junction.roadIds.add(roadId)
      if (!roadId) road.cuts.push({ t: p.t, junction })
      if (!oldId) old.cuts.push({ t: p.u, junction })
    }
  }
  if (!junctions.length) return map

  const ids = newIds(junctions.filter(j => !j.oldId && !j.roadIds.size).length, map)
  let nextId = 0
  const waypoints = [...map.waypoints]
  for (const j of junctions) {
    j.id = j.oldId || j.roadIds.values().next().value
    if (!j.id) {
      j.id = ids[nextId++]
      waypoints.push({ id: j.id, u: j.x, v: j.y, name: j.id, description: '', mapId: '' })
    }
    if (j.onCurve && !protectedIds.has(j.id)) {
      const i = waypoints.findIndex(w => w.id === j.id)
      if (i >= 0 && isPlainPoint(waypoints[i])) waypoints[i] = { ...waypoints[i], compassNode: {version:1, usage:'transit'} }
    }
    for (const id of j.roadIds) {
      if (id === j.id) continue
      if (protectedIds.has(id) || existing.some(s => s.from === id || s.to === id)) return { error: 'ambiguous-crossing' }
      replacements.set(id, j.id)
    }
  }
  const split = new Map()
  const usedIds = new Set(map.edges.map(e => e.id))
  for (const s of segments.values()) {
    if (!s.cuts.length && !replacements.has(s.from) && !replacements.has(s.to)) {
      continue
    }
    const from = replacements.get(s.from) || s.from
    const to = replacements.get(s.to) || s.to
    const cuts = s.cuts.sort((a, b) => a.t - b.t)
    const chain = [...new Set([from, ...cuts.map(c => c.junction.id), to])]
    for (const e of s.edges) {
      if (chain.length > 2 && e.trajectory) return { error: 'crossing-trajectory' }
      const parts = []
      split.set(e, parts)
      const ordered = e.from === s.from ? chain : [...chain].reverse()
      for (let i = 1; i < ordered.length; i++) {
        const from = ordered[i - 1], to = ordered[i]
        const id = i === 1 && protectedIds.has(e.from) && protectedIds.has(e.to)
          ? e.id : reserveEdgeId(from, to, usedIds)
        // Cost and actions apply once, when entering the original edge.
        const part = { ...e, id, from, to }
        if (i > 1) {
          if (part.cost) part.cost = 0
          delete part.actions
        }
        parts.push(part)
      }
    }
  }
  // Keep the original order and all untouched records, including incomplete draft roads.
  const edges = map.edges.flatMap(edge => split.get(edge) || [edge])
  return { ...map, waypoints: waypoints.filter(w => !replacements.has(w.id)), edges, replacements }
}

// Прямой участок от угла p через соседа n: [{ id, dist }] по порядку удаления от p.
// Идём, пока вершины лежат на луче p→n и это «проходные» узлы дороги
// (ровно два соседа, без actions, не станции). Последний элемент — граница участка.
function edgeProfile(edge) {
  const { id, from, to, cost, actions, ...profile } = edge
  return JSON.stringify(Object.keys(profile).sort().map(key => [key, profile[key]]))
}

export function isPlainPoint(w) {
  if (!w || w.actions?.length || w.description || (w.name && w.name !== w.id)) return false
  return Object.keys(w).every(k => ['id', 'name', 'u', 'v', 'description', 'mapId', 'actions'].includes(k))
}

// Only unannotated geometry or a pure Transit point can move with the arc.
export function isGeometryPoint(w) {
  if (!w || !Object.hasOwn(w, 'compassNode')) return isPlainPoint(w)
  const { compassNode, ...point } = w
  return isPureTransit(compassNode) && isPlainPoint(point)
}

function walkLeg(p, n, pos, nb, byId, byPair) {
  const origin = pos.get(p)
  const nextPoint = pos.get(n)
  const dir = nextPoint ? unitVector(origin, nextPoint) : null
  if (!dir) return { dir, items: [] }
  const out = []
  let signature
  let prev = p
  let cur = n
  const seen = new Set([p])
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    const q = pos.get(cur)
    if (!q) break
    const direction = unitVector(pos.get(prev), q)
    if (!direction || direction.x * dir.x + direction.y * dir.y < STRAIGHT_COS) break
    const dx = q.x - origin.x
    const dy = q.y - origin.y
    const dist = dx * dir.x + dy * dir.y
    if (dist <= 0 || Math.abs(dx * -dir.y + dy * dir.x) > EPS_PX) break
    const incoming = byPair.get(prev)?.get(cur) || []
    const outgoing = byPair.get(cur)?.get(prev) || []
    const pair = [...incoming, ...outgoing]
    if (pair.some(e => e.actions?.length || e.trajectory) || incoming.length > 1 || outgoing.length > 1) break
    const current = JSON.stringify([incoming.map(edgeProfile), outgoing.map(edgeProfile)])
    if (signature && current !== signature) break
    signature = current
    out.push({ id: cur, dist, incoming, outgoing })
    const w = byId.get(cur)
    const links = nb.get(cur) || new Set()
    if (!isPlainPoint(w) || links.size !== 2) break
    const next = [...links].find((x) => x !== prev)
    prev = cur
    cur = next
  }
  return { dir, items: out }
}

function roadTopology(map) {
  const byPair = new Map()
  for (const edge of map.edges) {
    if (!byPair.has(edge.from)) byPair.set(edge.from, new Map())
    const out = byPair.get(edge.from)
    if (!out.has(edge.to)) out.set(edge.to, [])
    out.get(edge.to).push(edge)
  }
  const byId = new Map(map.waypoints.map(w => [w.id, w]))
  // Never consume an approach point or move it around a corner.
  for (const station of map.stations || []) {
    for (const id of station.interactionNodeIds || []) byId.delete(id)
  }
  return [positions(map), neighbourMap(map), byId, byPair]
}

export function straightRoadReach(map, nodeId, travelDirection) {
  const topology = roadTopology(map)
  const links = topology[1].get(nodeId)
  if (links?.size !== 1) return 0
  const leg = walkLeg(nodeId, links.values().next().value, ...topology)
  if (travelDirection && leg.dir && travelDirection.x * leg.dir.x + travelDirection.y * leg.dir.y > -STRAIGHT_COS) return 0
  return leg.items.at(-1)?.dist || 0
}

/**
 * Угол в узле nodeId: ровно два соседа, не на одной прямой.
 * @returns {{ legs, theta, maxRPx } | null}
 */
export function cornerAt(map, nodeId) {
  const topology = roadTopology(map)
  const [, nb, byId] = topology
  const links = nb.get(nodeId)
  if (!isPlainPoint(byId.get(nodeId)) || links?.size !== 2) return null
  const legs = [...links].map(n => walkLeg(nodeId, n, ...topology))
  if (legs.some((l) => !l.dir || !l.items.length)) return null
  const cos = legs[0].dir.x * legs[1].dir.x + legs[0].dir.y * legs[1].dir.y
  const theta = Math.acos(Math.max(-1, Math.min(1, cos)))
  if (theta < 1e-3 || Math.PI - theta < 1e-3) return null
  const reach = Math.min(...legs.map((l) => l.items[l.items.length - 1].dist))
  return { legs, theta, maxRPx: reach * Math.tan(theta / 2) }
}

/**
 * Скругляет угол в nodeId дугой радиуса rPx с вершинами не реже stepPx
 * (или ровно pointCount точек на дуге вместе с точками касания, если pointCount >= 3).
 * Сам узел переезжает в середину дуги (его id, actions и атрибуты сохраняются).
 * Направления и ограничения сохраняются отдельно для каждой стороны угла.
 *
 * @param newIds (count) => string[] — свободные id для новых узлов
 * @returns {{ waypoints, edges, added, removed } | { error: 'not-corner' } | { error: 'too-big', maxRPx }}
 */
export function roundCorner(map, nodeId, rPx, stepPx, newIds, pointCount = 0) {
  const corner = cornerAt(map, nodeId)
  if (!corner) return { error: 'not-corner' }
  if (!(rPx > 0) || rPx > corner.maxRPx + JOIN_EPS) return { error: 'too-big', maxRPx: corner.maxRPx }
  rPx = Math.min(rPx, corner.maxRPx)

  const p = positions(map).get(nodeId)
  const t = rPx / Math.tan(corner.theta / 2) // расстояние от угла до точки касания
  const [legA, legB] = corner.legs
  const far = (leg) => ({ x: p.x + leg.dir.x * (t + 10), y: p.y + leg.dir.y * (t + 10) })
  const f = filletCorner(far(legA), p, far(legB), rPx)
  const pts = sampleArc(f.arc, stepPx, undefined, pointCount >= 3 ? pointCount : 0)

  // Для каждой стороны: какие вершины убрать, к какой пристыковаться, нужна ли новая точка касания
  const plan = (leg, tangent) => {
    const idx = leg.items.findIndex((it) => it.dist >= t - JOIN_EPS)
    const anchor = leg.items[idx]
    return {
      removed: leg.items.slice(0, idx).map((it) => it.id),
      anchor: anchor.id,
      reuse: Math.abs(anchor.dist - t) <= JOIN_EPS,
      incoming: leg.items.slice(0, idx + 1).flatMap(it => it.incoming),
      outgoing: leg.items.slice(0, idx + 1).flatMap(it => it.outgoing),
      tangent,
    }
  }
  const sideA = plan(legA, f.t1)
  const sideB = plan(legB, f.t2)

  // Точки цепочки: [касание A] … середина (сам узел) … [касание B]
  const mid = Math.floor(pts.length / 2)
  const inner = pts.slice(1, -1)
  const midInner = mid - 1
  const freshCount = inner.length - 1 + (sideA.reuse ? 0 : 1) + (sideB.reuse ? 0 : 1)
  const ids = newIds(freshCount)
  const newWps = []
  const corner0 = map.waypoints.find((w) => w.id === nodeId)
  const make = (q) => {
    const id = ids.shift()
    newWps.push({ id, compassNode: { version: 1, usage: 'transit' }, u: q.x, v: q.y, name: id, description: '', mapId: corner0?.mapId || '' })
    return id
  }
  const chain = []
  chain.push(sideA.anchor)
  if (!sideA.reuse) chain.push(make(f.t1))
  inner.forEach((q, i) => chain.push(i === midInner ? nodeId : make(q)))
  if (!sideB.reuse) chain.push(make(f.t2))
  chain.push(sideB.anchor)

  const removed = new Set([...sideA.removed, ...sideB.removed])
  const touched = new Set([...removed, nodeId])
  const keptEdges = map.edges.filter((e) => !touched.has(e.from) && !touched.has(e.to))
  const newEdges = []
  const usedIds = new Set(keptEdges.map(e => e.id))
  function appendEdges(nodes, originals) {
    if (!originals.length) return
    const cost = originals.reduce((sum, e) => sum + (e.cost || 0), 0)
    for (let i = 1; i < nodes.length; i++) {
      const from = nodes[i - 1], to = nodes[i]
      const id = reserveEdgeId(from, to, usedIds)
      newEdges.push({ ...originals[0], id, from, to, cost: i === 1 ? cost : 0 })
    }
  }
  const apex = chain.indexOf(nodeId)
  const toA = chain.slice(0, apex + 1).reverse()
  const toB = chain.slice(apex)
  appendEdges(toA, sideA.incoming)
  appendEdges([...toA].reverse(), sideA.outgoing)
  appendEdges(toB, sideB.incoming)
  appendEdges([...toB].reverse(), sideB.outgoing)

  const midPt = inner[midInner]
  return {
    waypoints: [
      ...map.waypoints
        .filter((w) => !removed.has(w.id))
        .map((w) => (w.id === nodeId ? { ...w, compassNode: { version: 1, usage: 'transit' }, u: midPt.x, v: midPt.y } : w)),
      ...newWps,
    ],
    edges: [...keptEdges, ...newEdges],
    added: newWps.length,
    removed: removed.size, removedIds: [...removed],
  }
}
