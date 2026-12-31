import { requirementIssues } from './stationRequirements'

// compassNode v1. Reading legacy points must never mutate the map.
export const ruleLabels = {
  usage: 'Point usage', plannedStop: 'Planned stop', missionDestination: 'Mission destination',
  rotationInPlace: 'Rotation in place', throughTraffic: 'Through traffic',
}
const defaults = {
  usage: 'automatic', plannedStop: 'automatic', missionDestination: 'automatic',
  rotationInPlace: 'automatic', throughTraffic: 'allowed',
}
const transit = {
  plannedStop: 'forbidden', missionDestination: 'forbidden', rotationInPlace: 'forbidden', throughTraffic: 'allowed',
}
export function isPureTransit(rule) {
  return rule?.version === 1 && rule.usage === 'transit' && Object.keys(rule).every(key =>
    key === 'version' || key === 'usage' || (Object.hasOwn(transit,key) && rule[key] === transit[key]))
}

export function ruleChoices(field) {
  if (field === 'usage') return ['automatic', 'transit', 'waypoint']
  return field === 'throughTraffic' ? ['allowed','forbidden'] : ['automatic','allowed','forbidden']
}

export function unsupportedRule(point) {
  if (!Object.hasOwn(point, 'compassNode')) return ''
  const rule = point.compassNode
  if (rule?.version !== 1) return 'Unsupported compassNode version ' + (rule?.version ?? '(missing)')
  for (const field of Object.keys(defaults)) {
    if ((field === 'usage' || Object.hasOwn(rule, field)) && !ruleChoices(field).includes(rule[field]))
      return 'Invalid ' + ruleLabels[field] + ' · ' + String(rule[field])
  }
  return ''
}

export function pointRules(point) {
  const rule = point.compassNode
  if (rule?.usage === 'transit') return { usage: 'transit', ...transit }
  const result = { ...defaults, ...rule }
  if (result.plannedStop === 'forbidden') {
    result.missionDestination = result.rotationInPlace = 'forbidden'
  }
  return result
}

export function destinationError(point) {
  const invalid = unsupportedRule(point)
  if (invalid) return invalid
  const rules = pointRules(point)
  if (rules.usage === 'transit') return 'Transit point'
  if (rules.plannedStop === 'forbidden') return 'Planned stop forbidden'
  if (rules.missionDestination === 'forbidden') return 'Mission destination forbidden'
  return ''
}

export function trafficIssues(map) {
  const points = new Map(map.waypoints.map(w => [w.id, w]))
  const issues = []
  function add(id, reason, fix, error = true, link = false) {
    issues.push({ kind:'node', id, error, link, message:id + ' · ' + reason + '. ' + fix })
  }
  const links = new Map()
  for (const w of map.waypoints) {
    if (Object.hasOwn(w, 'compassNode')) links.set(w.id, { neighbours:new Set(), incoming:new Set(), outgoing:new Set() })
  }
  const direct = new Set()
  const stations = new Set(map.stations.map(s => s.id))
  for (const e of map.edges) {
    if ((!points.has(e.from) && !stations.has(e.from)) || (!points.has(e.to) && !stations.has(e.to))) {
      issues.push({ kind:'edge', id:e.id, error:true, link:true, message:e.id + ' · Unknown road endpoint. Repair the link.' })
      continue
    }
    if (e.from === e.to) continue
    const a = links.get(e.from), b = links.get(e.to)
    a?.neighbours.add(e.to)
    b?.neighbours.add(e.from)
    direct.add(e.from)
    direct.add(e.to)
    if ((e.maxSpeed ?? 1) <= 0) continue
    a?.outgoing.add(e.to)
    b?.incoming.add(e.from)
  }
  for (const [id, { neighbours, incoming, outgoing }] of links) {
    const w = points.get(id), rule = w.compassNode
    const invalid = unsupportedRule(w)
    if (invalid) {
      add(id, invalid, 'Keep the original and open a supported version.')
      continue
    }
    if (rule.usage === 'transit') {
      for (const [field, value] of Object.entries(transit)) {
        if (Object.hasOwn(rule, field) && rule[field] !== value)
          add(id, ruleLabels[field] + ' conflicts with Transit', 'Set ' + value + ' or change usage.')
      }
      if (w.actions?.length) add(id,'Action on Transit','Use a separate work point.')
      if (neighbours.size > 2) add(id,'Branch on Transit','Move the branch or convert to Waypoint.')
      if (!incoming.size || !outgoing.size || [...incoming].some(from => outgoing.size === 1 && outgoing.has(from)))
        add(id,'No forward passage through Transit','Check both road directions and closed roads.')
    } else {
      if (rule.plannedStop === 'forbidden') {
        for (const field of ['missionDestination','rotationInPlace']) {
          if (rule[field] === 'allowed') add(id,ruleLabels[field] + ' requires a stop','Set Automatic or allow stopping.')
        }
        if (rule.throughTraffic === 'forbidden') add(id,'Both stopping and passage forbidden','Use a road restriction instead.')
      }
      if (neighbours.size > 2 && rule.plannedStop === 'allowed')
        add(id,'Stop allowed at a junction','Review the exit before use.',false)
    }
  }
  for (const s of map.stations) {
    const approaches = s.interactionNodeIds || []
    for (const id of approaches) {
      const w = points.get(id)
      if (!w) add(s.id,'Invalid approach point ' + id,'Select an existing road point.',true,true)
      if (w && pointRules(w).plannedStop === 'forbidden')
        add(id,'Cannot stop at approach to ' + s.id,'Move the approach or allow a stop.',true,true)
    }
    if (!direct.has(s.id) && approaches.length && approaches.every(id => !points.has(id) || destinationError(points.get(id))))
      add(s.id,'No permitted destination for this station','Link an eligible approach.',false)
  }
  return issues
}

