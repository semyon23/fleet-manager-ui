// Keep planning constraints separate from loadId, loadType and other robot parameters.
export const handlesLoad = action => ['pick', 'drop'].includes(action.actionType?.trim())
export const loadParam = (action, key) => action.actionParameters?.find(p => p.key.trim() === key)
const text = value => String(value ?? '').trim()
const loadCode = (action, key) => text(loadParam(action, key)?.value)

export function setLoadParam(action, key, value) {
  const param = loadParam(action, key)
  if (!value && param) action.actionParameters.splice(action.actionParameters.indexOf(param), 1)
  else if (param) param.value = value
  else if (value) action.actionParameters.push({ key, value })
}

export function equipmentCodes(input) {
  return text(input).split(',').map(text).filter(Boolean)
}

export function equipmentLabel(mission) {
  const codes = mission.requiredEquipment
  return Array.isArray(codes) && codes.every(code => typeof code === 'string') ? codes.join(', ') : ''
}

function measurement(value) {
  if (typeof value === 'number') return value
  const input = text(value).replace(',', '.')
  if (!input) return undefined
  return /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(input) ? Number(input) : NaN
}

export function loadRequirements(action) {
  const raw = action.loadRequirements
  if (!raw) return
  const result = {}
  if (text(raw.position)) result.position = text(raw.position)
  if (text(raw.massKg)) result.massKg = measurement(raw.massKg)
  const dimensions = {}
  for (const key of ['lengthM', 'widthM', 'heightM']) {
    const value = measurement(raw.dimensions?.[key])
    if (value !== undefined) dimensions[key] = value
  }
  if (Object.keys(dimensions).length) result.dimensions = dimensions
  if (Object.keys(result).length) return result
}

export function needsLoadSupport(body) {
  return !!body.requiredEquipment?.length || body.steps.some(step => step.actions?.some(a => a.loadRequirements))
}

// Never silently remove a future requirement when copying an existing MES mission.
function knownFields(data, names) {
  return data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).every(key => names.includes(key))
}

export function canCopyLoads(mission) {
  const equipment = mission.requiredEquipment
  if (equipment != null && (!Array.isArray(equipment) || equipment.some(code =>
    typeof code !== 'string' || !code || code.trim() !== code || /[,\r\n]/.test(code)))) return false
  return mission.steps.every(step => step.actions.every(action => {
    const raw = action.loadRequirements
    if (raw == null) return true
    if (!handlesLoad(action) || !knownFields(raw, ['position', 'massKg', 'dimensions'])) return false
    if (raw.position != null && typeof raw.position !== 'string') return false
    if (raw.massKg != null && !Number.isFinite(raw.massKg)) return false
    return raw.dimensions == null || (knownFields(raw.dimensions, ['lengthM', 'widthM', 'heightM']) &&
      Object.values(raw.dimensions).every(Number.isFinite))
  }))
}

function requirementIssue(action) {
  const rules = loadRequirements(action)
  if (!handlesLoad(action)) return rules ? 'Clear load details before changing the action type.' : ''
  for (const key of ['loadId', 'loadType']) {
    const params = action.actionParameters?.filter(p => p.key.trim() === key) || []
    if (params.length > 1) return 'Remove the duplicate ' + key + ' parameter.'
    if (params.length && (typeof params[0].value !== 'string' || params[0].value !== text(params[0].value)))
      return key + ' must be a string without leading or trailing spaces.'
  }
  if (!rules) return ''
  const { massKg, dimensions, position } = rules
  if (massKg !== undefined && (!Number.isFinite(massKg) || massKg < 0))
    return 'Enter a non-negative mass in kg or leave it empty.'
  if (dimensions && (!dimensions.lengthM || !dimensions.widthM ||
      Object.values(dimensions).some(n => !Number.isFinite(n) || n <= 0)))
    return 'Enter positive length and width together. Height is optional and must be positive.'
  if (position && /[,\r\n]/.test(position)) return 'Enter one load position.'
  return ''
}

function exchangeIssue(drop, pick) {
  if (!drop.id || !pick.id || drop.id === pick.id)
    return 'Use two different load IDs to exchange loads in one visit.'
  if ([drop.action, pick.action].some(a => a.blockingType && a.blockingType !== 'HARD'))
    return 'Use HARD for both actions to finish Drop before Pick.'
}

