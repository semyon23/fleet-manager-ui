import { ApiError } from '../client'
import { getRobot, setPaused, setPosition } from './robots.mock'
import { listMaps } from './maps.mock'

const commands = new Map()
const permit = (allowed, reasonCode) => ({ allowed: !!allowed, reasonCode: allowed ? null : reasonCode })

export function getRecoveryAssessment(id, registrationId) {
  const robot = getRobot(id)
  if (robot.registrationId !== registrationId) throw new ApiError(409, 'REGISTRATION_CHANGED', 'Reload the robot')
  const { status, assignedMapId } = robot
  const map = listMaps().find(m => m.id === assignedMapId)
  const online = status.connection === 'ONLINE'
  return {
    robotId: id, registrationId, stage: status.localized ? 'READY' : 'POSITION_REQUIRED', fresh: online,
    assessmentId: [registrationId, robot.configRevision, map?.version, status.paused, status.missionId].join('/'),
    mapId: map?.id ?? null, mapVersion: map?.version ?? null, mapInstanceId: map?.mapInstanceId ?? null,
    actions: {
      pause: permit(online && !status.paused, 'INVALID_STATE'),
      resume: permit(online && status.paused && status.localized, 'INVALID_STATE'),
      position: permit(online && map && !status.driving && !status.missionId, 'ROBOT_BUSY'),
    },
  }
}

export function sendRobotCommand(id, kind, body, requestId) {
  const assessment = getRecoveryAssessment(id, body.expectedRegistrationId)
  if (assessment.assessmentId !== body.expectedAssessmentId) throw new ApiError(409, 'ASSESSMENT_CHANGED', 'Reload the assessment')
  if (!assessment.actions[kind]?.allowed) throw new ApiError(409, 'INVALID_STATE', 'Robot does not permit this operation')
  if (kind === 'position') setPosition(id, body)
  else setPaused(id, kind === 'pause')
  const record = {
    requestId, robotId: id, commandId: 'demo-' + requestId, actionId: 'demo-' + requestId,
    registrationId: body.expectedRegistrationId, operation: kind.toUpperCase(),
    commandStatus: 'SUCCEEDED', completedAt: new Date().toISOString(),
  }
  if (commands.size >= 24) commands.delete(commands.keys().next().value)
  commands.set(requestId, record)
  return record
}

export function getRobotCommand(requestId) {
  if (!commands.has(requestId)) throw new ApiError(404, 'NOT_FOUND', 'Unknown command')
  return commands.get(requestId)
}
