// Static network only. No reservations, robot-specific constraints or mission commands.
export function routeNetwork(map) {
  const stations = new Set(map.stations.map(s => s.id))
  const nodes = new Map([...map.waypoints, ...map.stations].map(p => [p.id, p]))
  const links = new Map([...nodes.keys()].map(id => [id, []]))
  const roads = []
  for (const edge of map.edges) {
    const a = nodes.get(edge.from), b = nodes.get(edge.to)
    if (!a || !b || a === b) continue
    const length = Math.hypot(b.u - a.u, b.v - a.v) * (map.meta?.resolution ?? 1)
    const speed = edge.maxSpeed ?? 1
    const seconds = speed > 0 ? length / speed : Infinity
    const road = { edge, a, b, length, speed, seconds, weight: seconds + Math.max(0, edge.cost || 0) }
    roads.push(road)
    links.get(a.id).push({ road, next: b.id, forward: true })
    links.get(b.id).push({ road, next: a.id, forward: false })
  }
  function approaches(id) {
    const node = nodes.get(id)
    if (!node) return []
    if (!stations.has(id) || links.get(id).length) return [id]
    return (node.interactionNodeIds || []).filter(key => key !== id && nodes.has(key))
  }
  return { nodes, links, roads, approaches }
}

// Dijkstra with a min-heap. Retain all possible approaches at each via station:
// choosing the closest one too early can strand the next leg.
function search(graph, starts, targets, shortest) {
  const best = new Map(), heap = []
  function push(entry) {
    if (best.has(entry.id) && best.get(entry.id).score <= entry.score) return
    best.set(entry.id, entry)
    let i = heap.length
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (heap[parent].score <= entry.score) break
      heap[i] = heap[parent]
      i = parent
    }
    heap[i] = entry
  }
  function pop() {
    const first = heap[0], last = heap.pop()
    if (!heap.length) return first
    let i = 0
    while (2*i + 1 < heap.length) {
      let child = 2*i + 1
      if (heap[child + 1]?.score < heap[child].score) child++
      if (heap[child].score >= last.score) break
      heap[i] = heap[child]
      i = child
    }
    heap[i] = last
    return first
  }
  starts.forEach(push)
  const found = [], pending = new Set(targets)
  while (heap.length && pending.size) {
    const current = pop()
    if (best.get(current.id) !== current) continue
    if (pending.delete(current.id)) found.push(current)
    for (const { road, forward, next } of graph.links.get(current.id)) {
      if (!forward || !(road.speed > 0)) continue
      push({ id: next, score: current.score + (shortest ? road.length : road.weight), prev: current, road })
    }
  }
  return { found, best }
}

function diagnosis(graph, starts, targets, best) {
  const reached = new Set(best.keys())
  const boundary = graph.roads.filter(r => reached.has(r.a.id) !== reached.has(r.b.id))
  const accessible = graph.roads.filter(r => r.speed > 0 && reached.has(r.a.id))
  function connects(allow) {
    const seen = new Set(starts.map(s => s.id))
    for (const id of seen) {
      for (const link of graph.links.get(id)) if (allow(link)) seen.add(link.next)
    }
    return targets.some(id => seen.has(id))
  }
  let reason = 'Disconnected network'
  let blocked = []
  if (targets.every(id => !graph.links.get(id).length)) reason = 'Destination is isolated'
  else if (starts.every(s => !graph.links.get(s.id).length)) reason = 'Start is isolated'
  else if (connects(l => !l.forward && l.road.speed > 0)) reason = 'Only the reverse direction is available'
  else if (connects(l => l.forward)) {
    reason = 'Road closed · speed limit is zero'
    blocked = boundary.filter(r => reached.has(r.a.id) && r.speed <= 0)
  } else if (connects(l => l.road.speed > 0)) reason = 'One-way roads prevent this trip'
  else if (connects(() => true)) reason = 'Check road directions and closed roads'
  return { reason, accessible, blocked: blocked.length ? blocked : boundary, reached }
}

export function checkRoute(graph, ids, mode = 'fastest') {
  if (ids.length < 2 || ids.some(id => !id)) return null
  let starts = []
  for (const [i, id] of ids.entries()) {
    const targets = graph.approaches(id)
    if (!targets.length) return { ok: false, reason: graph.nodes.has(id)
      ? 'Station has no valid approach · ' + id : 'Point no longer exists · ' + id, leg: Math.max(1, i) }
    if (!i) starts = targets.map(id => ({ id, score: 0 }))
    else {
      const { found, best } = search(graph, starts, targets, mode === 'shortest')
      if (!found.length) return { ok: false, leg: i, ...diagnosis(graph, starts, targets, best) }
      starts = found
    }
    starts = starts.map(entry => ({ id: entry.id, score: entry.score, prev: entry, stop: i }))
  }
  const roads = [], stops = []
  let length = 0, seconds = 0, weight = 0, minSpeed = null
  for (let entry = starts[0]; entry; entry = entry.prev) {
    if (entry.stop != null) stops[entry.stop] = entry.id
    const road = entry.road
    if (!road) continue
    roads.push(road)
    length += road.length
    seconds += road.seconds
    weight += road.weight
    minSpeed = Math.min(minSpeed ?? Infinity, road.speed)
  }
  return { ok: true, roads: roads.reverse(), length, seconds, weight, minSpeed, stops }
}
