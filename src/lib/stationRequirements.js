// Optional station extension. The approach key belongs to this station, never to the road point.
export const requirementFields = {
  transferMethod: { label: 'Transfer method', type: 'code' },
  transferSide: { label: 'Transfer side', type: 'code' },
  transferHeightM: { label: 'Transfer height (m)', type: 'number' },
  transferDepthM: { label: 'Transfer depth (m)', type: 'number' },
  allowedActions: { label: 'Allowed actions', type: 'allow' },
  allowedLoadTypes: { label: 'Load types', type: 'allow' },
  maxLoadMassKg: { label: 'Max load mass (kg)', type: 'number' },
  requiredEquipment: { label: 'Required equipment', type: 'require' },
  allowedRobotClasses: { label: 'Robot classes', type: 'allow' },
  allowedRobotIds: { label: 'Robot IDs', type: 'allow' },
}

export const hasRequirements = map => map.stations.some(s => Object.hasOwn(s, 'compassRequirements'))
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const code = value => typeof value === 'string' && value.trim() === value && !!value && !/[,\r\n]/.test(value)

export function unsupportedRequirements(station) {
  if (!Object.hasOwn(station, 'compassRequirements')) return ''
  const data = station.compassRequirements
  if (!record(data) || data.version !== 1) return 'Unsupported station requirements version'
  if (Object.hasOwn(data, 'station') && !record(data.station)) return 'Invalid station requirements'
  if (Object.hasOwn(data, 'approaches') && (!record(data.approaches) ||
      !Object.values(data.approaches).every(record))) return 'Invalid approach requirements'
  return ''
}

export function approachRules(station, id) {
  const approaches = station.compassRequirements?.approaches
  return approaches && Object.hasOwn(approaches, id) ? approaches[id] : undefined
}

function fieldError(key, value, base) {
  const { type, label } = requirementFields[key]
  if (type === 'code') return code(value) ? '' : label + ' needs one code'
  if (type === 'number') {
    if (!Number.isFinite(value) || value < 0) return label + ' must be a non-negative number'
    if (key === 'maxLoadMassKg' && Number.isFinite(base) && value > base)
      return 'Mass exceeds the station limit of ' + base + ' kg'
    return ''
  }
  // Only an explicit empty access list has a meaning in Control. It denies every robot.
  if (!Array.isArray(value) || (!value.length && key !== 'allowedRobotIds') || !value.every(code))
    return label + ' needs a list of codes'
  if (new Set(value).size !== value.length) return label + ' contains duplicate codes'
  if (type === 'allow' && Array.isArray(base)) {
    const extra = value.filter(item => !base.includes(item))
    if (extra.length) return label + ' cannot extend the station list · ' + extra.join(', ')
  }
  return ''
}

function ruleErrors(rules, base = {}) {
  const errors = []
  for (const key of Object.keys(requirementFields)) {
    if (!Object.hasOwn(rules, key)) continue
    const error = fieldError(key, rules[key], base[key])
    if (error) errors.push(error)
  }
  return errors
}

export function requirementErrors(station) {
  const unsupported = unsupportedRequirements(station)
  if (unsupported) return [unsupported]
  const data = station.compassRequirements
  if (!data) return []
  const errors = ruleErrors(data.station ?? {})
  const linked = new Set(station.interactionNodeIds)
  for (const [id, rules] of Object.entries(data.approaches ?? {})) {
    if (!linked.has(id)) errors.push('Requirements refer to an unlinked approach · ' + id)
    for (const error of ruleErrors(rules, data.station)) errors.push(id + ' · ' + error)
  }
  return errors
}

export function requirementIssues(map) {
  return (map.stations ?? []).flatMap(station => requirementErrors(station).map(message => ({
    kind: 'node', id: station.id, error: true, message: station.id + ' · ' + message,
  })))
}

// Only show effective values for valid rules. Control checks the actual robot and mission.
export function effectiveRequirements(station, id) {
  if (requirementErrors(station).length) return null
  const base = station.compassRequirements?.station ?? {}
  const local = id == null ? {} : approachRules(station, id) ?? {}
  const result = { ...base, ...local }
  if (local.requiredEquipment) {
    result.requiredEquipment = [...new Set([...(base.requiredEquipment ?? []), ...local.requiredEquipment])]
  }
  return result
}

function setOptional(object, key, value) {
  if (value !== undefined && (!record(value) || Object.keys(value).length)) return { ...object, [key]: value }
  const next = { ...object }
  delete next[key]
  return next
}

export function withApproachRules(station, approaches) {
  const data = setOptional(station.compassRequirements ?? { version: 1 }, 'approaches', approaches)
  return withRequirements(station, data)
}

function withRequirements(station, data) {
  const empty = Object.keys(data).every(key => key === 'version')
  return setOptional(station, 'compassRequirements', empty ? undefined : data)
}

export function changeRequirement(station, id, key, value) {
  const unsupported = unsupportedRequirements(station)
  if (unsupported) throw Error(unsupported)
  if (!Object.hasOwn(requirementFields, key)) throw Error('Unknown requirement')
  const data = station.compassRequirements ?? { version: 1 }
  const local = id != null
  if (local && !station.interactionNodeIds.includes(id)) throw Error('Approach is no longer linked')
  const rules = local ? approachRules(station, id) : data.station
  if (value !== undefined) {
    const error = fieldError(key, value, local ? data.station?.[key] : undefined)
    if (error) throw Error(error)
  }
  if (rules?.[key] === value) return station
  const next = setOptional(rules, key, value)
  if (local) return withApproachRules(station, setOptional(data.approaches, id, next))
  // A tighter station limit must not silently override an explicit approach setting.
  if (value !== undefined) {
    for (const [node, overrides] of Object.entries(data.approaches ?? {})) {
      if (!Object.hasOwn(overrides, key)) continue
      const error = fieldError(key, overrides[key], value)
      if (error) throw Error(node + ' · ' + error + '. Edit the approach first.')
    }
  }
  return withRequirements(station, setOptional(data, 'station', next))
}
