import { routeNetwork } from './editor/routeCheck'
import { selectableNodes } from './mapInspection'

// Keep the station ID in the request. Control chooses the actual approach.
export function missionDestinations(map) {
  const graph = routeNetwork(map)
  const { nodes, items } = selectableNodes(map)
  for (const item of items) {
    item.problem = graph.destinationProblem(item.id)
    if (item.kind === 'station' && Object.hasOwn(item.raw, 'compassRequirements')) {
      item.approaches = graph.approaches(item.id)
    }
  }
  return { nodes, items, invalid: graph.invalid?.message, problem: graph.destinationProblem }
}

// Several visits can share a destination, including coincident points on older maps.
export function stepPins(steps, nodes) {
  const pins = new Map()
  steps.forEach((step, index) => {
    const point = nodes.get(step.nodeId)
    if (!point) return
    const key = point.x + ',' + point.y
    if (!pins.has(key)) pins.set(key, { key, x: point.x, y: point.y, indices: [] })
    pins.get(key).indices.push(index)
  })
  return [...pins.values()]
}
