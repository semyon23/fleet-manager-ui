import { isFinished, waitingForTraffic } from './missions'
import { nextMission } from './missionExecution'
import { diagnoseRobot } from './robotDiagnostics'
import { statusLabel } from './trafficLabels'

export const defaultLimits = { assignment: 2, start: 3, execution: 15, step: 5 }
export const limitLabels = {
  assignment: 'Unassigned age', start: 'Waiting to start', execution: 'Execution time', step: 'Current step',
}
export const monitorFilters = {
  unassigned: 'Unassigned', waiting: 'Waiting to start', traffic: 'Traffic wait',
  long: 'Long running', attention: 'Attention',
}

export function readLimits(raw) {
  const limits = { ...defaultLimits }
  for (const key of Object.keys(limits)) {
    const value = raw?.[key]
    if (Number.isSafeInteger(value) && value >= 0) limits[key] = value
  }
  return limits
}

const systemMoves = { CLEAR_PATH: 'Clear path', PARKING: 'Parking', CHARGING: 'Charging' }

export function systemMoveType(m) {
  if (m.kind === 'PRODUCTION') return null
  return (Object.hasOwn(systemMoves, m.kind) && systemMoves[m.kind]) ||
    (Object.hasOwn(systemMoves, m.service?.type) && systemMoves[m.service.type]) ||
    (typeof m.yieldFrom === 'string' && m.yieldFrom.trim() ? systemMoves.CLEAR_PATH : null)
}

export function isSystemMove(m) {
  return !!systemMoveType(m)
}

function span(from, to) {
  const ms = to - Date.parse(from)
  return Number.isFinite(ms) && ms >= 0 ? ms : null
}

// Control clears assignedAt on requeue. createdAt measures age across all attempts.
export function phaseTimes(m, now) {
  const step = m.stepStates[m.currentStep]
  const end = m.finishedAt ? Date.parse(m.finishedAt) : isFinished(m) ? NaN : now
  return {
    assignment: span(m.createdAt, m.assignedAt ? Date.parse(m.assignedAt) : m.state === 'QUEUED' ? now : NaN),
    start: span(m.assignedAt, m.startedAt ? Date.parse(m.startedAt) : m.state === 'ASSIGNED' ? now : NaN),
    execution: span(m.startedAt, end),
    step: step && !isFinished(m) ? span(step.startedAt, step.finishedAt ? Date.parse(step.finishedAt) : end) : null,
    total: span(m.createdAt, end),
  }
}

// A matching robot ID alone does not establish that one job follows another.
export function missionLinks(missions, routes) {
  const byId = new Map(missions.map(m => [m.id, m]))
  const links = new Map()
  for (const route of routes) {
    const current = byId.get(route.missionId)
    const next = nextMission([route], current, byId)
    if (!next) continue
    links.set(current.id, { next })
    links.set(next, { previous: current.id })
  }
  return links
}

export function robotIssue(m, robot) {
  if (!robot || robot.id !== m.robotId || robot.mission !== m.id ||
      (robot.mapId && robot.mapId !== m.mapId) || !robot.lastStateAt) return ''
  const fault = ['ERROR', 'NOT_READY', 'PAUSED', 'OFFLINE'].includes(robot.availability?.state) ||
    robot.connection !== 'ONLINE' || robot.paused || robot.localized === false ||
    robot.safety?.fieldViolation || ['MANUAL', 'REMOTE'].includes(robot.safety?.emergencyStop) ||
    robot.errors?.some(e => ['CRITICAL', 'FATAL'].includes(e.level))
  if (!fault || (robot.driving && robot.connection === 'ONLINE')) return ''
  return diagnoseRobot(robot, m).title
}

export function monitorMission(m, now, limits, issue = '', link = {}) {
  const times = phaseTimes(m, now)
  const unassigned = m.state === 'QUEUED' && !m.robotId
  const waiting = m.state === 'ASSIGNED' && !m.startedAt
  const running = m.state === 'RUNNING'
  const step = m.stepStates[m.currentStep]
  const traffic = waitingForTraffic(m)
  const over = key => limits[key] > 0 && times[key] != null && times[key] > limits[key] * 60000
  const late = []
  if (unassigned && over('assignment')) late.push('assignment')
  if (waiting && over('start')) late.push('start')
  if (running && over('execution')) late.push('execution')
  if (running && step?.state === 'RUNNING' && !step.finishedAt && over('step')) late.push('step')
  const long = running && late.length > 0
  const failed = !!m.error || m.state === 'FAILED'
  const attention = failed || !!issue || late.length > 0 || m.state === 'PAUSED'
  const action = running && step?.state === 'RUNNING' && step.actions?.find(a => a.status === 'RUNNING')
  const waitReason = m.wait?.reasonCode
  const wait = m.wait && !isFinished(m) ? span(m.wait.since, now) : null
  let reason = ''
  if (failed) reason = m.error?.message || 'Mission failed'
  else if (unassigned) reason = waitReason ? statusLabel(waitReason) : 'Waiting for assignment'
  else if (waiting) reason = link.previous ? 'Waiting for previous mission' : 'Waiting to start'
  else if (m.state === 'PAUSED') reason = 'Mission paused'
  else if (issue) reason = issue
  else if (traffic) reason = 'Waiting for traffic clearance'
  else if (waitReason && !isFinished(m)) reason = statusLabel(waitReason)
  else if (action) reason = 'Executing ' + action.actionType
  else if (m.state === 'CANCELING') reason = 'Cancellation requested'
  else if (long) reason = 'Reason unavailable'
  return { source: m, link, times, unassigned, waiting, traffic, long, attention, failed, reason, late, wait, ...link }
}
