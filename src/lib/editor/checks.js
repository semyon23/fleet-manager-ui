import { validateMap } from '../validateMap'

// Check topology only. Actual traffic permissions remain the responsibility of Control.
export function networkIssues(map) {
  const issues = []
  const nodes = [...map.waypoints, ...map.stations]
  const ids = new Set(nodes.map(n => n.id))
  const forward = new Map(), backward = new Map()
  for (const id of ids) {
    forward.set(id, [])
    backward.set(id, [])
  }
  for (const e of map.edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.maxSpeed === 0 || e.from === e.to) continue
    forward.get(e.from).push(e.to)
    backward.get(e.to).push(e.from)
  }
  const seen = new Set()
  let groups = 0
  for (const start of ids) {
    if (seen.has(start) || !(forward.get(start).length + backward.get(start).length)) continue
    const queue = [start]
    seen.add(start)
    for (const id of queue) {
      for (const next of [...forward.get(id), ...backward.get(id)]) {
        if (!seen.has(next)) { seen.add(next); queue.push(next) }
      }
      if (!forward.get(id).length || !backward.get(id).length) {
        issues.push({ kind: 'node', id, message: id + (forward.get(id).length ? ' · No incoming road' : ' · No outgoing road') })
      }
    }
    if (++groups > 1) issues.push({ kind: 'node', id: start, message: 'Disconnected network · ' + queue.length + ' points near ' + start })
  }
  for (const s of map.stations) {
    for (const id of s.interactionNodeIds || []) {
      if (!ids.has(id) || id === s.id) {
        issues.push({ error: true, kind: 'node', id: s.id, message: s.id + ' · Invalid approach point ' + id })
      } else if (!forward.get(id).length || !backward.get(id).length) {
        issues.push({ kind: 'node', id: s.id, message: s.id + ' · Check access to ' + id })
      }
    }
  }
  return issues
}

export function inspectMap(map) {
  const { errors, warnings } = validateMap(map)
  const issue = (message, error) => {
    const match = /^(?:Duplicate )?(edge|node|station|waypoint|zones?)(?: ID:)? ([^: ]+)/i.exec(message)
    const type = match?.[1].toLowerCase()
    return { message, error, id: match?.[2], kind: type === 'edge' ? 'edge' : type?.startsWith('zone') ? 'zone' : 'node' }
  }
  return [...errors.map(m => issue(m, true)), ...networkIssues(map), ...warnings.map(m => issue(m, false))]
    .sort((a, b) => Number(!!b.error) - Number(!!a.error))
}

export function reachable(map, start, end) {
  const links = new Map()
  for (const edge of map.edges) {
    if (edge.maxSpeed === 0) continue
    if (!links.has(edge.from)) links.set(edge.from, [])
    links.get(edge.from).push(edge.to)
  }
  const seen = new Set([start])
  for (const id of seen) {
    if (id === end) return true
    for (const next of links.get(id) || []) seen.add(next)
  }
  return false
}
