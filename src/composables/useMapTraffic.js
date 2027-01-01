import { computed } from 'vue'
import { getMockMode } from '../api/client'
import { sameTrafficMap, trafficScope } from '../lib/trafficSnapshot'
import { controlWaiting, indexTraffic, robotTraffic } from '../lib/controlTrafficView'
import { useControlTraffic } from './useControlTraffic'
import { useLiveRoutes } from './useLiveRoutes'

export function useMapTraffic({ fleet, map, published, application, applicationReady, staleStates, now, rereadMap }) {
  const mock = getMockMode()
  const scope = computed(() => {
    if (mock || !published.value || application.value.status === 'conflict') return null
    return trafficScope(map.value, application.value.data)
  })
  const { state, retry } = useControlTraffic({ scope: () => scope.value, rereadMap })
  const legacyMode = computed(() => mock || !map.value?.mapInstanceId || state.value.status === 'legacy')
  const legacyAllowed = computed(() => legacyMode.value && published.value && applicationReady.value)
  const legacy = useLiveRoutes(fleet, map, legacyAllowed, now)

  const snapshot = computed(() => sameTrafficMap(scope.value, state.value.snapshot) ? state.value.snapshot : null)
  const control = computed(() => snapshot.value && indexTraffic(snapshot.value))
  const controlStatus = computed(() => state.value.status === 'ready' && !applicationReady.value ? 'stale' : state.value.status)
  const routeStatus = computed(() => legacyMode.value ? legacy.routeData.value.status : controlStatus.value)
  const routesStale = computed(() => legacyMode.value ? legacy.routesStale.value : controlStatus.value !== 'ready')
  const controlRoutes = computed(() => control.value ? [...control.value.routes.values()] : [])
  const compatibleRoutes = computed(() => legacyMode.value ? legacy.compatibleRoutes.value : controlRoutes.value)

  const routeNotice = computed(() => {
    if (legacyMode.value) return legacy.routeNotice.value
    if (controlStatus.value === 'unavailable') return 'Control traffic unavailable'
    if (controlStatus.value === 'checking') return 'Checking Control traffic context…'
    if (controlStatus.value === 'stale' && snapshot.value) {
      return 'Last known traffic · ' + new Date(snapshot.value.capturedAt).toLocaleTimeString('en-GB')
    }
    return ''
  })

  function reportFor(robot, mission) {
    return robotTraffic(control.value, robot, mission)
  }

  function routeFor(robot, mission) {
    return legacyMode.value ? legacy.routeFor(robot) : reportFor(robot, mission)?.route
  }

  const waiting = computed(() => fleet.lastPollAt && !fleet.lastPollError && controlStatus.value === 'ready'
    ? controlWaiting(control.value, fleet.byId, staleStates.value) : null)

  return {
    state, snapshot, control, legacyMode, controlStatus, waiting, routesStale, compatibleRoutes,
    routeStatus, routeNotice, reportFor, routeFor, retry,
  }
}
