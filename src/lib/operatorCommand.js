export const operationLabels = { pause: 'Pause', resume: 'Resume', position: 'Place on node' }
export const finalCommandStatuses = new Set(['SUCCEEDED', 'FAILED', 'REJECTED'])

export function assessmentMatches(robot, assessment) {
  return !!robot?.registrationId && assessment?.robotId === robot.id &&
    assessment.registrationId === robot.registrationId
}

export function assessmentIssue(robot, kind, assessment, target) {
  if (!assessmentMatches(robot, assessment)) return 'Robot registration is unverified.'
  const permission = assessment.actions[kind]
  if (!assessment.fresh || permission?.allowed !== true)
    return [assessment.stage, permission?.reasonCode || 'Waiting for a fresh State'].join(' · ')
  if (kind === 'position' && target &&
      (assessment.mapId !== target.command.mapId || assessment.mapVersion !== target.mapVersion ||
       assessment.mapInstanceId !== (target.mapInstanceId ?? null))) return 'The working map changed or is not applied. Review the map.'
  return ''
}

export function commandMatches(entry, result) {
  return !!result && entry.requestId === result.requestId && entry.id === result.robotId &&
    entry.registrationId === result.registrationId && entry.kind.toUpperCase() === result.operation &&
    (!entry.commandId || entry.commandId === result.commandId)
}

export function commandPayload(entry, assessment) {
  const preconditions = { expectedRegistrationId: entry.registrationId, expectedAssessmentId: assessment.assessmentId }
  if (entry.kind !== 'position') return preconditions
  return {
    ...preconditions, ...entry.command, expectedMapVersion: entry.mapVersion,
    expectedMapInstanceId: entry.mapInstanceId ?? undefined,
  }
}
