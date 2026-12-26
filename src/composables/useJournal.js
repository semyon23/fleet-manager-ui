import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { listEvents } from '../api/events'
import { startEventPolling } from './useEventPolling'
import { formatJournalEvent, journalMatches } from '../lib/journal'

export function useJournal(props) {
  const defaults = () => ({ sources: [], types: [], robotId: null, missionId: '', period: null })
  const filter = ref(defaults())
  const text = ref('')
  const entries = shallowRef([])
  const next = ref(null)
  const list = ref(null)
  const newer = ref(false)
  const error = ref('')
  const loading = ref(false)
  const loaded = ref(false)
  let pinned = false
  const lines = computed(() => entries.value.map(e => ({ ...e, ...formatJournalEvent(e) })))
  const shown = computed(() => lines.value.filter(line => journalMatches(line, text.value)))
  let revision = 0
  let query = null
  let stop

  async function load(mode) {
    if (document.visibilityState === 'hidden' || loading.value) return
    if (mode === 'poll' && loaded.value && (query.from || newer.value)) return
    const request = ++revision
    loading.value = true
    try {
      const page = await listEvents({ ...query, before: mode === 'more' ? next.value : null })
      if (request !== revision) return
      error.value = ''
      if (mode === 'poll' && loaded.value && (pinned || list.value?.scrollTop > 0)) {
        // Keep the entire viewed page and its cursor stable until the operator returns to the top.
        newer.value = !!page.items.length && page.items[0].id !== entries.value[0]?.id
        return
      }
      if (mode === 'more') {
        if (page.nextCursor === next.value) throw new Error('Repeated journal cursor')
        const ids = new Set(entries.value.map(e => e.id))
        entries.value = [...entries.value, ...page.items.filter(e => !ids.has(e.id))]
        pinned = true
      } else {
        entries.value = page.items
        pinned = false
        newer.value = false
        if (list.value) list.value.scrollTop = 0
      }
      loaded.value = true
      next.value = page.nextCursor
    } catch (e) {
      if (request === revision) error.value = e.details ? Object.values(e.details).join(' · ') : e.message || 'Journal unavailable'
    } finally {
      if (request === revision) loading.value = false
    }
  }

  function search() {
    const f = filter.value
    const params = {
      source: f.sources.join(','), type: f.types.join(','), robotId: props.robotId || f.robotId,
      missionId: props.missionId || f.missionId.trim(), alarmId: props.alarmId, limit: props.limit,
      from: f.period && new Date(f.period[0]).toISOString(), to: f.period && new Date(f.period[1]).toISOString(),
    }
    if (!query || Object.keys(params).some(key => query[key] !== params[key])) {
      entries.value = []
      next.value = null
      newer.value = pinned = loaded.value = false
    }
    query = params
    revision++
    loading.value = false
    error.value = ''
    load('first')
  }
  function reset() {
    filter.value = defaults()
    text.value = ''
    search()
  }
  watch([() => props.robotId, () => props.missionId, () => props.alarmId], reset, { immediate: true })
  onMounted(() => { stop = startEventPolling(() => load('poll')) })
  onBeforeUnmount(() => { revision++; stop?.() })
  return { filter, text, next, list, newer, error, loading, loaded, lines, shown, search, reset, load }
}
