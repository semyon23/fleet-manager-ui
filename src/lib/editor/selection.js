import { stationSpec } from '../stations'
import { remapApproaches } from './stationLinks'
import { reserveEdgeId } from '../roadEdit'

export function transformPoints(map, ids, operation, value = 0) {
  const selected = new Set(ids)
  const points = [...map.waypoints, ...map.stations].filter(p => selected.has(p.id))
  if (!points.length) return {}
  if (map.edges.some(e => e.trajectory && (selected.has(e.from) || selected.has(e.to))))
    throw Error('Cannot move a point on a custom trajectory.')
  const mean = axis => points.reduce((sum, p) => sum + p[axis], 0) / points.length
  const x = mean('u'), y = mean('v')
  const angle = value * Math.PI / 180
  const rotate = theta => Math.atan2(Math.sin(theta + angle), Math.cos(theta + angle))
  const axis = operation.endsWith('X') ? 'u' : 'v'
  points.sort((a, b) => a[axis] - b[axis])
  const step = (points.at(-1)[axis] - points[0][axis]) / Math.max(1, points.length - 1)
  const positions = new Map(points.map((p, index) => {
    if (operation === 'rotate') {
      const dx = p.u - x, dy = p.v - y
      return [p.id, { u: x + dx * Math.cos(angle) + dy * Math.sin(angle), v: y - dx * Math.sin(angle) + dy * Math.cos(angle) }]
    }
    const position = operation.startsWith('align') ? mean(axis) : points[0][axis] + step * index
    return [p.id, { [axis]: position }]
  }))
  const move = p => {
    if (!positions.has(p.id)) return p
    const out = { ...p, ...positions.get(p.id) }
    if (operation==='rotate') {
      const spec = stationSpec(p)
      if (spec) out.compassStation = { ...spec, angle:spec.angle+value }
      if (Number.isFinite(p.theta)) out.theta = rotate(p.theta)
      const ellipse = p.allowedDeviationXY
      if (ellipse) out.allowedDeviationXY = { ...ellipse, theta: rotate(ellipse.theta) }
    }
    return out
  }
  return { waypoints: map.waypoints.map(move), stations: map.stations.map(move) }
}

export function copyPoints(map, ids) {
  const selected = new Set(ids)
  return {
    waypoints: map.waypoints.filter(w => selected.has(w.id)),
    stations: map.stations.filter(s => selected.has(s.id)),
    edges: map.edges.filter(e => selected.has(e.from) && selected.has(e.to)),
  }
}

export function pastePoints(map, clip, offset) {
  if (clip.edges.some(e => e.trajectory)) throw Error('Cannot translate a custom trajectory.')
  const ids = new Set([...map.waypoints, ...map.stations].map(p => p.id))
  const edgeIds = new Set(map.edges.map(e => e.id))
  const actionIds = new Set([...map.waypoints, ...map.edges].flatMap(e => (e.actions || []).map(a => a.actionId)))
  const renamed = new Map()
  const next = (used, base) => {
    let n = 1
    while (used.has(base + n)) n++
    used.add(base + n)
    return base + n
  }
  const copyActions = obj => obj.actions ? { actions: obj.actions.map(a => ({
    ...a, actionId: next(actionIds, a.actionId + '_copy'),
  })) } : {}
  function clone(p) {
    const id = next(ids, p.id + '_')
    renamed.set(p.id, id)
    return { ...p, ...copyActions(p), id, name: p.name === p.id ? id : p.name, u: p.u + offset, v: p.v + offset }
  }
  const waypoints = clip.waypoints.map(clone)
  const stations = clip.stations.map(clone).map(s => remapApproaches(s, id => renamed.get(id) || id))
  const edges = clip.edges.map(e => {
    const from = renamed.get(e.from), to = renamed.get(e.to)
    return { ...e, ...copyActions(e), id: reserveEdgeId(from, to, edgeIds), from, to }
  })
  return { waypoints, stations, edges }
}

export function pointArray(origin, { rows, columns, dx, dy, links }, resolution) {
  if (![rows, columns].every(n => Number.isInteger(n) && n >= 1 && n <= 50) ||
      rows * columns > 500 || ![dx, dy].every(n => Number.isFinite(n) && n > 0)) return null
  const points = [], pairs = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const k = points.length
      points.push({ u: origin.u + i * dx / resolution, v: origin.v + j * dy / resolution })
      if (i && ['rows', 'grid'].includes(links)) pairs.push([k - 1, k])
      if (j && ['columns', 'grid'].includes(links)) pairs.push([k - columns, k])
    }
  }
  return { points, pairs }
}