// Apply a group edit as one patch. Preserve unknown v1 extensions verbatim.
export function changeRules(map, ids, field, value) {
  const selected = new Set(ids)
  const reset = []
  const waypoints = map.waypoints.map(w => {
    if (!selected.has(w.id) || w.compassNode?.[field] === value) return w
    const invalid = unsupportedRule(w)
    if (invalid) throw Error(w.id + ' · ' + invalid)
    const rule = {version:1, usage:'automatic', ...w.compassNode}
    if (field === 'usage' && (value === 'transit' || rule.usage === 'transit')) {
      for (const key of Object.keys(transit)) {
        if (Object.hasOwn(rule,key)) reset.push(w.id + ' · ' + ruleLabels[key] + ' = ' + rule[key])
        delete rule[key]
      }
    }
    rule[field] = value
    return { ...w, compassNode:rule }
  })
  const errors = trafficIssues({ ...map,waypoints }).filter(i => i.error && i.kind === 'node' && selected.has(i.id))
  if (errors.length) throw Error(errors.map(i => i.message).join(' · '))
  return { waypoints, reset }
}

export function publicationIssues(map) {
  return trafficIssues({waypoints:[],stations:[],edges:[],...map}).concat(requirementIssues(map))
}

export function assertPublishable(map) {
  const issue = publicationIssues(map).find(i => i.error)
  if (issue) throw Error(issue.message)
}

// Compare connections, not coordinates. A crossing without a graph link is harmless.
export function connectionChanges(before, after) {
  if (!after.waypoints.some(w => Object.hasOwn(w, 'compassNode'))) return []
  function connections(map) {
    const nodes = new Map(map.waypoints.map(w => [w.id, { w, links:new Set(), stations:new Set() }]))
    for (const e of map.edges) {
      nodes.get(e.from)?.links.add(e.to)
      nodes.get(e.to)?.links.add(e.from)
    }
    for (const s of map.stations)
      for (const id of s.interactionNodeIds || []) nodes.get(id)?.stations.add(s.id)
    return nodes
  }
  const old = connections(before)
  const convert = []
  for (const [id, {w, links, stations}] of connections(after)) {
    const previous = old.get(id)
    const station = [...stations].some(s => !previous?.stations.has(s))
    const branch = links.size > 2 && [...links].some(n => !previous?.links.has(n))
    const action = w.actions?.length && !previous?.w.actions?.length
    if (!station && !branch && !action) continue
    const invalid = unsupportedRule(w)
    if (invalid) throw Error(id + ' · ' + invalid)
    const rules = pointRules(w)
    if (rules.usage === 'transit') convert.push(id)
    else if (station && rules.plannedStop === 'forbidden') throw Error(id + ' · Choose an approach where a stop is permitted.')
  }
  return convert
}
