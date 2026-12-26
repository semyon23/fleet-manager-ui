import { getMockMode, getBaseUrl } from '../api/client'
import { MapEntity } from '../api/schemas'
import { backup } from './mapFiles'

const legacyKey = 'fm.maps.drafts.v1'

// One record per server and map. Never rewrite another map while saving a draft.
export function draftKey(id) {
  return 'fm.maps.drafts.v2.' + JSON.stringify([getMockMode() ? 'mock' : getBaseUrl(), id])
}

function legacyDrafts() {
  return JSON.parse(localStorage.getItem(legacyKey) || '{}')
}

export function hasLocalDraft(id) {
  try { return localStorage.getItem(draftKey(id)) !== null || Object.hasOwn(legacyDrafts(), id) }
  catch { return false }
}

function removeLegacy(id) {
  const all = legacyDrafts()
  if (!Object.hasOwn(all, id)) return
  delete all[id]
  localStorage.setItem(legacyKey, JSON.stringify(all))
}

export function readDraft(server) {
  const raw = localStorage.getItem(draftKey(server.id))
  if (raw) {
    const { map, savedAt } = JSON.parse(raw)
    if (map.id !== server.id) throw new Error('Wrong draft ID')
    return { map: MapEntity.parse(map), savedAt }
  }
  // Old drafts contain only editable fields. Keep the original until a successful write.
  const legacy = legacyDrafts()
  if (!Object.hasOwn(legacy, server.id)) return null
  const { baseVersion, ...fields } = legacy[server.id]
  return { map: MapEntity.parse({ ...server, ...fields, id: server.id, version: baseVersion }), legacy: true }
}

// Do not overwrite or delete a newer draft saved by another tab.
function unchanged(id, lastWrite) {
  const raw = localStorage.getItem(draftKey(id))
  return !raw || JSON.parse(raw).savedAt === lastWrite
}

export function writeDraft(map, lastWrite) {
  if (!unchanged(map.id, lastWrite)) return null
  const savedAt = Math.max(Date.now(), (lastWrite || 0) + 1)
  localStorage.setItem(draftKey(map.id), JSON.stringify({ savedAt, ...backup(map) }))
  removeLegacy(map.id)
  return savedAt
}

export function removeDraft(id, lastWrite, deleted) {
  if (!deleted && !unchanged(id, lastWrite)) return
  localStorage.removeItem(draftKey(id))
  removeLegacy(id)
}
