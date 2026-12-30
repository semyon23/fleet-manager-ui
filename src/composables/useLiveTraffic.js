import { computed, shallowRef, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { listMissions } from '../api/missions'
import { activeMissions } from '../lib/missions'
import { liveMapId } from '../lib/fleet'
import { diagnoseRobot } from '../lib/robotDiagnostics'
import { nextMission } from '../lib/missionExecution'
import { freshnessLimit } from '../lib/livePositions'
import { trackSnapshot } from '../lib/liveRoutePolling'
import { useMissionPolling, missionSeconds } from './useMissionPolling'
import { usePositionStatus } from './usePositionStatus'
import { useSelectedRobotMission } from './useSelectedRobotMission'

// One paged list for the fleet. Queued work cannot explain a robot's current stop.
export function useLiveTraffic(fleet, mapFleet, selected) {
  const { now, staleStates } = usePositionStatus()
  const visible = useDocumentVisibility()
  const enabled = computed(() => visible.value === 'visible' && !fleet.lastPollError &&
    mapFleet.value.some(r => r.mission && !staleStates.value.has(r.id)))
  const list = shallowRef(null)
  const missions = computed(() => list.value && now.value.getTime() - list.value.at < freshnessLimit(missionSeconds.value)
    ? list.value.byId : null)
  const failed = shallowRef(false)
  watch(enabled, () => {
    list.value = null
    failed.value = false
  })
  useMissionPolling(enabled, async stopped => {
    try {
      const before = trackSnapshot(fleet.robots)
      const at = Date.now()
      const current = await activeMissions(query =>
        listMissions({ ...query, state: 'RUNNING,PAUSED,ASSIGNED,CANCELING' }), stopped)
      if (stopped()) return
      list.value = { at, byId: new Map(current.map(m => [m.id, { ...m, track: before.get(m.robotId) }])) }
      failed.value = false
    } catch {
      if (stopped()) return
      list.value = null
      failed.value = true
    }
  })

  function missionFor(robot) {
    if (staleStates.value.has(robot.id)) return null
    const m = missions.value?.get(robot.mission)
    return m && m.track === robot.track && m.robotId === robot.id && m.mapId === liveMapId(robot) ? m : null
  }

  function nextFor(route) {
    const robot = selected()
    if (!robot || !route || !missions.value) return null
    return nextMission([route], missionFor(robot), missions.value)
  }

  // Older gateways may expose only the individual mission endpoint.
  const fallback = useSelectedRobotMission(() => failed.value ? selected() : null)
  const snapshot = computed(() => {
    const robot = selected()
    if (!robot?.mission) return { status: 'idle', mission: null }
    if (failed.value) return fallback.value
    const mission = missionFor(robot)
    return { status: mission ? 'ready' : list.value ? 'unavailable' : 'loading', mission }
  })
  const waiting = computed(() => {
    if (visible.value !== 'visible' || fleet.lastPollError || (enabled.value && !missions.value)) return null
    const ids = new Set()
    for (const robot of mapFleet.value) {
      if (!robot.mission || robot.driving) continue
      const m = missionFor(robot)
      if (m && diagnoseRobot(robot, m).waitingForTraffic) ids.add(robot.id)
    }
    return ids
  })
  return { waiting, snapshot, failed, missionFor, nextFor }
}
