import { publicationIssues } from '../nodeTraffic'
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
      if (!ids.has(id) || id === s.id) continue
      if (used.has(id)) {
        issues.push({ kind:'node',id:s.id,message:s.id+' · Duplicate approach '+id })
      } else if (!direct && (!forward.get(id).length || !backward.get(id).length)) {
        const missing = [!backward.get(id).length && 'entry', !forward.get(id).length && 'exit'].filter(Boolean)
        issues.push({ kind:'node',id:s.id,message:s.id+' · '+id+' · Missing '+missing.join(' and ') })
      }
      used.add(id)
    }
  }
  return issues.concat(reviewChains(map,forward,backward))
}

// Advisory only. Group adjacent samples so a dense curve produces one notice.
function reviewChains(map, forward, backward) {
  const points = new Map(map.waypoints.map(w => [w.id,w]))
  const waiting = new Set(map.stations.filter(s => stationSpec(s)?.type === 'waiting')
    .flatMap(s => [s.id,...(s.interactionNodeIds || [])]))
  const links = new Map()
  const legacy = new Set(), transit = new Set()
  for (const [id,p] of points) {
    const neighbours = new Set([...forward.get(id), ...backward.get(id)])
    links.set(id,neighbours)
    if (p.compassNode?.usage === 'transit') transit.add(id)
    if (p.compassNode || neighbours.size !== 2) continue
    const [a,b] = [...neighbours].map(n => points.get(n))
    if (!a || !b) continue
    const angle = Math.atan2(b.v-p.v,b.u-p.u) - Math.atan2(p.v-a.v,p.u-a.u)
    const bend = Math.acos(Math.cos(angle))
    if (bend > 0.001 && bend < Math.PI/4) legacy.add(id)
  }
  const issues = []
  for (const candidates of [legacy,transit]) {
    for (const start of candidates) {
      const group = new Set([start]), boundary = new Set()
      let length = 0
      for (const id of group) {
        candidates.delete(id)
        for (const next of links.get(id)) {
          if (!group.has(next) && !candidates.has(next)) { boundary.add(next); continue }
          group.add(next)
          const a = points.get(id), b = points.get(next)
          length += Math.hypot(a.u-b.u,a.v-b.v)/2
        }
      }
      let reason
      if (candidates === legacy) {
        if (group.size >= 3) reason = 'Unmarked curve. Review point usage before changing the route.'
      } else if (!boundary.size) reason = 'Transit chain has no stop boundary. Check the exits.'
      else if (length * map.meta?.resolution >= 10 && ![...boundary].some(id => waiting.has(id)))
        reason = 'Long Transit section. Review waiting space at ' + [...boundary].join(', ') + '.'
      if (reason) issues.push({ kind:'node',id:start,message:start + ' · ' + reason })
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
  return [...errors.map(m => issue(m, true)), ...publicationIssues(map).filter(i => i.kind !== 'edge'), ...networkIssues(map), ...zoneIssues(map), ...warnings.map(m => issue(m, false))]
    .sort((a, b) => Number(!!b.error) - Number(!!a.error))
}

export function reachable(map, start, end) {
  return !!checkRoute(routeNetwork(map), [start, end])?.ok
}
