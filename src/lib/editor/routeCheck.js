import { destinationError, pointRules, trafficIssues } from '../nodeTraffic'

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
  // Bad links block publication, but an independent, usable approach may still exist.
  const invalid = trafficIssues(map).find(i => i.error && !i.link)
  const noThrough = new Set(map.waypoints.filter(w => pointRules(w).throughTraffic === 'forbidden').map(w => w.id))
  function approaches(id, origin = false) {
    const node = nodes.get(id)
    if (!node) return []
    if (!stations.has(id)) return origin || !destinationError(node) ? [id] : []
    if (links.get(id).length) return [id]
    return (node.interactionNodeIds || []).filter(key =>
      nodes.has(key) && !stations.has(key) && !destinationError(nodes.get(key)))
  }
  function destinationProblem(id) {
    if (!nodes.has(id)) return 'Point no longer exists · ' + id
    if (approaches(id).length) return ''
    if (stations.has(id)) {
      const reasons = (nodes.get(id).interactionNodeIds || []).map(key =>
        key + ' · ' + (nodes.has(key) ? destinationError(nodes.get(key)) : 'Missing point'))
      return ['Station has no valid approach · ' + id, ...reasons].join(' / ')
    }
    return id + ' · ' + destinationError(nodes.get(id))
  }
  return { nodes, links, roads, approaches, noThrough, invalid, destinationProblem }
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
    if (current.road && graph.noThrough.has(current.id)) continue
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
  const stopped = new Set([...reached].filter(id => graph.noThrough.has(id) && best.get(id).road))
  const accessible = graph.roads.filter(r => r.speed > 0 && reached.has(r.a.id) && !stopped.has(r.a.id))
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
  else if (stopped.size && connects(l => l.forward && l.road.speed > 0)) {
    const upstream = new Set(targets)
    for (const id of upstream) {
      for (const l of graph.links.get(id)) if (!l.forward && l.road.speed > 0) upstream.add(l.next)
    }
    const gates = [...stopped].filter(id => upstream.has(id))
    reason = 'Through traffic forbidden · ' + gates.join(', ')
    blocked = boundary.filter(r => stopped.has(r.a.id) && upstream.has(r.b.id))
  } else if (connects(l => !l.forward && l.road.speed > 0)) reason = 'Only the reverse direction is available'
  else if (connects(l => l.forward)) {
    reason = 'Road closed · speed limit is zero'
    blocked = boundary.filter(r => reached.has(r.a.id) && r.speed <= 0)
  } else if (connects(l => l.road.speed > 0)) reason = 'One-way roads prevent this trip'
  else if (connects(() => true)) reason = 'Check road directions and closed roads'
  return { reason, accessible, blocked: blocked.length ? blocked : boundary, reached }
}

export function checkRoute(graph, ids, mode = 'fastest') {
  if (ids.length < 2 || ids.some(id => !id)) return null
  if (graph.invalid) return { ok:false, reason:graph.invalid.message, leg:1 }
  let starts = []
  for (const [i, id] of ids.entries()) {
    let targets = graph.approaches(id, i === 0)
    if (!targets.length) return { ok:false, reason:graph.destinationProblem(id), leg:Math.max(1,i) }
    if (i && i < ids.length - 1) {
      targets = targets.filter(key => !graph.noThrough.has(key))
      if (!targets.length) return { ok:false, reason:'Through traffic forbidden · ' + id, leg:i }
    }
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
