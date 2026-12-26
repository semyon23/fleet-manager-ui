import { computed, onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useListReturn } from './useListReturn'
import { listEvents } from '../api/events'
import { startEventPolling } from './useEventPolling'
import { formatJournalEvent, journalMatches } from '../lib/journal'

export function useJournal(props) {
  const defaults = () => ({ sources: [], types: [], robotId: null, missionId: '', from: null, to: null })
  const filter = ref(defaults())
  const invalidPeriod = computed(() => {
    const { from, to } = filter.value
    return from != null && to != null && from >= to
  })
  const text = ref('')
  const entries = shallowRef([])
  const next = ref(null)
  const newer = ref(false)
  const error = ref('')
  const loading = ref(false)
  const loaded = ref(false)
  let pinned = false
  let polling = false
  const lines = computed(() => entries.value.map(e => ({ ...e, ...formatJournalEvent(e) })))
  const shown = computed(() => lines.value.filter(line => journalMatches(line, text.value)))
  const list = props.withFilters ? useListReturn('journal', { filter, text }, () => shown.value.length) : ref(null)
  let revision = 0
  let query = null
  let stop

  async function load(mode) {
    if (!query || document.visibilityState === 'hidden' || loading.value) return
    // A user action supersedes a slow refresh. Never start two polls at once.
    const background = mode === 'poll'
    if (background && (polling || (loaded.value && (query.to || newer.value)))) return
    const request = ++revision
    if (background) polling = true
    else loading.value = true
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
      if (background) polling = false
      else if (request === revision) loading.value = false
    }
  }

  function search() {
    const f = filter.value
    if (invalidPeriod.value) return
    const params = {
      source: f.sources.join(','), type: f.types.join(','), robotId: props.robotId || f.robotId,
      missionId: props.missionId || f.missionId.trim(), alarmId: props.alarmId, limit: props.limit,
      from: f.from != null ? new Date(f.from).toISOString() : null,
      to: f.to != null ? new Date(f.to).toISOString() : null,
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
  watch([() => props.robotId, () => props.missionId, () => props.alarmId], reset)
  search()
  onMounted(() => { stop = startEventPolling(() => load('poll')) })
  onBeforeUnmount(() => { revision++; stop?.() })
  return { filter, invalidPeriod, text, next, list, newer, error, loading, loaded, lines, shown, search, reset, load }
}
