import { computed, shallowReactive, watch } from 'vue'
import { getRobotFactsheet } from '../api/robots'
import { getBaseUrl, getMockMode } from '../api/client'
import { connectionErrorText, registrationKey } from '../lib/fleet'

// Share the latest entry per registration between Robots and Live Map.
const cache = shallowReactive(new Map())
// Connection settings take effect on page reload.
const server = computed(() => [getBaseUrl(), getMockMode()])
const empty = Object.freeze({ data: null, loading: false, error: '', missing: false, verified: false })

function cacheKey(robot) {
  return JSON.stringify([server.value, registrationKey(robot)])
}

function passportVersion(robot) {
  return robot.factsheetRevision ? 'revision:' + robot.factsheetRevision : 'received:' + (robot.factsheetReceivedAt ?? '')
}

function cachedEntry(key, version) {
  const entry = cache.get(key)
  return entry?.version === version ? entry : null
}

// List rows only read the cache. They must never start a request or evict another passport.
export function cachedChargingLimits(robot) {
  const entry = cachedEntry(cacheKey(robot), passportVersion(robot))
  if (!entry || entry.error) return null
  return entry.data?.mobileRobotConfiguration?.batteryCharging ?? null
}

function entryFor(key, version) {
  const cached = cachedEntry(key, version)
  if (cached) return cached
  cache.delete(key)
  if (cache.size >= 24) cache.delete(cache.keys().next().value)
  const entry = shallowReactive({ ...empty, version })
  cache.set(key, entry)
  return entry
}

export function useFactsheet(getRobot, tab) {
  const key = computed(() => cacheKey(getRobot()))
  const version = computed(() => passportVersion(getRobot()))
  const sheet = computed(() => cachedEntry(key.value, version.value) ?? empty)
  const viewing = computed(() => ['specifications', 'capabilities'].includes(tab.value))

  async function refresh() {
    const requestKey = key.value
    const state = entryFor(requestKey, version.value)
    if (state.loading) return
    const { id, manufacturer, serialNumber, registrationId, factsheetRevision } = getRobot()
    state.loading = true
    state.missing = false
    try {
      const { data, metadata } = await getRobotFactsheet({ id, registrationId, factsheetRevision })
      if (cache.get(requestKey) !== state) return
      if (!data || (data.manufacturer !== undefined && data.manufacturer !== manufacturer) ||
          (data.serialNumber !== undefined && data.serialNumber !== serialNumber)) {
        state.data = null
        state.error = 'Factsheet does not match this robot.'
      } else {
        state.error = ''
        state.data = data
        state.verified = metadata.verified
      }
    } catch (e) {
      if (cache.get(requestKey) !== state) return
      if (e.status === 404) {
        state.data = null
        state.error = ''
        state.missing = true
      } else {
        state.error = e.code === 'FACTSHEET_CHANGED' ? e.message : connectionErrorText(e) || 'Unable to read the factsheet.'
      }
    } finally {
      state.loading = false
    }
  }

  watch([key, version, viewing], ([currentKey, currentVersion, open], [previousKey]) => {
    const previous = cache.get(currentKey)
    const updatingLimits = tab.value === 'overview' && previous && previousKey === currentKey && previous.version !== currentVersion &&
      (previous.data || previous.loading || previous.missing || previous.error)
    if ((open || updatingLimits) && !sheet.value.data && !sheet.value.missing) void refresh()
  }, { immediate: true })
  return { sheet, refresh }
}
