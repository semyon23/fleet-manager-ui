// Only explicit FMS references count. A goal, a crossing on the drawing or
// multiple visits by one robot do not establish a shared route.
function participants(entries, active, layers) {
  const all = new Set()
  const released = new Set()
  for (const [route, roles] of entries || []) {
    if (!active.has(route)) continue
    const issued = layers.routes && roles.has('Released')
    const pending = layers.routes && roles.has('Pending confirmation')
    if (!issued && !pending && !(layers.planned && roles.has('Planned'))) continue
    all.add(route.robotId)
    if (issued) released.add(route.robotId)
  }
  return { all, released }
}

function opposing(a, b) {
  return a.size > 0 && b.size > 0 && new Set([...a, ...b]).size > 1
}

export function sharedRouteSections(index, references, active, layers, selectedId) {
  const nodes = [], roads = []
  const visible = ids => layers.routeMode !== 'selected' || ids.has(selectedId)
  for (const [id, entries] of references.nodes) {
    const node = index.nodes.get(id)
    if (!node) continue
    const { all, released } = participants(entries, active, layers)
    if (all.size >= 2 && visible(all)) nodes.push({ node, planned: released.size < 2 || !visible(released) })
  }

  const visited = new Set()
  for (const id of references.edges.keys()) {
    const road = index.roads.get(id)?.road
    if (!road || visited.has(road)) continue
    visited.add(road)
    const lanes = road.edges.map(edge => participants(references.edges.get(edge.id), active, layers))
    // Parallel edges do not identify which two lanes form an opposing pair.
    const [a, b] = lanes
    if (road.twoWay && lanes.length === 2 && opposing(a.all, b.all) && (visible(a.all) || visible(b.all))) {
      const released = opposing(a.released, b.released) && (visible(a.released) || visible(b.released))
      roads.push({ road, opposite: true, planned: !released })
      continue
    }
    const shared = lanes.filter(lane => lane.all.size >= 2 && visible(lane.all))
    const released = shared.some(lane => lane.released.size >= 2 && visible(lane.released))
    if (shared.length) roads.push({ road, opposite: false, planned: !released })
  }
  return { nodes, roads }
}
