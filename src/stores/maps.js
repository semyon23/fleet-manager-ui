import { checkReturnedRules } from '../lib/editor/changes'
import { assertPublishable } from '../lib/nodeTraffic'
import { defineStore } from 'pinia'
import { ref, computed, reactive, onScopeDispose } from 'vue'
import * as api from '../api'
import { readDraft, writeDraft, removeDraft } from '../lib/mapDrafts'

const EDITABLE = ['name', 'width', 'height', 'meta', 'waypoints', 'edges', 'stations', 'zones', 'assignedRobots']

function editable(map) {
  return Object.fromEntries(EDITABLE.filter(key => key in map).map(key => [key, map[key]]))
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
      try {
        const savedAt = writeDraft(working.get(id), drafts.get(id)?.savedAt)
        drafts.set(id, savedAt ? { savedAt } : {
          error: 'Another tab saved a draft. Export your changes or use Save As.',
        })
      } catch {
        drafts.set(id, { savedAt: drafts.get(id)?.savedAt, error: 'Draft not saved locally. Download a JSON backup before leaving.' })
      }
    }
    pending.clear()
  }
  function discard(id, deleted = false) {
    pending.delete(id)
    working.delete(id)
    const status = drafts.get(id)
    drafts.delete(id)
    try { removeDraft(id, status?.savedAt, deleted) }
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
    const list = await api.maps.listMaps()
    maps.value = list.map(summary => {
      const current = saved(summary.id)
      if (current?.full && current.version >= summary.version) return current
      return { ...summary, full: false, dirty: false }
    })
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
      requests.set(id, api.maps.getMap(id).then(map => {
        if (saved(id)?.version > map.version) throw new Error('Map changed while loading. Retry.')
        return cachePublished(id, map)
      }).finally(() => requests.delete(id)))
    }
    return requests.get(id)
  }

  async function open(id) {
    const server = await loadFull(id)
    if (working.has(id)) return working.get(id).version === server.version ? null : 'conflict'
    try {
      const draft = readDraft(server)
      if (!draft) return null
      working.set(id, { ...draft.map, full: true, dirty: true })
      drafts.set(id, { savedAt: draft.savedAt, legacy: draft.legacy })
      return draft.map.version === server.version ? 'restored' : 'conflict'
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
    // Do not discard work until GET succeeds.
    const map = await api.maps.getMap(id)
    put(map)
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
    assertPublishable(snapshot)
    const patch = { version: snapshot.version, ...editable(snapshot) }
    if (snapshot.pgmDataUrl && snapshot.pgmDataUrl !== saved(id)?.pgmDataUrl) {
      patch.pgmDataUrl = snapshot.pgmDataUrl
    }
    const result = await api.maps.updateMap(id, patch, { force })
    const latest = working.get(id)
    try {
      checkReturnedRules(snapshot, result)
    } catch (e) {
      // Keep even an unchanged map available for export after an incompatible write.
      if (!latest) update(id, {})
      put(result)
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
    const result = put(await api.maps.createMap(payload, { force }))
    checkReturnedRules(payload, result)
    return result
  }

  async function remove(id) {
    await api.maps.deleteMap(id)
    maps.value = maps.value.filter(m => m.id !== id)
    discard(id, true)
  }

  return { maps, count, get, saved, load, loadFull, cachePublished, open, reload, update, updateMeta, save, create, remove, drafts, flushDrafts, discard, invalidate }
})
