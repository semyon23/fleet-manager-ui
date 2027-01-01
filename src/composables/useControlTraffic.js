import { onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { getTraffic } from '../api/traffic'
import { regressedObservations, sameTrafficMap, sameTrafficSources, trafficEndpointMissing,
  trafficLifetime } from '../lib/trafficSnapshot'

const POLL_MS = 1500

export function useControlTraffic({ scope, rereadMap }) {
  const state = shallowRef({ status: 'idle', snapshot: null })
  let selected
  let generation = 0
  let reading = false
  let interval
  let expiry
  let mounted = false

  function publish(status, snapshot = state.value.snapshot, lifetime = 0) {
    clearTimeout(expiry)
    state.value = { status, snapshot }
    if (status === 'ready') expiry = setTimeout(() => publish('stale'), lifetime)
  }

  async function recheck(previousSnapshot = null) {
    publish('checking', previousSnapshot)
    await rereadMap()
  }

  async function accept(current, snapshot, startedAt) {
    if (!sameTrafficMap(current.scope, snapshot)) return recheck()
    const previous = current.latest
    if (previous?.instanceId === snapshot.instanceId && snapshot.revision <= previous.revision) return
    if (current.retired.has(snapshot.instanceId)) return

    current.latest = snapshot
    if (previous && !sameTrafficSources(previous, snapshot)) {
      if (previous.instanceId !== snapshot.instanceId) current.retired.add(previous.instanceId)
      return recheck(state.value.snapshot)
    }
    if (regressedObservations(state.value.snapshot, snapshot)) return publish('stale')

    const lifetime = trafficLifetime(snapshot, performance.now() - startedAt, Date.now())
    if (lifetime <= 0) return publish('stale', state.value.snapshot ?? snapshot)
    publish('ready', snapshot, lifetime)
  }

  async function refresh() {
    const current = selected
    if (!current || reading || document.hidden || state.value.status === 'legacy') return
    const started = generation
    const startedAt = performance.now()
    reading = true
    try {
      const snapshot = await getTraffic(current.scope)
      if (generation === started && !document.hidden) await accept(current, snapshot, startedAt)
    } catch (error) {
      if (generation !== started || document.hidden) return
      if (!current.latest && trafficEndpointMissing(error)) publish('legacy', null)
      else if (error.status === 409 || error.code === 'MAP_NOT_FOUND') await recheck()
      else publish(state.value.snapshot ? 'stale' : 'unavailable')
    } finally {
      reading = false
      if (generation !== started) void refresh()
    }
  }

  function retry() {
    if (state.value.status === 'legacy') publish('loading', null)
    void refresh()
  }

  function syncPolling() {
    clearInterval(interval)
    interval = null
    if (document.hidden || !selected || !mounted) return
    void refresh()
    interval = setInterval(refresh, POLL_MS)
  }

  watch(() => {
    const key = scope()
    return key && JSON.stringify(key)
  }, key => {
    generation++
    selected = key ? { scope: scope(), latest: null, retired: new Set() } : null
    publish(selected ? 'loading' : 'idle', null)
    syncPolling()
  }, { immediate: true, flush: 'sync' })

  function onVisibility() {
    if (document.hidden) {
      generation++
      if (state.value.snapshot) publish('stale')
    }
    syncPolling()
  }

  onMounted(() => {
    mounted = true
    document.addEventListener('visibilitychange', onVisibility)
    syncPolling()
  })
  onScopeDispose(() => {
    generation++
    selected = null
    clearInterval(interval)
    clearTimeout(expiry)
    document.removeEventListener('visibilitychange', onVisibility)
  })
  return { state, retry }
}
