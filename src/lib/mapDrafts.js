import { MapDocument, MapEntity } from '../schemas/maps'
import { compareMapInstance } from './liveMap'

// v1 had no server scope. Borrow only a display frame, never the current map's identity or graph.
export function parseLegacyDraft(server, record) {
  const { baseVersion, ...fields } = record
  const { id, name, width, height, meta, pgmDataUrl } = server
  const map = MapEntity.parse({ name, width, height, meta, pgmDataUrl, ...fields, id, version: baseVersion })
  return { map, legacy: true, legacySource: JSON.stringify(record) }
}

export function parseDraft(server, record) {
  if (record.map?.id !== server.id) throw new Error('Wrong draft ID')
  return { map: MapDocument.parse(record.map), savedAt: record.savedAt, legacy: record.legacy === true }
}

// A weaker identifier cannot replace a known instance ID during a write or an explicit discard.
export function matchesInstance(expected, published) {
  if (!expected || !published) return false
  if (expected.mapInstanceId || published.mapInstanceId) {
    return expected.id === published.id && expected.mapInstanceId === published.mapInstanceId
  }
  const identity = compareMapInstance(expected, published)
  if (identity === 'unknown') return !expected.createdAt && !published.createdAt
  return identity === 'same'
}

export function matchesPublication(draft, published, status) {
  return !status?.legacy && matchesInstance(draft, published) && draft.version === published.version
}
