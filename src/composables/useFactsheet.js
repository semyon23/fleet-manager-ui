import { computed, shallowReactive, watch } from 'vue'
import { getRobotFactsheet } from '../api/robots'
import { getBaseUrl, getMockMode } from '../api/client'
import { connectionErrorText, registrationKey } from '../lib/fleet'

// Share the latest entry per registration between Robots and Live Map.
const cache = shallowReactive(new Map())
// Connection settings take effect on page reload.
const server = computed(() => [getBaseUrl(), getMockMode()])

function cacheKey(robot) {
  return JSON.stringify([server.value, registrationKey(robot)])
}

// List rows only read the cache. They must never start a request or evict another passport.
export function cachedChargingLimits(robot) {
  const entry = cache.get(cacheKey(robot))
  if (!entry || entry.version !== robot.factsheetReceivedAt || entry.error) return null
  return entry.data?.mobileRobotConfiguration?.batteryCharging ?? null
}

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
  const sheet = computed(() => entryFor(cacheKey(getRobot()), getRobot().factsheetReceivedAt))
  const viewing = computed(() => ['specifications', 'capabilities'].includes(tab.value))

  async function refresh() {
    const state = sheet.value
    if (state.loading) return
    const { id, manufacturer, serialNumber } = getRobot()
    state.loading = true
    state.missing = false
    try {
      const data = await getRobotFactsheet(id)
      if (!data || (data.manufacturer !== undefined && data.manufacturer !== manufacturer) ||
          (data.serialNumber !== undefined && data.serialNumber !== serialNumber)) {
        state.data = null
        state.error = 'Factsheet does not match this robot.'
      } else {
        state.error = ''
        state.data = data
      }
    } catch (e) {
      if (e.status === 404) {
        state.data = null
        state.error = ''
        state.missing = true
      } else {
        state.error = connectionErrorText(e) || 'Unable to read the factsheet.'
      }
    } finally {
      state.loading = false
    }
  }

  watch([sheet, viewing], ([state, open], [previous]) => {
    const updatingLimits = tab.value === 'overview' && previous?.key === state.key && previous !== state &&
      (previous.data || previous.loading || previous.missing || previous.error)
    if ((open || updatingLimits) && !state.data && !state.missing) refresh()
  }, { immediate: true })
  return { sheet, refresh }
}
