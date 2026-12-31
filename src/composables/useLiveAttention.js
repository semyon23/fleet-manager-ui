import { computed } from 'vue'
import { attentionReason, issueSnapshot, lastKnownIssue } from '../lib/robotAttention'
import { dispatchUnavailable } from '../lib/robotDiagnostics'

// Reuse the fleet snapshots and State freshness clock. No per-robot polling or MQTT pose dependency.
export function useLiveAttention({ activity, fleet, staleStates, missionFor, alarms, alarmsStale }) {
  const snapshot = computed(previous => {
    const issues = new Map()
    let unavailable = !!fleet.lastPollError
    for (const robot of fleet.robots) {
      if (fleet.lastPollError || dispatchUnavailable(robot)) {
        unavailable = true
        const saved = lastKnownIssue(previous?.issues.get(robot.id), robot)
        if (saved) issues.set(robot.id, saved)
        continue
      }
      const reason = attentionReason(robot, {
        stale: staleStates.value.has(robot.id),
        mission: robot.mission ? missionFor(robot) : null,
        alarms: alarms.activeByRobot.get(robot.id)?.items,
        alarmsStale: alarmsStale.value,
      })
      if (reason) issues.set(robot.id, issueSnapshot(robot, reason))
    }
    return { issues, unavailable }
  })
  // Keep the last snapshot through filter changes, but evaluate it only when requested.
  return computed(() => activity.value === 'attention' ? snapshot.value : null)
}
