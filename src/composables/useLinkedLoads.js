import { computed } from 'vue'
import { useRobotsStore } from '../stores/robots'
import { usePositionStatus } from './usePositionStatus'
import { linkedLoads } from '../lib/cargoTracking'

// Reuse the fleet snapshot. A second fresh report for an ID makes it ambiguous.
export function useLinkedLoads(props, journeys) {
  const robots = useRobotsStore()
  const { staleStates } = usePositionStatus()
  return computed(() => {
    const mission = props.mission
    const robot = props.robot ?? robots.byId.get(mission?.robotId)
    if (!robot?.loads.length || !mission) return new Map()
    const stale = props.stale || staleStates.value.has(robot.id)
    return linkedLoads(robot, mission, {
      stale, journeys: journeys?.value,
      fleet: stale ? [] : robots.robots.filter(r => !staleStates.value.has(r.id)),
    })
  })
}
