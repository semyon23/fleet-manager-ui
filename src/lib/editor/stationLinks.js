import { approachRules, unsupportedRequirements, withApproachRules } from '../stationRequirements'

export function checkNewApproach(station, id) {
  if (approachRules(station, id) && !station.interactionNodeIds.includes(id)) {
    throw Error(station.id + ' · Review unlinked requirements for ' + id + ' before reusing this ID.')
  }
}

// Keep links and their station-specific overrides in one undoable edit. null removes a link.
export function remapApproaches(station, replace) {
  const ids = station.interactionNodeIds
  const changes = new Map()
  for (const id of ids) {
    const next = replace(id)
    if (next === id) continue
    if (next !== null) checkNewApproach(station, next)
    changes.set(id, next)
  }
  if (!changes.size) return station
  const unsupported = unsupportedRequirements(station)
  if (unsupported) throw Error(station.id + ' · ' + unsupported)
  const interactionNodeIds = ids.map(id => changes.has(id) ? changes.get(id) : id).filter(id => id !== null)
  const next = { ...station, interactionNodeIds }
  const rules = station.compassRequirements?.approaches
  if (!rules) return next
  const entries = []
  for (const [id, value] of Object.entries(rules)) {
    const key = changes.has(id) ? changes.get(id) : id
    if (key !== null) entries.push([key, value])
  }
  const updated = Object.fromEntries(entries)
  if (Object.keys(updated).length !== entries.length) throw Error(station.id + ' · Conflicting approach requirements')
  return withApproachRules(next, updated)
}

export function removeUnlinkedRules(station, id) {
  if (station.interactionNodeIds.includes(id) || unsupportedRequirements(station) || !approachRules(station, id)) return station
  const rules = { ...station.compassRequirements.approaches }
  delete rules[id]
  return withApproachRules(station, rules)
}
