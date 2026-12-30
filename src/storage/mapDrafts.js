import { connections } from '../lib/connections'
import { parseDraft, parseLegacyDraft } from '../lib/mapDrafts'
import { backup } from '../lib/mapFiles'

const legacyKey = 'fm.maps.drafts.v1'

// One record per server and map. Never rewrite another map while saving a draft.
export function draftKey(id) {
  const { useMocks, apiBaseUrl } = connections()
  return 'fm.maps.drafts.v2.' + JSON.stringify([useMocks ? 'mock' : apiBaseUrl, id])
}

function legacyDrafts() {
  return JSON.parse(localStorage.getItem(legacyKey) || '{}')
}

export function hasLocalDraft(id) {
  try { return localStorage.getItem(draftKey(id)) !== null || Object.hasOwn(legacyDrafts(), id) }
  catch { return false }
}

function removeLegacy(id, original) {
  if (!original) return
  const all = legacyDrafts()
  if (JSON.stringify(all[id]) !== original) return
  delete all[id]
  localStorage.setItem(legacyKey, JSON.stringify(all))
}

export function readDraft(server) {
  const raw = localStorage.getItem(draftKey(server.id))
  if (raw) return parseDraft(server, JSON.parse(raw))
  const legacy = legacyDrafts()
  return Object.hasOwn(legacy, server.id) ? parseLegacyDraft(server, legacy[server.id]) : null
}

// Do not overwrite or delete a newer draft saved by another tab.
function unchanged(id, lastWrite) {
  const raw = localStorage.getItem(draftKey(id))
  return !raw || JSON.parse(raw).savedAt === lastWrite
}

export function writeDraft(map, status) {
  if (!unchanged(map.id, status.savedAt)) return null
  const savedAt = Math.max(Date.now(), (status.savedAt || 0) + 1)
  const record = { savedAt, legacy: status.legacy, ...backup(map) }
  localStorage.setItem(draftKey(map.id), JSON.stringify(record))
  removeLegacy(map.id, status.legacySource)
  return savedAt
}

export function removeDraft(id, status) {
  if (!unchanged(id, status?.savedAt)) return
  localStorage.removeItem(draftKey(id))
  removeLegacy(id, status?.legacySource)
}
