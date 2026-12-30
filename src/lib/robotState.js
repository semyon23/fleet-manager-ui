import { isLastReported, sameRegistration } from './fleet'
import { CLOCK_SKEW_MS, MQTT_PRIORITY_MS } from './livePositions'

// An ONLINE poll can still carry the last State from before a disconnect.
export function lastReliableState(robot, now) {
  const at = Date.parse(robot.lastStateAt)
  if (!Number.isFinite(at) || at > now + CLOCK_SKEW_MS) return robot.stateAfter
  return Math.max(robot.stateAfter ?? 0, at)
}

function holdPosition(previous, next, track, now) {
  // Without a source session ID an older State cannot prove a restart.
  const held = { ...previous, stateAfter: lastReliableState(previous, now) }
  if (isLastReported(next) && !isLastReported(previous)) {
    return { ...held, connection: next.connection, availability: next.availability, track, path: null }
  }
  return held
}

function withLivePose(next, previous, now) {
  const { mqttPoseAt, poseSource, x, y, theta, positionInitialized } = previous
  const olderState = next.positionInitialized && positionInitialized && Date.parse(next.lastStateAt) < mqttPoseAt
  if (poseSource === 'MQTT' && (now - mqttPoseAt < MQTT_PRIORITY_MS || olderState)) {
    const path = next.track === previous.track ? previous.path : { planned: [], intermediate: [] }
    return { ...next, mqttPoseAt, poseSource, x, y, theta, positionInitialized, path }
  }
  return positionInitialized ? { ...next, mqttPoseAt } : next
}

export function mergeRobotState(previous, data, track, now) {
  const sameRobot = sameRegistration(previous, data)
  const at = Date.parse(data.lastStateAt)
  const before = Date.parse(previous?.lastStateAt)
  if (sameRobot && at < before && before <= now + CLOCK_SKEW_MS) {
    return holdPosition(previous, data, track, now)
  }
  const sameMap = sameRobot && previous.mapId === data.mapId
  const sameTrack = sameMap && previous.mission === data.mission && previous.connection === data.connection
  // Pose order survives a mission change. Routes and queued updates do not.
  const next = { ...data, track: sameTrack ? previous.track : track, poseFrame: sameMap ? previous.poseFrame : track }
  if (sameRobot && previous.stateAfter != null && !(at > previous.stateAfter)) next.stateAfter = previous.stateAfter
  if (isLastReported(next)) {
    const barrier = lastReliableState(sameRobot && !next.lastStateAt ? previous : next, now)
    if (barrier != null) next.stateAfter = barrier
  }
  return sameMap && previous.mqttPoseAt != null ? withLivePose(next, previous, now) : next
}