function linkedIssue(source, action) {
  if (!source) return
  const before = loadRequirements(source.action)
  const after = loadRequirements(action)
  const differs = (a, b) => a != null && b != null && a !== b
  const type = loadCode(action, 'loadType')
  if (type && loadCode(source.action, 'loadType') && type !== loadCode(source.action, 'loadType'))
    return 'Load type differs from the Pick in step ' + (source.step + 1) + '.'
  if (differs(before?.position, after?.position)) return 'Load position differs from the earlier Pick.'
  if (Object.entries(after?.dimensions || {}).some(([key, n]) => differs(n, before?.dimensions?.[key])))
    return 'Load dimensions differ from the earlier Pick.'
}

// An initial Drop can refer to an onboard load. Anonymous operations make the
// corresponding history uncertain, so never guess which named load they moved.
export function loadFlow(steps, editing = -1) {
  const picked = new Map()
  const dropped = new Set()
  function recordPick(row, previous) {
    if (previous?.kind === 'drop') {
      previous.exchange = true
      row.exchange = true
      row.issue = exchangeIssue(previous, row)
    }
    if (!row.id) return dropped.clear()
    if (picked.has(row.id)) row.issue ||= 'Load ' + row.id + ' is already picked up. Add a Drop first.'
    picked.set(row.id, row)
    dropped.delete(row.id)
  }
  function recordDrop(row) {
    if (row.step === editing) row.choices = [...picked.keys()]
    if (!row.id) return picked.clear()
    if (dropped.has(row.id)) row.issue = 'Load ' + row.id + ' was already dropped. Add a Pick first.'
    row.source = picked.get(row.id)
    picked.delete(row.id)
    dropped.add(row.id)
  }
  return steps.map((step, i) => {
    let previous
    return (step.actions || []).map(action => {
      if (!handlesLoad(action)) return { action }
      const row = { action, step: i, kind: action.actionType.trim(), id: loadCode(action, 'loadId') }
      if (row.kind === 'pick') recordPick(row, previous)
      else recordDrop(row)
      previous = row
      return row
    })
  })
}

export function loadErrors(form) {
  const errors = {}
  const codes = equipmentCodes(form.equipmentText)
  if (new Set(codes).size !== codes.length) errors.requiredEquipment = 'Remove duplicate equipment codes.'
  loadFlow(form.steps).forEach((rows, i) => {
    const step = 'steps[' + i + ']'
    if (rows.some(row => row.kind === 'drop') && rows.some(row => row.kind === 'pick')) {
      if (rows.length !== 2 || rows[0].kind !== 'drop') errors[step + '.actions'] = 'Use exactly Drop followed by Pick for an exchange.'
      if (form.steps[i].afterDropMissionId?.trim()) errors[step + '.afterDropMissionId'] = 'Clear the source mission for an exchange in one visit.'
    }
    rows.forEach((row, j) => {
      const issue = requirementIssue(row.action) || row.issue || linkedIssue(row.source, row.action)
      if (issue) errors[step + '.actions[' + j + '].loadRequirements'] = issue
    })
  })
  return errors
}

export function loadDescription(row) {
  if (!row?.kind) return ''
  const { action, source } = row
  const own = action.loadRequirements
  const prior = source?.action.loadRequirements
  const type = loadCode(action, 'loadType') || (source && loadCode(source.action, 'loadType'))
  const mass = own?.massKg ?? prior?.massKg
  const size = own?.dimensions ?? prior?.dimensions
  const position = own?.position || prior?.position
  const parts = [row.id, type]
  if (source) parts.push('From step ' + (source.step + 1))
  parts.push(Number.isFinite(mass) && mass >= 0 ? mass + ' kg' : 'Mass not checked')
  if (Number.isFinite(size?.lengthM) && Number.isFinite(size.widthM)) {
    parts.push([size.lengthM, size.widthM, size.heightM].filter(Number.isFinite).join(' × ') + ' m')
  }
  if (typeof position === 'string' && position) parts.push('Position ' + position)
  return parts.filter(Boolean).join(' · ')
}

export function loadLabel(row) {
  if (!row?.kind) return ''
  return (row.kind === 'pick' ? 'Pick' : 'Drop') + ' · ' + loadDescription(row)
}
