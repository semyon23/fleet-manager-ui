import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { listRoutes as fetchRoutes } from '../api/routes'
import { createLiveRoutePoller, matchesRoute, routesForMap, routesStaleAt, trackSnapshot } from '../lib/liveRoutePolling'

const ROUTES_POLL_MS = 1500

export function useLiveRoutes(fleet, activeMap, routesAllowed, now) {
  const routeData = shallowRef()
  const poller = createLiveRoutePoller({
    async listRoutes(id) {
      const before = trackSnapshot(fleet.robots)
      const routes = await fetchRoutes(id)
      return routes.filter(route => route.mapId === id)
        .map(route => ({ ...route, track: before.get(route.robotId) }))
    },
    isVisible: () => !document.hidden,
    onChange: snapshot => { routeData.value = snapshot },
  })

  // Reload the routes for a new graph even if its ID is unchanged.
  const published = computed(() => fleet.lastPollAt && routesAllowed.value && activeMap.value)
  watch(published, map => poller.selectMap(map?.id), { immediate: true })
  let timer
  onMounted(() => {
    timer = setInterval(poller.refresh, ROUTES_POLL_MS)
    document.addEventListener('visibilitychange', poller.refresh)
  })
  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', poller.refresh)
    poller.dispose()
  })

  const compatibleRoutes = computed(() => routesForMap(routeData.value.routes, published.value))
  const routeByRobot = computed(() => new Map(compatibleRoutes.value.map(route => [route.robotId, route])))
  const routesStale = computed(() => routesStaleAt(routeData.value, now.value.getTime()))
  const routeNotice = computed(() => {
    const snapshot = routeData.value
    if (snapshot.status === 'unavailable') return 'Routes unavailable'
    if (routesAllowed.value && compatibleRoutes.value.length < snapshot.routes.length) {
      return 'Routes for a different map version hidden'
    }
    if (!routesStale.value) return ''
    return 'Route data is out of date · Last updated ' + new Date(snapshot.updatedAt).toLocaleString('en-GB')
  })

  function routeFor(robot) {
    const route = routeByRobot.value.get(robot?.id)
    return matchesRoute(route, robot) ? route : null
  }

  return { routeData, compatibleRoutes, routesStale, routeNotice, routeFor }
}
