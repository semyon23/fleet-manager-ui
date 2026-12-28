import { computed, shallowReactive, watch } from 'vue'
import { getRobotFactsheet } from '../api/robots'
import { getBaseUrl, getMockMode } from '../api/client'
import { connectionErrorText } from '../lib/fleet'

// Share the latest entry per registration between Robots and Live Map.
const cache = new Map()
function entryFor(key, version) {
  const cached = cache.get(key)
  if (!cached || cached.version !== version) {
    cache.delete(key)
    if (cache.size >= 24) cache.delete(cache.keys().next().value)
    cache.set(key, shallowReactive({ key, version, data: null, loading: false, error: '', missing: false }))
  }
  return cache.get(key)
}

export function useFactsheet(getRobot, tab) {
  // A new registration or timestamp gets a separate entry, even with an older request in flight.
  const key = computed(() => {
    const r = getRobot()
    return JSON.stringify([getBaseUrl(), getMockMode(), r.id, r.createdAt, r.manufacturer, r.serialNumber])
  })
  const sheet = computed(() => entryFor(key.value, getRobot().factsheetReceivedAt))
  const viewing = computed(() => ['specifications', 'capabilities'].includes(tab.value))

  async function refresh() {
    const state = sheet.value
    if (state.loading) return
    const { id, manufacturer, serialNumber } = getRobot()
    state.loading = true
    state.error = ''
    state.missing = false
    try {
      const data = await getRobotFactsheet(id)
      if (!data || (data.manufacturer && data.manufacturer !== manufacturer) ||
          (data.serialNumber && data.serialNumber !== serialNumber)) {
        state.data = null
        state.error = 'Factsheet does not match this robot.'
      } else {
        state.data = data
      }
    } catch (e) {
      if (e.status === 404) {
        state.data = null
        state.missing = true
      } else {
        state.error = connectionErrorText(e) || 'Unable to read the factsheet.'
      }
    } finally {
      state.loading = false
    }
  }

  watch([sheet, viewing], ([state, open], [previous]) => {
    const updatingLimits = tab.value === 'overview' && previous?.key === state.key && previous !== state && previous.data
    if ((open || updatingLimits) && !state.data && !state.missing) refresh()
  }, { immediate: true })
  return { sheet, refresh }
}
