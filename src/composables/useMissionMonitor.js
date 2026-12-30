import { computed, shallowRef, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { useRobotsStore } from '../stores/robots'
import { listRoutes } from '../api/routes'
import { useMissionPolling, missionSeconds } from './useMissionPolling'
import { usePositionStatus } from './usePositionStatus'
import { freshnessLimit } from '../lib/livePositions'
import { matchesRoute, trackSnapshot } from '../lib/liveRoutePolling'
import { missionLimits } from './useMissionLimits'
import { missionLinks, monitorMission, robotIssue } from '../lib/missionMonitor'

// Evaluate the whole queue at the poll timestamp. Only the drawer needs a ticking clock.
export function useMissionMonitor(active, checkedAt, error, history) {
  const robots = useRobotsStore()
  const { now, staleStates } = usePositionStatus()
  const visibility = useDocumentVisibility()
  const live = computed(() => !history.value && !!checkedAt.value && !error.value && visibility.value === 'visible')

  // A single route snapshot covers all potential pairs and the open execution panel.
  const needsRoutes = computed(() => {
    if (!live.value || !robots.lastPollAt || robots.lastPollError) return false
    const assigned = new Set(active.value.filter(m => m.state === 'ASSIGNED' && m.robotId).map(m => m.robotId))
    return active.value.some(m => assigned.has(m.robotId) && ['RUNNING', 'PAUSED'].includes(m.state))
  })
  const snapshot = shallowRef(null)
  watch(needsRoutes, () => { snapshot.value = null })
  useMissionPolling(needsRoutes, async stopped => {
    try {
      const before = trackSnapshot(robots.robots)
      const at = Date.now()
      const routes = await listRoutes()
      if (!stopped()) snapshot.value = { at, routes: routes.map(r => ({ ...r, track: before.get(r.robotId) })) }
    } catch { if (!stopped()) snapshot.value = null }
  })
  const expired = computed(() => !snapshot.value ||
    now.value.getTime() - Math.min(snapshot.value.at, checkedAt.value) >= freshnessLimit(missionSeconds.value))
  const links = computed(() => {
    if (expired.value || robots.lastPollError) return new Map()
    const current = snapshot.value.routes.filter(r => {
      const robot = robots.byId.get(r.robotId)
      return matchesRoute(r, robot) && !staleStates.value.has(robot.id)
    })
    return missionLinks(active.value, current)
  })
  const issues = computed(() => {
    const found = new Map()
    if (!live.value || robots.lastPollError) return found
    for (const m of active.value) {
      const issue = robotIssue(m, robots.byId.get(m.robotId))
      if (issue) found.set(m.id, issue)
    }
    return found
  })
  const reports = computed(previous => {
    // Preserve filter membership on a failed refresh. Hide stale hints in the view.
    if (!live.value && previous) return previous
    const result = new Map()
    if (live.value) {
      for (const m of active.value) {
        result.set(m.id, monitorMission(m, checkedAt.value, missionLimits.value, issues.value.get(m.id), links.value.get(m.id)))
      }
    }
    return result
  })
  return { reports }
}
