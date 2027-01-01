import { centroid, pointInPolygon } from './geometry'
import { footprint, stationMeta, stationVisible } from './stations'
import { zoneVisible } from './zoneLayers'
import { zoneTypeMeta } from './vda5050'
import { mapRoads } from './liveMap'

// All coordinates here are unpadded map pixels. No changes to the saved entities.
export function inspectionIndex(map) {
  const nodes = new Map()
  const roads = new Map()
  const items = []
  function add(item, terms) {
    item.search = [item.kind, item.label, item.id, item.raw?.name, ...terms].join('\n').toLowerCase()
    items.push(item)
  }
  function node(raw, kind, label) {
    const item = { kind, label, raw, id: raw.id, x: raw.u, y: raw.v, roads: [], stations: [] }
    if (kind === 'station') item.box = footprint(raw, map.meta.resolution)
    nodes.set(raw.id, item)
    add(item, [raw.kind])
  }
  for (const point of map.waypoints || []) node(point, 'point', 'Waypoint')
  for (const station of map.stations || []) node(station, 'station', stationMeta(station).label)
  for (const station of map.stations || []) {
    for (const id of station.interactionNodeIds || []) nodes.get(id)?.stations.push(station.id)
  }
  for (const road of mapRoads(map, 0)) {
    const a = nodes.get(road.from), b = nodes.get(road.to)
    const item = { kind: 'road', label: 'Road', id: road.edges[0].id, road,
      x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, a, b }
    for (const edge of road.edges) {
      roads.set(edge.id, item)
      a.roads.push(edge.id)
      b.roads.push(edge.id)
    }
    add(item, [road.from, road.to, ...road.edges.map(e => e.id)])
  }
  for (const raw of map.zones || []) {
    const poly = raw.vertices.map(p => ({ x: p.u, y: p.v }))
    const label = zoneTypeMeta(raw.type).label
    add({ kind: 'zone', label, raw, id: raw.id, poly, ...centroid(poly) }, ['zone', raw.type])
  }
  return { items, nodes, roads }
}

export function searchObjects(index, query) {
  const term = query.trim().toLowerCase()
  if (!term) return []
  const exact = [], partial = []
  for (const item of index.items) {
    if (!item.search.includes(term)) continue
    const match = item.id.toLowerCase() === term || item.road?.edges.some(e => e.id.toLowerCase() === term)
    if (match) exact.push(item)
    else if (partial.length < 40) partial.push(item)
  }
  return exact.concat(partial).slice(0, 40)
}

function distanceToRoad(p, { a, b }) {
  const dx = b.x - a.x, dy = b.y - a.y
  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)
  const fraction = Math.max(0, Math.min(1, t))
  return Math.hypot(p.x - a.x - fraction * dx, p.y - a.y - fraction * dy)
}

// Hit-test on click only. Keep other hits accessible at crossings and in overlapping zones.
export function objectsAt(index, p, unit, layers) {
  const hits = []
  for (const item of index.items) {
    if (item.kind === 'zone') {
      if (zoneVisible(item.raw, layers) && pointInPolygon(p, item.poly)) hits.push([40, item])
    } else if (item.kind === 'road') {
      if (!layers.roads) continue
      const d = distanceToRoad(p, item) / unit
      if (d <= 7) hits.push([20 + d, item])
    } else {
      const station = item.kind === 'station'
      if (station ? !stationVisible(item.raw, layers) : !layers.roads && !(layers.interactions && item.stations.length)) continue
      const dx = p.x - item.x, dy = p.y - item.y
      const d = Math.hypot(dx, dy) / unit
      if (d <= (station ? 12 : 7)) hits.push([d, item])
      else if (item.box) {
        const { axes: [x, y], w, h } = item.box
        if (Math.abs(dx*x[0] + dy*x[1]) <= w && Math.abs(dx*y[0] + dy*y[1]) <= h) hits.push([15, item])
      }
    }
  }
  return hits.sort(([a], [b]) => a - b).map(([, item]) => item)
}

// Index only reported IDs. Shared endpoints and parallel lanes do not prove which road is used.
export function routeReferences(routes) {
  const nodes = new Map(), edges = new Map()
  function record(index, id, route, role) {
    if (!index.has(id)) index.set(id, new Map())
    const entries = index.get(id)
    if (!entries.has(route)) entries.set(route, new Set())
    entries.get(route).add(role)
  }
  for (const route of routes) {
    for (const id of route.goals) record(nodes, id, route, 'Goal')
    for (const [part, role] of [[route.released, 'Released'], [route.pending, 'Pending confirmation'], [route.planned, 'Planned']]) {
      if (!part) continue
      const shared = part === route.planned && part.nodes[0] === route.released.nodes.at(-1)
      for (let i = shared ? 1 : 0; i < part.nodes.length; i++) record(nodes, part.nodes[i], route, role)
      for (const id of part.edges) record(edges, id, route, role)
    }
  }
  return { nodes, edges }
}

// Node selection is independent of mission-specific routing rules.
export function selectableNodes(map) {
  const { nodes } = inspectionIndex({ ...map, edges: [], zones: [] })
  const items = [...(map.stations || []), ...(map.waypoints || [])].map(node => {
    const item = nodes.get(node.id)
    const showType = item.kind === 'station' && !node.name?.toLowerCase().includes(item.label.toLowerCase())
    item.name = [node.id, node.name !== node.id && node.name, showType && item.label]
      .filter(Boolean).join(' · ')
    return item
  })
  return { nodes, items }
}
