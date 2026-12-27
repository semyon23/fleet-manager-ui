import { zoneIssues } from './zoneChecks'
import { footprint, stationOverlaps, stationSpec } from '../stations'
import { checkRoute, routeNetwork } from './routeCheck'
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
  for (const [a,b] of stationOverlaps(map.stations,map.meta?.resolution)) {
    issues.push({ kind:'node',id:a.id,message:a.id+' · Overlaps '+b.id })
  }
  for (const s of map.stations) {
    if (stationSpec(s) && !footprint(s,map.meta?.resolution))
      issues.push({ kind:'node',id:s.id,message:s.id+' · Invalid station dimensions or orientation' })
    const direct = forward.get(s.id).length || backward.get(s.id).length
    const used = new Set()
    for (const id of s.interactionNodeIds || []) {
      if (!ids.has(id) || id === s.id) {
        issues.push({ error: true, kind: 'node', id: s.id, message: s.id + ' · Invalid approach point ' + id })
      } else if (used.has(id)) {
        issues.push({ kind:'node',id:s.id,message:s.id+' · Duplicate approach '+id })
      } else if (!direct && (!forward.get(id).length || !backward.get(id).length)) {
        const missing = [!backward.get(id).length && 'entry', !forward.get(id).length && 'exit'].filter(Boolean)
        issues.push({ kind:'node',id:s.id,message:s.id+' · '+id+' · Missing '+missing.join(' and ') })
      }
      used.add(id)
    }
  }
  return issues
}

export function inspectMap(map) {
  const { errors, warnings } = validateMap(map)
  const issue = (message, error) => {
    const match = /^(?:Duplicate )?(edge|node|station|waypoint|zones?)(?: ID:)? ([^: ]+)/i.exec(message)
    const type = match?.[1].toLowerCase()
    return { message, error, id: match?.[2] || /^Duplicate ID: (\S+)/.exec(message)?.[1], kind: type === 'edge' ? 'edge' : type?.startsWith('zone') ? 'zone' : 'node' }
  }
  return [...errors.map(m => issue(m, true)), ...networkIssues(map), ...zoneIssues(map), ...warnings.map(m => issue(m, false))]
    .sort((a, b) => Number(!!b.error) - Number(!!a.error))
}

export function reachable(map, start, end) {
  return !!checkRoute(routeNetwork(map), [start, end])?.ok
}
