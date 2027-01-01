import { matchesMapPublication } from './liveMap'
import { NO_DATA_MS } from './livePositions'

// Capture scalar IDs. A disconnect can change the live robot while a GET is pending.
export function trackSnapshot(robots) {
  return new Map(robots.map(robot => [robot.id, robot.track]))
}

export function matchesRoute(route, robot) {
  return !!route && !!robot && route.robotId === robot.id && route.track === robot.track &&
    (route.registrationId ?? null) === (robot.registrationId ?? null) &&
    route.mapId === robot.mapId && route.missionId === robot.mission
}

export function routesForMap(routes, map) {
  if (!map) return []
  return routes.filter(route => matchesMapPublication(route, map) &&
    (!map.mapInstanceId || (route.mapInstanceId === map.mapInstanceId && route.mapVersion === map.version)))
}

export function routesStaleAt(snapshot, now) {
  return snapshot.status === 'stale' ||
    (snapshot.updatedAt != null && now - snapshot.updatedAt >= NO_DATA_MS)
}

// Каждый выбор карты получает свой объект, в том числе при возврате A → B → A.
export function createLiveRoutePoller({ listRoutes, onChange, isVisible = () => true, now = Date.now }) {
  let selected = null

  function selectMap(id) {
    const snapshot = { status: id ? 'loading' : 'idle', routes: [], updatedAt: null }
    selected = id ? { id, snapshot, pending: false } : null
    onChange(snapshot)
    return refresh()
  }

  async function refresh() {
    const map = selected
    if (!map || map.pending || !isVisible()) return
    map.pending = true
    const requestedAt = now()
    try {
      const routes = await listRoutes(map.id)
      if (map !== selected) return
      map.snapshot = { status: 'ready', routes, updatedAt: requestedAt }
    } catch {
      if (map !== selected) return
      const status = map.snapshot.updatedAt === null ? 'unavailable' : 'stale'
      if (map.snapshot.status === status) return
      map.snapshot = { ...map.snapshot, status }
    } finally {
      map.pending = false
    }
    onChange(map.snapshot)
  }

  function dispose() {
    selected = null
  }

  return { selectMap, refresh, dispose }
}
