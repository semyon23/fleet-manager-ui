import { computed, shallowRef, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { listMissions } from '../api/missions'
import { activeMissions } from '../lib/missions'
import { diagnoseRobot } from '../lib/robotDiagnostics'
import { useMissionPolling } from './useMissionPolling'
import { useSelectedRobotMission } from './useSelectedRobotMission'

// One paged list for the fleet. Queued work cannot explain a robot's current stop.
export function useLiveTraffic(fleet, selected) {
  const visible = useDocumentVisibility()
  const enabled = computed(() => visible.value === 'visible' && !fleet.lastPollError &&
    fleet.robots.some(r => r.mission && r.connection === 'ONLINE'))
  const missions = shallowRef(null)
  const failed = shallowRef(false)
  watch(enabled, () => {
    missions.value = null
    failed.value = false
  })
  useMissionPolling(enabled, async stopped => {
    try {
      const current = await activeMissions(query =>
        listMissions({ ...query, state: 'RUNNING,PAUSED,ASSIGNED,CANCELING' }), stopped)
      if (stopped()) return
      missions.value = new Map(current.map(m => [m.id, m]))
      failed.value = false
    } catch {
      if (stopped()) return
      missions.value = null
      failed.value = true
    }
  })

  function missionFor(robot) {
    const m = missions.value?.get(robot.mission)
    return m && m.robotId === robot.id && (!robot.mapId || m.mapId === robot.mapId) ? m : null
  }

  // Older gateways may expose only the individual mission endpoint.
  const fallback = useSelectedRobotMission(() => failed.value ? selected() : null)
  const snapshot = computed(() => {
    const robot = selected()
    if (!robot?.mission) return { status: 'idle', mission: null }
    if (failed.value) {
      const m = fallback.value.mission
      if (m && robot.mapId && robot.mapId !== m.mapId) return { status: 'unavailable', mission: null }
      return fallback.value
    }
    const mission = missionFor(robot)
    return { status: mission ? 'ready' : missions.value ? 'unavailable' : 'loading', mission }
  })
  const waiting = computed(() => {
    if (visible.value !== 'visible' || fleet.lastPollError || (enabled.value && !missions.value)) return null
    const ids = new Set()
    for (const robot of fleet.robots) {
      if (!robot.mission || robot.driving) continue
      const m = missionFor(robot)
      if (m && diagnoseRobot(robot, m).waitingForTraffic) ids.add(robot.id)
    }
    return ids
  })
  return { waiting, snapshot, failed, missionFor }
}
