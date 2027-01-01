import { worldToPixel } from './nav2meta'
import { toPolyline } from './robotRoutes'

export const reservationLabels = {
  OCCUPIED: 'Occupied', COMMITTED: 'Reserved', PENDING: 'Pending confirmation',
  REQUIRED_EXIT: 'Protected exit', UNKNOWN: 'Unknown', FORECAST: 'Forecast', REQUESTED: 'Requested',
}
const drawnKinds = new Set(['OCCUPIED', 'COMMITTED', 'PENDING', 'REQUIRED_EXIT', 'UNKNOWN'])

// Batch Control contours to keep the number of SVG elements small.
export function reservationShapes(reservations, map, padding) {
  if (!map) return []
  const groups = new Map()
  for (const item of reservations) {
    if (!drawnKinds.has(item.kind)) continue
    for (const contour of item.contours || []) {
      if (contour.vertices.length < 3) continue
      const key = item.kind + '/' + contour.paddingM
      if (!groups.has(key)) groups.set(key, { key, kind: item.kind, contours: [],
        width: 2 * contour.paddingM / map.meta.resolution })
      const points = contour.vertices.map(([x, y]) => {
        const { u, v } = worldToPixel(map.meta, x, y, map.height)
        return { x: u + padding, y: v + padding }
      })
      groups.get(key).contours.push('M' + toPolyline(points) + 'Z')
    }
  }
  return [...groups.values()].map(({ contours, ...group }) => ({ ...group, d: contours.join(' ') }))
}

export function resourceName(resource) {
  if (!resource) return '—'
  const names = { NODE: 'Point', STATION: 'Station', LANE: 'Passage', SECTION: 'Section', CONFLICT_ZONE: 'Conflict zone' }
  return [names[resource.type] ?? resource.type, resource.id, resource.from && resource.to && resource.from + ' → ' + resource.to]
    .filter(Boolean).join(' · ')
}

function resourceApplies(resource, item, edges) {
  if (item.kind === 'road') return resource.type === 'LANE' && resource.edgeIds?.some(id => edges.has(id))
  if (item.kind === 'station' || item.kind === 'point') {
    return ['NODE', 'STATION'].includes(resource.type) && resource.id === item.id
  }
  return resource.type === 'CONFLICT_ZONE' && resource.id === item.id
}

export function reservationsAt(reservations, item) {
  if (!item) return []
  const edges = new Set(item.road?.edges.map(e => e.id))
  return reservations.filter(record => {
    if (item.kind === 'road' && record.edgeIds?.length) return record.edgeIds.some(id => edges.has(id))
    return record.resources?.some(resource => resourceApplies(resource, item, edges))
  })
}
