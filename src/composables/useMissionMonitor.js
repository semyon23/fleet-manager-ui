import { computed, shallowRef, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { useRobotsStore } from '../stores/robots'
import { listRoutes } from '../api/routes'
import { useMissionPolling } from './useMissionPolling'
import { missionLimits } from './useMissionLimits'
import { missionLinks, monitorMission, robotIssue } from '../lib/missionMonitor'

// Evaluate the whole queue at the poll timestamp. Only the drawer needs a ticking clock.
export function useMissionMonitor(active, checkedAt, error, history) {
  const robots = useRobotsStore()
  const visibility = useDocumentVisibility()
  const live = computed(() => !history.value && !!checkedAt.value && !error.value && visibility.value === 'visible')

  // A single route snapshot covers all potential pairs and the open execution panel.
  const needsRoutes = computed(() => {
    if (!live.value) return false
    const assigned = new Set(active.value.filter(m => m.state === 'ASSIGNED' && m.robotId).map(m => m.robotId))
    return active.value.some(m => assigned.has(m.robotId) && ['RUNNING', 'PAUSED'].includes(m.state))
  })
  const routes = shallowRef([])
  watch(needsRoutes, () => { routes.value = [] })
  useMissionPolling(needsRoutes, async stopped => {
    try {
      const current = await listRoutes()
      if (!stopped()) routes.value = current
    } catch { if (!stopped()) routes.value = [] }
  })
  const links = computed(() => missionLinks(active.value, routes.value))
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
  const sharedRoutes = computed(() => needsRoutes.value ? routes.value : null)
  return { reports, sharedRoutes }
}
