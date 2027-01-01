import { computed, ref, shallowRef, watch } from 'vue'
import { listEvents } from '../api/events'
import { listMissionEvents } from '../api/missions'
import { isFinished } from '../lib/missions'
import { mergeHistory } from '../lib/missionExecution'
import { useMissionPolling } from './useMissionPolling'

// One history per keyed mission drawer, shared by Timeline, Events and the final reason.
export function useMissionTimeline(mission, open) {
  const history = shallowRef({ items: [], nextCursor: null })
  const error = ref('')
  const legacy = ref(false)
  const loaded = ref(false)
  const loadingMore = ref(false)
  const olderError = ref('')
  const cursors = new Set()
  const enabled = computed(() => {
    const m = mission.value
    if (!m) return false
    if (open.value) return m.state + ':open'
    return ['FAILED', 'CANCELED'].includes(m.state) ? m.state : false
  })
  const reason = computed(() => history.value.items.findLast(e => e.source === 'MISSION' &&
    e.type === 'STATE' && e.state === mission.value?.state)?.reason)

  async function firstPage(id) {
    if (!legacy.value) {
      try {
        return await listEvents({ missionId: id, limit: 100 })
      } catch (e) {
        if (loaded.value || ![404, 405, 501].includes(e.status)) throw e
      }
    }
    const items = await listMissionEvents(id)
    return { items: items.map(e => ({ ...e, source: 'MISSION' })), nextCursor: null, legacy: true }
  }

  const retry = useMissionPolling(enabled, async stopped => {
    const id = mission.value.id
    try {
      const page = await firstPage(id)
      if (stopped()) return
      const merged = mergeHistory(history.value, page, id)
      if (merged.nextCursor !== history.value.nextCursor) cursors.clear()
      history.value = merged
      legacy.value = !!page.legacy
      loaded.value = true
      error.value = ''
    } catch (e) {
      if (!stopped()) error.value = e.message || 'Timeline unavailable'
    }
    return !isFinished(mission.value) || (open.value && !legacy.value)
  })

  watch(open, () => { olderError.value = '' })
  async function more() {
    const before = history.value.nextCursor
    if (!before || loadingMore.value || !open.value || document.hidden) return
    loadingMore.value = true
    olderError.value = ''
    try {
      const id = mission.value.id
      const page = await listEvents({ missionId: id, limit: 100, before })
      if (before !== history.value.nextCursor || !open.value) return
      if (page.nextCursor === before || cursors.has(page.nextCursor)) throw new Error('Repeated journal cursor')
      cursors.add(before)
      history.value = mergeHistory(history.value, page, id, true)
    } catch (e) {
      if (before === history.value.nextCursor) olderError.value = e.message || 'Earlier events unavailable'
    } finally {
      loadingMore.value = false
    }
  }
  return { history, reason, loaded, error, legacy, retry, more, loadingMore, olderError }
}
