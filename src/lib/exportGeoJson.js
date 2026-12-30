import { pixelToWorld } from './nav2meta'

/**
 * Формирует Nav2 Route Server GeoJSON из нашей карты.
 * Совместимо с bekirbostanci/vda5050_lif_editor.
 *
 * Nodes: Point + { frame, id }
 * Edges: MultiLineString (без coordinates) + { id, startid, endid, cost, overridable }
 * id — числовой индекс, edge id идёт после всех нод.
 */
export function exportNav2GeoJson(map) {
  const h = map.height
  const meta = map.meta

  // Keep the original waypoint indices. Only connected stations are route nodes.
  const ends = new Set(map.edges.flatMap(edge => [edge.from, edge.to]))
  const stations = (map.stations || []).filter(station => ends.has(station.id))
  const nodeIdToIndex = new Map()
  const nodeFeatures = [...map.waypoints, ...stations].map((wp, i) => {
    nodeIdToIndex.set(wp.id, i)
    const { x, y } = pixelToWorld(meta, wp.u, wp.v, h)
    return {
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [Number(x.toFixed(4)), Number(y.toFixed(4))],
      },
      properties: {
        frame: map.name,
        id: i,
        name: wp.id,
      },
    }
  })

  let edgeIdCounter = nodeFeatures.length
  const edgeFeatures = map.edges
    .filter((e) => nodeIdToIndex.has(e.from) && nodeIdToIndex.has(e.to))
    .map((e) => ({
      type: 'Feature',
      geometry: { type: 'MultiLineString' },
      properties: {
        id: edgeIdCounter++,
        startid: nodeIdToIndex.get(e.from),
        endid: nodeIdToIndex.get(e.to),
        cost: typeof e.cost === 'number' ? e.cost : 0.0,
        overridable: e.overridable !== false,
      },
    }))

  return {
    crs: {
      type: 'name',
      properties: { name: 'urn:ogc:def:crs:EPSG::3857' },
    },
    type: 'FeatureCollection',
    name: map.name,
    features: [...nodeFeatures, ...edgeFeatures],
  }
}
