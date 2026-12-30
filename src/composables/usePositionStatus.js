import { computed, toRaw } from 'vue'
import { createSharedComposable, useNow } from '@vueuse/core'
import { useRobotsStore } from '../stores/robots'
import { useRobotMqtt } from './useRobotMqtt'
import { positionCounts, stateIsFresh } from '../lib/livePositions'

function stableIds(previous, next) {
  if (previous?.size === next.size && [...next].every(id => previous.has(id))) return previous
  return next
}

// Sample once per second across the whole app. MQTT frames must not trigger fleet scans.
export const usePositionStatus = createSharedComposable(() => {
  const robots = useRobotsStore()
  const mqtt = useRobotMqtt()
  const now = useNow({ interval: 1000 })
  const counts = computed(() => positionCounts(toRaw(robots.robots), now.value.getTime(),
    robots.pollSeconds, mqtt.state.value === 'open' ? mqtt.connectedAt.value : null))
  // Keep the map's label layout and route geometry stable on ticks with no status changes.
  const staleIds = computed(previous => stableIds(previous, counts.value.stale))
  const staleStates = computed(previous => {
    const time = now.value.getTime()
    const next = new Set()
    for (const robot of robots.robots) {
      if (robots.lastPollError || !stateIsFresh(robot, time, robots.pollSeconds)) next.add(robot.id)
    }
    return stableIds(previous, next)
  })
  return { now, counts, staleIds, staleStates }
})
