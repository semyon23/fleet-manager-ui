// Control compares the complete warning, including its mission list and configuration revision.
export function mapChangeConfirmation(error, robot, to) {
  const d = error.details
  if (error.status !== 409 || error.code !== 'CONFIRMATION_REQUIRED' || !d || !to ||
      d.robotId !== robot.id || d.registrationId !== robot.registrationId ||
      (typeof d.from !== 'string' && d.from !== null) ||
      (d.from || null) !== (robot.assignedMapId || null) || d.to !== to ||
      !Number.isSafeInteger(d.configRevision) || !Array.isArray(d.missionIds) ||
      d.count !== d.missionIds.length || !d.missionIds.every(id => typeof id === 'string' && id)) {
    return null
  }
  return d
}

export function addressedMissionIds(error) {
  if (error.code !== 'ADDRESSED_MISSIONS' || !Array.isArray(error.details?.ids)) return []
  return [...new Set(error.details.ids.filter(id => typeof id === 'string' && id))]
}
