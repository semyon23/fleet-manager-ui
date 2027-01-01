import { computed, shallowRef, watch } from 'vue'
import { hasStationReport } from '../lib/controlStationVisits'
import { sameTrafficMap, sameTrafficSources } from '../lib/trafficSnapshot'

function sameSource(previous, next) {
  return sameTrafficMap(previous, next) && sameTrafficSources(previous, next)
}

function complete(frame) {
  return frame?.visitsComplete === true && Array.isArray(frame.stations) && frame.stations.every(station => station.visitsComplete)
}

export function useStationFeed({ snapshot, controlStatus, legacyMode }) {
  const lastComplete = shallowRef(null)
  const seen = shallowRef(null)
  watch([snapshot, controlStatus], ([frame, status]) => {
    if (!sameSource(lastComplete.value, frame)) lastComplete.value = null
    if (!sameSource(seen.value, frame)) seen.value = null
    if (hasStationReport(frame)) seen.value = frame
    if (status === 'ready' && complete(frame)) lastComplete.value = frame
  }, { immediate: true, flush: 'sync' })

  const legacy = computed(() => legacyMode.value || !!snapshot.value && !seen.value)
  const frame = computed(() => {
    const latest = snapshot.value
    if (legacy.value || !latest) return null
    if (controlStatus.value === 'ready' && complete(latest)) return latest
    return lastComplete.value || latest
  })
  const current = computed(() => !!frame.value && frame.value === snapshot.value && controlStatus.value === 'ready')
  return { legacy, frame, current }
}
