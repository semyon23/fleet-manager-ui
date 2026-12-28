import { crossing, reserveEdgeId } from '../roadEdit'

const EPS = 1e-6
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const along = (p, dir, len) => ({ x: p.x + dir.x * len, y: p.y + dir.y * len })
const dot = (a, b) => a.x*b.x + a.y*b.y

export function junctionNetwork(map) {
  const points = new Map([...map.waypoints, ...map.stations].map(p => [p.id, { id:p.id, x:p.u, y:p.v }]))
  const roads = []
  for (const edge of map.edges) {
    const a = points.get(edge.from), b = points.get(edge.to)
    if (!a || !b || distance(a,b) < EPS) continue
    const length = distance(a,b)
    roads.push({ a, b, edge, length, dir: { x:(b.x-a.x)/length, y:(b.y-a.y)/length } })
  }
  return { points: [...points.values()], roads }
}

function nearby(network, point, tolerance) {
  const hits = []
  for (const road of network.roads) {
    const { a, length, dir } = road
    const t = Math.max(0, Math.min(length, (point.x-a.x)*dir.x + (point.y-a.y)*dir.y))
    const p = along(a, dir, t)
    const gap = distance(p, point)
    if (gap <= tolerance) hits.push({ ...road, p, gap, inside: t > EPS && t < length-EPS })
  }
  return hits.sort((a,b) => a.gap-b.gap)
}

// Prefer a real crossing to a nearby projection, without searching unrelated road pairs.
export function junctionAnchor(network, point, tolerance, gridPoint) {
  const hits = nearby(network, point, tolerance)
  let best = null
  for (let i=0; i<hits.length; i++) {
    for (let j=i+1; j<hits.length; j++) {
      const a = hits[i], b = hits[j]
      const p = crossing(a.a,a.b,b.a,b.b)
      if (p && distance(p,point) <= tolerance && (!best || distance(p,point) < distance(best,point))) best = p
    }
  }
  if (best) return { x: best.x, y: best.y }
  const node = network.points.filter(p => distance(p,point) <= tolerance).sort((a,b) => distance(a,point)-distance(b,point))[0]
  return node || hits[0]?.p || gridPoint
}

export function previewJunction(network, center, config, resolution) {
  const hits = nearby(network, center, EPS)
  const arms = []
  const directions = hits.flatMap(r => [r.a,r.b].filter(p => distance(p,center)>EPS)
    .map(p => ({ x:(p.x-center.x)/distance(p,center), y:(p.y-center.y)/distance(p,center) })))
  const result = { center, arms, cuts: hits.filter(h => h.inside) }
  const fails = error => ({ ...result, error })
  if (network.points.filter(p => distance(p,center)<EPS).length>1) return fails('Multiple points overlap here. Resolve them first.')
  if (result.cuts.some(h => h.edge.trajectory)) return fails('Cannot split a custom trajectory.')
  if (config.type === 'join') {
    if (!result.cuts.length || !directions.some(d => Math.abs(dot(d,directions[0])) < 1-EPS)) {
      return fails('Pick an unconnected crossing or T junction.')
    }
    return result
  }
  if (!(config.length > 0) || !(config.speed > 0) || !Number.isFinite(config.angle)) return fails('Check length, speed and angle.')
  result.aligned = config.align && hits.length > 0
  const base = result.aligned ? Math.atan2(hits[0].dir.y,hits[0].dir.x) : -config.angle*Math.PI/180
  const offsets = config.type === 'tee' ? [0,2,config.flip ? 3 : 1] : [0,2,1,3]
  for (const offset of offsets) {
    const angle = base + offset*Math.PI/2
    const dir = { x: Math.cos(angle), y: Math.sin(angle) }
    if (directions.some(d => dot(dir,d)>1-EPS)) continue
    let end = along(center,dir,config.length/resolution)
    // Terminate at the first road or existing point. Never draw along an existing lane.
    for (const r of network.roads) {
      const p = crossing(center,end,r.a,r.b)
      if (p && distance(center,p)>EPS) end = { x:p.x, y:p.y }
    }
    for (const p of network.points) {
      const dx=p.x-center.x, dy=p.y-center.y
      if (Math.abs(dx*dir.y-dy*dir.x)<EPS && dx*dir.x+dy*dir.y>EPS && distance(center,p)<=distance(center,end)+EPS) end=p
    }
    arms.push(end)
  }
  if (!arms.length && !result.cuts.length) return fails('These roads are already connected.')
  return result
}

// Split only the roads under the hub and arm tips. Preserve the first edge ID,
// charge its cost once, and never duplicate an entry action on a second segment.
export function attachPoints(map, points, reserve) {
  const waypoints = [...map.waypoints]
  const ids = reserve(points.length)
  const used = new Set(map.edges.map(e => e.id))
  let edges = map.edges
  function attach(p) {
    const network = junctionNetwork({ ...map, waypoints, edges })
    const existing = network.points.filter(n => distance(n,p)<EPS)
    if (existing.length>1) throw Error('Multiple points overlap here. Resolve them first.')
    const id = existing[0]?.id ?? ids.shift()
    const cuts = new Set(nearby(network,p,EPS).filter(r => r.inside).map(r => r.edge))
    if (!existing.length) {
      const transit = new Set(waypoints.filter(w => w.compassNode?.usage === 'transit').map(w => w.id))
      const point = { id, name:id, u:p.x, v:p.y }
      if ([...cuts].some(e => transit.has(e.from) && transit.has(e.to))) point.compassNode = {version:1, usage:'transit'}
      waypoints.push(point)
    }
    edges = edges.flatMap(e => {
      if (!cuts.has(e)) return [e]
      if (e.trajectory) throw Error('Cannot split a custom trajectory.')
      const tail = { ...e, id:reserveEdgeId(id,e.to,used), from:id, cost:0 }
      delete tail.actions
      return [{ ...e, to:id }, tail]
    })
    return id
  }
  const attached = points.map(attach)
  return { waypoints, edges, attached, used }
}

export function buildJunction(map, preview, config, reserve) {
  if (preview.error) throw Error(preview.error)
  const { waypoints, edges, attached, used } = attachPoints(map,[preview.center,...preview.arms],reserve)
  const [center,...tips] = attached
  const add = (from,to) => {
    if (from === to || edges.some(e => e.from===from && e.to===to)) throw Error('Overlapping junction arms.')
    edges.push({ id:reserveEdgeId(from,to,used), from, to, cost:0, maxSpeed:config.speed })
  }
  for (const tip of tips) {
    if (config.direction !== 'in') add(center, tip)
    if (config.direction !== 'out') add(tip, center)
  }
  return { waypoints, edges }
}
