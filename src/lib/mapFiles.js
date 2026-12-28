import { MapEntity } from '../api/schemas'
import { downloadJson } from './exportGeoJson'

const FORMAT = 'compass-fms-map'
export const MAP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

// Keep extension fields, including those nested in actions, zones and corridors.
export function backup(map) {
  const { dirty, full, ...document } = map
  return { format: FORMAT, formatVersion: 1, map: document }
}

export function downloadMap(map) {
  downloadJson(`${map.id}-v${map.version}${map.dirty ? '-draft' : ''}.compass.json`, backup(map))
}

export function readMapFile(text) {
  const input = JSON.parse(text)
  if (input?.format !== undefined && (input.format !== FORMAT || input.formatVersion !== 1)) {
    throw new Error('Unsupported COMPASS map format or version')
  }
  // Accept complete GET responses too, but never a list entry with a missing graph.
  const source = input?.format === FORMAT ? input.map : input
  if (!Array.isArray(source?.waypoints) || !Array.isArray(source?.edges)) {
    throw new Error('Missing points or roads. Select a full COMPASS map.')
  }
  const parsed = MapEntity.safeParse(source)
  if (!parsed.success) throw new Error('Invalid map field · ' + parsed.error.issues[0].path.join('.'))
  const map = parsed.data
  if (map.pgmDataUrl != null && !/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(map.pgmDataUrl)) {
    throw new Error('Invalid embedded map image')
  }
  checkMapReferences(map)
  return map
}

export function checkMapReferences(map) {
  const nodes = [...map.waypoints, ...map.stations]
  for (const list of [nodes, map.edges, map.zones || []]) {
    const ids = new Set()
    for (const { id } of list) {
      if (!id.trim() || id === '__proto__' || ids.has(id)) throw new Error('Invalid or duplicate ID · ' + id)
      ids.add(id)
    }
  }
  const ids = new Set(nodes.map(n => n.id))
  const edge = map.edges.find(e => !ids.has(e.from) || !ids.has(e.to))
  if (edge) throw new Error('Unknown road endpoint · ' + edge.id)
  const station = map.stations.find(s => s.interactionNodeIds.some(id => !ids.has(id)))
  if (station) throw new Error('Unknown approach point · ' + station.id)
}

// POST only. The server owns record metadata and generates zoneSet.
export function copyPayload(map, name, id) {
  name = name.trim()
  id = id.trim()
  if (!name) throw new Error('Enter a map name')
  if (!MAP_ID_RE.test(id)) throw new Error('Map ID must contain 1–64 letters, digits, - or _')
  const { version, createdAt, updatedAt, zoneSet, ...body } = backup(map).map
  if (body.pgmDataUrl == null) delete body.pgmDataUrl
  const waypoints = body.waypoints.map(w => w.mapId === map.id ? { ...w, mapId: id } : w)
  return { ...body, id, name, waypoints, assignedRobots: [] }
}

export function suggestId(source, maps) {
  const stem = source.replace(/[^A-Za-z0-9_-]/g, '_')
  const taken = new Set(maps.map(m => m.id))
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '-copy' : '-copy-' + i
    const id = stem.slice(0, 64 - suffix.length) + suffix
    if (!taken.has(id)) return id
  }
}
