import { checkPublishedDocument } from '../lib/editor/changes'
import { assertPublishable } from '../lib/nodeTraffic'
import { differentInstance, sameMapFrame } from '../lib/liveMap'
import { matchesInstance, matchesPublication } from '../lib/mapDrafts'
import { defineStore } from 'pinia'
import { ref, computed, reactive, onScopeDispose } from 'vue'
import * as api from '../api'
import { readDraft, writeDraft, removeDraft } from '../storage/mapDrafts'

const EDITABLE = ['name', 'width', 'height', 'meta', 'waypoints', 'edges', 'stations', 'zones', 'assignedRobots']

function editable(map) {
  return Object.fromEntries(EDITABLE.filter(key => key in map).map(key => [key, map[key]]))
}

function conflict(map) {
  return new api.ApiError(409, 'VERSION_CONFLICT', 'Map changed. Review the current publication.', {
    currentVersion: map?.version,
  })
}

function checkRead(expected, result) {
  if (!expected) return
  // Older list rows may omit the ID even when the full document has one.
  const changed = expected.full || expected.mapInstanceId
    ? !matchesInstance(expected, result)
    : differentInstance(expected, result)
  if (changed || result.version < expected.version ||
      (result.version === expected.version && !sameMapFrame(expected, result))) throw conflict(result)
}

