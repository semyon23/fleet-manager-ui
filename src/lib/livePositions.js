import { hasPosition, isLastReported } from './fleet'

export const MQTT_PRIORITY_MS = 3000
export const NO_DATA_MS = 10_000
export const CLOCK_SKEW_MS = 1000

function ageOf(at, now) {
  return Number.isFinite(at) && at <= now + CLOCK_SKEW_MS ? Math.max(0, now - at) : null
}

export const freshnessLimit = seconds => Math.max(NO_DATA_MS, 2 * seconds * 1000)

// State can be current before localization. A visualization can never renew it.
export function stateIsFresh(robot, now, pollSeconds) {
  if (!robot || isLastReported(robot)) return false
  const at = Date.parse(robot.lastStateAt)
  const age = ageOf(at, now)
  return age != null && age < freshnessLimit(pollSeconds) && (robot.stateAfter == null || at > robot.stateAfter)
}

// REST has the Dispatch state timestamp, not a separate pose measurement timestamp.
export function positionInfo(robot, now, pollSeconds) {
  if (!hasPosition(robot)) return null
  const mqtt = robot.poseSource === 'MQTT'
  const at = mqtt ? robot.mqttPoseAt : Date.parse(robot.lastStateAt)
  const limit = mqtt ? NO_DATA_MS : freshnessLimit(pollSeconds)
  const age = ageOf(at, now)
  return { source: mqtt ? 'MQTT' : 'REST', age, stale: age == null || age >= limit }
}

export function positionCounts(robots, now, pollSeconds, connectedAt) {
  const stale = new Set()
  let online = 0, live = 0, missing = 0
  for (const robot of robots) {
    if (isLastReported(robot)) continue
    online++
    const info = positionInfo(robot, now, pollSeconds)
    if (!info) { missing++; continue }
    if (info.stale) stale.add(robot.id)
    if (connectedAt != null && robot.mqttPoseAt >= connectedAt &&
        robot.mqttPoseAt <= now + CLOCK_SKEW_MS && now - robot.mqttPoseAt < NO_DATA_MS) live++
  }
  return { online, live, stale, missing }
}

export function positionAge(ms) {
  if (ms == null) return 'Unknown'
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return seconds + ' s ago'
  if (seconds < 3600) return Math.floor(seconds / 60) + ' min ago'
  if (seconds < 86400) return Math.floor(seconds / 3600) + ' h ago'
  return Math.floor(seconds / 86400) + ' d ago'
}

/**
 * mqtt — { state, lastError, lastPoseAt } из useRobotMqtt; onlineRobots — сколько роботов на связи;
 * hasPassword — вписан ли mqttPassword. → { level: 'ok'|'warn'|'error'|'off', label, hint }
 */
export function livePositionsStatus({ state, lastError, lastPoseAt, onlineRobots, liveRobots, hasPassword, prefix, now }) {
  if (state === 'disabled' || state === 'idle') {
    return { level: 'off', label: 'Off', hint: 'Live positions are off. Check demo mode and MQTT in Settings → Connection.' }
  }
  const brokerHint = hasPassword
    ? 'Check Settings → Connection and the configured broker credentials'
    : 'mqttPassword is empty for this broker. Check Settings → Connection and broker access'
  if (state === 'error' || state === 'closed' || (state === 'connecting' && lastError)) {
    return {
      level: 'error',
      label: 'Offline',
      hint: `No connection to the MQTT broker${lastError ? ` (${lastError})` : ''}. ${brokerHint}. Positions update through FMS Server only.`,
    }
  }
  if (state === 'connecting') return { level: 'warn', label: 'Connecting…', hint: 'Connecting to the MQTT broker' }
  const noPositions = liveRobots != null ? liveRobots === 0 : !lastPoseAt || now - lastPoseAt >= NO_DATA_MS
  if (onlineRobots > 0 && noPositions) {
    return {
      level: 'warn',
      label: 'No positions',
      hint: `Connected to the broker, but no positions on ${prefix}/+/+/visualization for ${NO_DATA_MS / 1000} s. ` +
        'Check mqttInterface / mqttVersion in config.js against the robot topics.',
    }
  }
  if (liveRobots < onlineRobots) {
    return { level: 'warn', label: 'Partial', hint: `Recent MQTT positions for ${liveRobots} of ${onlineRobots} online robots.` }
  }
  return { level: 'ok', label: 'Online', hint: 'Live robot positions from the MQTT broker' }
}

export const LEVEL_COLORS = { ok: '#22c55e', warn: '#eab308', error: '#ef4444', off: '#94a3b8' }
