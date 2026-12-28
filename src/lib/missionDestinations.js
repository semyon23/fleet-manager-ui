import { routeNetwork } from './editor/routeCheck'
import { inspectionIndex } from './mapInspection'

// Keep the station ID in the request. Control chooses the actual approach.
export function missionDestinations(map) {
  const graph = routeNetwork(map)
  const { nodes } = inspectionIndex({ ...map, edges: [], zones: [] })
  const items = [...map.stations, ...map.waypoints].map(node => {
    const item = nodes.get(node.id)
    item.problem = graph.destinationProblem(node.id)
    const showType = item.kind === 'station' && !node.name?.toLowerCase().includes(item.label.toLowerCase())
    item.name = [node.id, node.name !== node.id && node.name, showType && item.label]
      .filter(Boolean).join(' · ')
    return item
  })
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
