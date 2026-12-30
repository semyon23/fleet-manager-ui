import { computed, onMounted, onScopeDispose, shallowReactive, shallowRef, watch } from 'vue'
import { getMap, listMaps } from '../api/maps'
import { useMapsStore } from '../stores/maps'

const CHECK_MS = 60_000

export function sameMapFrame(a, b) {
  return a.id === b.id && a.width === b.width && a.height === b.height &&
    a.meta.resolution === b.meta.resolution &&
    [0, 1, 2].every(i => (a.meta.origin[i] ?? 0) === (b.meta.origin[i] ?? 0))
}

function differentInstance(a, b) {
  if (a.mapInstanceId && b.mapInstanceId) return a.mapInstanceId !== b.mapInstanceId
  return !!(a.createdAt && b.createdAt && Date.parse(a.createdAt) !== Date.parse(b.createdAt))
}

function matchesPublication(map, expected) {
  if (!expected) return true
  if (differentInstance(expected, map)) return false
  return map.version > expected.version || (map.version === expected.version && sameMapFrame(map, expected))
}

export function useLiveMapVersion(selectedId) {
  const maps = useMapsStore()
  const selection = shallowRef()
  const checks = new Map()
  const activeMap = computed(() => selection.value?.map)
  const needsReload = computed(() => {
    const { map, published, replaced } = selection.value
    return !!map && !!published && (replaced || published.version !== map.version || !sameMapFrame(map, published))
  })
  const routesAllowed = computed(() => !!activeMap.value && !!selection.value.published && !needsReload.value)
  const positionsAllowed = computed(() => {
    const { map, published, replaced } = selection.value
    return !!map && !!published && !replaced && sameMapFrame(map, published)
  })

  function record(state, published) {
    // A reappearing ID can describe another map, even at the same version.
    state.replaced ||= !published || differentInstance(state.map, published) || published.version < state.map.version
    state.published = published
    state.checkedAt = Date.now()
    checks.set(state.id, { published, checkedAt: state.checkedAt, replaced: state.replaced })
  }

  async function check() {
    const state = selection.value
    if (document.hidden || !state || state.busy) return
    state.busy = 'check'
    try {
      if (!state.id) {
        await maps.load()
        state.error = ''
        return
      }
      // maps.load() invalidates older graphs. Keep the displayed copy until Reload.
      const list = await listMaps()
      if (state !== selection.value) return
      const summary = list.find(m => m.id === state.id) ?? null
      if (!state.map) {
        state.published = summary
        state.error = 'reload'
        return
      }
      record(state, summary)
      state.error = ''
    } catch {
      state.error = 'check'
    } finally {
      state.busy = ''
    }
  }

  async function reload() {
    const state = selection.value
    if (!state.id || state.busy) return
    state.busy = 'reload'
    const cached = maps.saved(state.id)
    try {
      const map = await getMap(state.id)
      if (state !== selection.value) return
      // The initial list can arrive after a direct link has started loading the map.
      const current = maps.saved(state.id)
      const expected = cached === current ? state.published ?? current : current
      if ((cached && !current) || !matchesPublication(map, expected)) {
        state.error = 'changed'
        return
      }
      state.map = maps.cachePublished(state.id, map)
      state.replaced = false
      record(state, state.map)
      state.error = ''
    } catch (error) {
      if (state !== selection.value) return
      if (error.status === 404 && state.map) {
        record(state, null)
        state.error = ''
      } else state.error = 'reload'
    } finally {
      state.busy = ''
    }
  }

  async function retry() {
    const state = selection.value
    if (!state.id) return check()
    if (state.error !== 'changed') return reload()
    await check()
    if (selection.value === state && state.error !== 'check') return reload()
  }

  watch(selectedId, id => {
    const cached = maps.saved(id)
    const map = cached?.full ? cached : null
    // A → B → A must invalidate both earlier requests, including the first A.
    selection.value = shallowReactive({ id, map, busy: '', error: '', replaced: false, ...checks.get(id) })
    if (id && !map) reload()
    else check()
  }, { immediate: true, flush: 'sync' })

  let timer
  onMounted(() => {
    timer = setInterval(check, CHECK_MS)
    document.addEventListener('visibilitychange', check)
  })
  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', check)
    selection.value = null
  })

  return { activeMap, selection, needsReload, routesAllowed, positionsAllowed, check, reload, retry }
}
