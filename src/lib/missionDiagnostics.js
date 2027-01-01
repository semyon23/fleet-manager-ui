import { handlesLoad, loadParam } from './missionLoads'

const code = value => typeof value === 'string' ? value.trim() : ''
const entries = value => Array.isArray(value) ? value : []

// Indices in Control's reports count load operations, skipping unrelated actions.
function location(steps, item) {
  const { stepIndex, operationIndex } = item
  if (!Number.isInteger(stepIndex) || !steps[stepIndex]) return ''
  const step = steps[stepIndex]
  const label = 'Step ' + (stepIndex + 1) + ' · ' + step.nodeId
  if (operationIndex == null) return label
  const action = step.actions?.filter(handlesLoad)[operationIndex]
  if (!Number.isInteger(operationIndex) || !action) return ''
  const id = code(loadParam(action, 'loadId')?.value)
  return [label, action.actionType, id].filter(Boolean).join(' · ')
}

export function assignmentMessages(mission) {
  const data = mission.assignmentDiagnostics
  if (!data || (data.missionId != null && data.missionId !== mission.id) ||
      (data.missionRevision != null && data.missionRevision !== mission.missionRevision)) return []
  const messages = []
  for (const item of entries(data.exclusions)) {
    if (!code(item?.robotId) || !code(item.reason)) continue
    const where = location(mission.steps, item)
    if ((item.stepIndex != null || item.operationIndex != null) && !where) continue
    const status = item.classification === 'TEMPORARY' ? 'Temporarily unavailable'
      : item.classification === 'INCOMPATIBLE' ? 'Incompatible' : 'Excluded'
    const position = code(item.position)
    messages.push([code(item.robotId), status, where, position && 'Position ' + position,
      code(item.reason), code(item.detail)].filter(Boolean).join(' · '))
  }
  for (const item of entries(data.missingMasses)) {
    if (!Number.isInteger(item?.operationIndex)) continue
    const where = location(mission.steps, item)
    if (where) messages.push(where + ' · Mass not checked')
  }
  return messages
}