export const useMapsStore = defineStore('maps', () => {
  // Published maps are kept separate from editor changes, including restored drafts.
  const maps = ref([])
  const count = computed(() => maps.value.length)
  const working = reactive(new Map())
  const drafts = reactive(new Map())
  const saved = id => maps.value.find(m => m.id === id) || null
  const get = id => working.get(id) || saved(id)

  function put(map) {
    const record = { ...map, full: true, dirty: false }
    const idx = maps.value.findIndex(m => m.id === map.id)
    if (idx < 0) maps.value.push(record)
    else maps.value[idx] = record
    return saved(map.id)
  }

  let timer
  const pending = new Set()
  function schedule(id) {
    pending.add(id)
    drafts.set(id, { ...drafts.get(id), pending: true })
    timer ??= setTimeout(flushDrafts, 350)
  }
  function flushDrafts() {
    clearTimeout(timer)
    timer = null
    for (const id of pending) {
      const status = drafts.get(id)
      try {
        const savedAt = writeDraft(working.get(id), status)
        drafts.set(id, savedAt ? { savedAt, legacy: status.legacy } : {
          ...status, pending: false, error: 'Another tab saved a draft. Export your changes or use Save As.',
        })
      } catch {
        drafts.set(id, { ...status, pending: false, error: 'Draft not saved locally. Download a JSON backup before leaving.' })
      }
    }
    pending.clear()
  }
  function discard(id) {
    pending.delete(id)
    working.delete(id)
    const status = drafts.get(id)
    drafts.delete(id)
    try { removeDraft(id, status) }
    catch { drafts.set(id, { error: 'Could not clear the local draft.' }) }
  }
  function beforeUnload(event) {
    flushDrafts()
    if ([...working.keys()].some(id => drafts.get(id)?.error)) {
      event.preventDefault()
      event.returnValue = true
    }
  }
  function onVisibility() {
    if (document.visibilityState === 'hidden') flushDrafts()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('pagehide', flushDrafts)
    document.addEventListener('visibilitychange', onVisibility)
    onScopeDispose(() => {
      flushDrafts()
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('pagehide', flushDrafts)
      document.removeEventListener('visibilitychange', onVisibility)
    })
  }

  let pendingList = null
  function load() {
    if (!pendingList) pendingList = refreshList().finally(() => { pendingList = null })
    return pendingList
  }
  async function refreshList() {
    const before = new Map(maps.value.map(m => [m.id, m]))
    const list = await api.maps.listMaps()
    // A GET, POST or DELETE may have finished while the list was in flight.
    const currentMaps = new Map(maps.value.map(m => [m.id, m]))
    const next = new Map()
    for (const summary of list) {
      const current = currentMaps.get(summary.id)
      if (current !== before.get(summary.id)) continue
      const reusable = current?.full && matchesPublication(current, summary) && sameMapFrame(current, summary)
      next.set(summary.id, reusable ? current : { ...summary, full: false, dirty: false })
    }
    for (const map of maps.value) {
      if (map !== before.get(map.id)) next.set(map.id, map)
    }
    maps.value = [...next.values()]
  }

  const requests = new Map()
  // Live Map can replace the published snapshot without discarding editor work.
  function cachePublished(id, map) {
    if (map.id !== id) throw new Error('Unexpected map')
    return put(map)
  }

  async function loadFull(id) {
    if (saved(id)?.full) return saved(id)
    if (!requests.has(id)) {
      const expected = saved(id)
      requests.set(id, api.maps.getMap(id).then(map => {
        if (expected && !saved(id)) throw conflict(null)
        checkRead(saved(id), map)
        return cachePublished(id, map)
      }).finally(() => requests.delete(id)))
    }
    return requests.get(id)
  }

  async function open(id) {
    const server = await loadFull(id)
    if (working.has(id)) return matchesPublication(working.get(id), server, drafts.get(id)) ? null : 'conflict'
    try {
      const draft = readDraft(server)
      if (!draft) return null
      const { map, ...status } = draft
      working.set(id, { ...map, full: true, dirty: true })
      drafts.set(id, status)
      return matchesPublication(map, server, status) ? 'restored' : 'conflict'
    } catch {
      drafts.set(id, { error: 'Local draft unavailable. Check browser storage.' })
      return null
    }
  }

  function invalidate(id) {
    const current = saved(id)
    if (current) current.full = false
  }

  async function reload(id) {
    const original = get(id)
    const map = await api.maps.getMap(id)
    if (original !== get(id)) throw new Error('Map changed while reloading.')
    checkRead(saved(id), map)
    cachePublished(id, map)
    discard(id)
  }

  function update(id, patch) {
    const map = get(id)
    if (!map?.full) return null
    working.set(id, { ...map, ...patch, dirty: true })
    schedule(id)
    return get(id)
  }

  function updateMeta(id, metaPatch) {
    const map = get(id)
    if (!map) return null
    return update(id, { meta: { ...map.meta, ...metaPatch } })
  }

  async function save(id, { force = false, snapshot = get(id) } = {}) {
    if (!snapshot?.full || snapshot.id !== id) throw new Error('Map is not open')
    const base = saved(id)
    if (!base?.full || !matchesPublication(snapshot, base, drafts.get(id))) throw conflict(base)
    assertPublishable(snapshot)
    const patch = { version: snapshot.version, ...editable(snapshot) }
    if (snapshot.mapInstanceId) patch.mapInstanceId = snapshot.mapInstanceId
    if (snapshot.pgmDataUrl && snapshot.pgmDataUrl !== saved(id)?.pgmDataUrl) {
      patch.pgmDataUrl = snapshot.pgmDataUrl
    }
    const result = await api.maps.updateMap(id, patch, { force })
    if (saved(id) !== base) throw conflict(saved(id))
    const latest = working.get(id)
    try {
      if (!matchesInstance(snapshot, result) || result.version <= snapshot.version) {
        throw new Error('Unexpected map version or instance. Review the server copy.')
      }
      checkPublishedDocument(snapshot, result)
    } catch (e) {
      if (!latest) update(id, {})
      flushDrafts()
      throw e
    }
    put(result)
    if (latest && latest !== snapshot) {
      working.set(id, { ...latest, version: result.version, updatedAt: result.updatedAt })
      schedule(id)
    } else if (latest) discard(id)
    return get(id)
  }

  async function create(payload, { force = false } = {}) {
    assertPublishable(payload)
    const result = await api.maps.createMap(payload, { force })
    checkPublishedDocument(payload, result)
    return put(result)
  }

  async function remove(id, expected = saved(id)) {
    const current = await api.maps.getMap(id)
    if (saved(id) !== expected || !matchesPublication(expected, current) || !sameMapFrame(expected, current)) {
      throw conflict(current)
    }
    await api.maps.deleteMap(id, current)
    if (saved(id) !== expected) return
    maps.value = maps.value.filter(m => m.id !== id)
    if (!working.has(id) || matchesPublication(working.get(id), current, drafts.get(id))) discard(id)
  }

  return { maps, count, get, saved, load, loadFull, cachePublished, open, reload, update, updateMeta, save, create, remove, drafts, flushDrafts, discard, invalidate }
})
