import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { getMockMode } from '../api/client'
import { getMapApplication } from '../api/maps'
import { matchesMapApplication, networkForMap } from '../lib/mapApplication'

const POLL_MS = 15_000

export function useMapApplication(getMap) {
  const state = shallowRef({ status: 'idle' })
  const network = computed(() => state.value.status === 'current' ? networkForMap(getMap(), state.value.data) : null)
  let context
  let timer

  function refresh() {
    const read = context
    if (!read?.map.mapInstanceId || document.hidden) return
    return read.pending ??= readApplication(read).finally(() => { read.pending = null })
  }

  async function readApplication(read) {
    try {
      const data = await getMapApplication(read.map)
      if (read !== context) return
      state.value = matchesMapApplication(read.map, data)
        ? { status: 'current', data }
        : { status: 'conflict' }
    } catch (error) {
      if (read !== context) return
      state.value = {
        status: error.status === 409 ? 'conflict' : 'unavailable',
        data: state.value.data, error: error.message,
      }
    }
  }

  async function verify() {
    const read = context
    if (read?.pending) await read.pending
    if (read === context) return refresh()
  }

  watch(() => {
    const m = getMap()
    return m && JSON.stringify([m.id, m.mapInstanceId, m.version])
  }, () => {
    const map = getMap()
    context = map && !getMockMode() ? { map } : null
    state.value = { status: !context ? 'idle' : !map.mapInstanceId ? 'legacy' : 'checking' }
    void refresh()
  }, { immediate: true, flush: 'sync' })

  onMounted(() => {
    timer = setInterval(refresh, POLL_MS)
    document.addEventListener('visibilitychange', refresh)
  })
  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', refresh)
    context = null
  })
  return { state, network, refresh, verify }
}
