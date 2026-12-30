import { CLOCK_SKEW_MS } from './livePositions'
import { robotPathOf } from './robotPath'

// Older publishers omit timestamps. Once a stream supplies one, an undated
// packet cannot prove it is newer than the existing sample.
function advances(time, previous) {
  return previous == null || (time != null && time >= previous)
}

function motionOf(velocity) {
  const { vx, vy, omega } = velocity ?? {}
  const linear = Number.isFinite(vx) || Number.isFinite(vy)
  const valid = [vx, vy].every(n => n === undefined || Number.isFinite(n))
  const speed = linear && valid ? Math.hypot(vx ?? 0, vy ?? 0) : null
  return { speed: Number.isFinite(speed) ? speed : null, omega: Number.isFinite(omega) ? omega : null }
}

export function readVisualization(robot, message, previous, now) {
  const p = message?.mobileRobotPosition
  if (robot.connection !== 'ONLINE' || (p && p.mapId !== robot.mapId)) return null
  if (message?.timestamp != null && typeof message.timestamp !== 'string') return null
  const timestamp = message?.timestamp == null ? null : Date.parse(message.timestamp)
  if (timestamp != null && (!Number.isFinite(timestamp) || timestamp > now + CLOCK_SKEW_MS ||
      timestamp < Date.parse(robot.createdAt))) return null

  const validPose = p?.mapId && typeof p.mapId === 'string' && [p.x, p.y, p.theta].every(Number.isFinite)
  const pose = validPose && (previous.poseTime == null || timestamp > previous.poseTime) ? {
    track: robot.track, receivedAt: now, x: p.x, y: p.y, theta: p.theta, mapId: p.mapId,
    positionInitialized: typeof p.localized === 'boolean' ? p.localized : undefined,
    path: robotPathOf(message),
  } : null
  // A standalone velocity must not prevent a delayed but newer position.
  const sample = (pose || message?.velocity) && advances(timestamp, previous.motionTime) ? {
    track: robot.track, at: now, timestamp, mapId: p?.mapId, ...motionOf(message.velocity),
  } : null
  return { pose, sample, timestamp }
}
