import { liveMapId, registrationOf, sameRegistration } from './fleet'
import { connectionLost, criticalError, dispatchUnavailable, emergencyStop } from './robotDiagnostics'

const stop = { label: 'Emergency stop', level: 'critical', order: 0 }
const fault = { label: 'Critical error', level: 'critical', order: 1 }
const field = { label: 'Protective field', level: 'high', order: 2 }
const localization = { label: 'Localization lost', level: 'high', order: 3 }
const offline = { label: 'Connection lost', level: 'high', order: 4 }
const staleState = { label: 'Stale telemetry', level: 'medium', order: 5 }
const missionPaused = { label: 'Mission paused', level: 'medium', order: 6 }
const robotPaused = { ...missionPaused, label: 'Robot paused' }
const byId = new Intl.Collator('en', { numeric: true })

function reportedIssue(robot, stale, mission) {
  if (robot.connection === 'HIBERNATING') return null
  if (robot.connection === 'STALE') return staleState
  if (connectionLost(robot)) {
    // Control also assigns OFFLINE to a new registration that has never sent a State.
    const explicit = ['OFFLINE', 'CONNECTION_BROKEN'].includes(robot.connection)
    return explicit || robot.lastStateAt ? offline : null
  }
  if (!robot.lastStateAt || robot.connection !== 'ONLINE') return null
  if (stale) return staleState

  const { state, reasons } = robot.availability ?? {}
  if (emergencyStop(robot) || reasons?.some(r => r.code === 'EMERGENCY_STOP')) return stop
  if (criticalError(robot) || state === 'ERROR') return fault
  if (robot.safety?.fieldViolation) return field
  if (robot.localized === false) return localization
  if (!robot.mission) return null
  if (mission?.state === 'PAUSED' && mission.id === robot.mission && mission.robotId === robot.id &&
      mission.mapId === liveMapId(robot)) return missionPaused
  if (robot.paused || state === 'PAUSED') return robotPaused
  return null
}

// Alarm ownership is checked by the alarms store. Never link an unrelated alarm to a known stop.
function withAlarm(issue, alarms) {
  const emergency = alarms.find(a => a.code === 'EMERGENCY_STOP')
  if (emergency) return { ...stop, alarmId: emergency.id }
  if (issue === stop) return stop
  const critical = alarms.find(a => a.severity === 'CRITICAL')
  if (critical) return { ...fault, alarmId: critical.id }
  if (issue === offline) {
    const disconnected = alarms.find(a => a.code === 'ROBOT_OFFLINE')
    if (disconnected) return { ...offline, alarmId: disconnected.id }
  }
  return issue
}

export function attentionReason(robot, { stale, mission, alarms = [], alarmsStale } = {}) {
  if (dispatchUnavailable(robot)) return null
  const issue = reportedIssue(robot, stale, mission)
  if (!alarmsStale) return withAlarm(issue, alarms)
  if (issue) return issue
  const last = withAlarm(null, alarms)
  return last && { ...last, lastKnown: true, alarmId: null }
}

export function issueSnapshot(robot, reason) {
  return { ...reason, registration: registrationOf(robot), mapId: liveMapId(robot) }
}

export function lastKnownIssue(previous, robot) {
  if (!previous || !sameRegistration(previous.registration, robot) || previous.mapId !== liveMapId(robot)) return null
  return { ...previous, alarmId: null, lastKnown: true }
}

export function attentionText(issue) {
  return issue.lastKnown ? `Last known · ${issue.label}` : issue.label
}

export function sortByAttention(robots, issues) {
  return [...robots].sort((a, b) => issues.get(a.id).order - issues.get(b.id).order ||
    byId.compare(a.id, b.id))
}
