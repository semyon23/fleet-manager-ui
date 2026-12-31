import { compareMapInstance, mapFrame, sameMapFrame } from './liveMap'

// Keep only the reviewed targets and their approaches, never the map image or the entire graph.
function geometry(nodes, ids) {
  const targets = new Set(ids)
  for (const id of ids) {
    for (const approach of nodes.get(id)?.raw.interactionNodeIds || []) targets.add(approach)
  }
  return JSON.stringify(Array.from(targets, id => {
    const node = nodes.get(id)
    if (!node) return null
    const { u, v, theta, kind, name, interactionNodeIds } = node.raw
    const snapshot = [id, node.kind, u, v, theta, kind, name, interactionNodeIds]
    if (node.approaches) snapshot.push(node.raw.compassRequirements, node.approaches)
    return snapshot
  }))
}

export function reviewDestinations(map, nodes, ids) {
  return { frame: mapFrame(map), geometry: geometry(nodes, ids) }
}

export function destinationsUnchanged(review, map, nodes, ids) {
  const frame = review?.frame
  if (!frame?.meta || !map || frame.version !== map.version || !sameMapFrame(frame, map)) return false
  const identity = compareMapInstance(frame, map)
  if (identity === 'different' || (frame.mapInstanceId && !map.mapInstanceId)) return false
  if (identity === 'unknown' && frame.createdAt) return false
  return ids.every(id => nodes.has(id)) && review.geometry === geometry(nodes, ids)
}
