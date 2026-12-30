import { degToRad, radToDeg } from './geometry'
import { pixelToWorld } from './nav2meta'

export function headingFromPoint(node, point) {
  const dx = point.x - node.x, dy = node.y - point.y
  if (Math.hypot(dx, dy) < 1e-6) return null
  return Math.round(radToDeg(Math.atan2(dy, dx)))
}

export function placementTarget(map, node, headingDeg) {
  const theta = headingDeg == null ? undefined : degToRad(headingDeg)
  return {
    command: { mapId: map.id, nodeId: node.id, theta },
    expected: { ...pixelToWorld(map.meta, node.x, node.y, map.height), theta: theta ?? node.raw.theta },
  }
}

export function atTarget(robot, command) {
  return robot.localized && robot.statePose?.mapId === command.mapId && robot.lastNodeId === command.nodeId
}

// Compare one complete REST report. A newer MQTT pose cannot confirm an older state.
export function localizationReport(robot, { command, expected, sentAt, previousState }) {
  const time = Date.parse(robot.lastStateAt)
  if (robot.connection !== 'ONLINE' || !Number.isFinite(time) || time < sentAt ||
      time <= Date.parse(previousState) || time > Date.now() + 1000) return null
  const pose = robot.statePose
  if (!robot.localized || !pose) return 'Robot reports no localization.'
  if (!atTarget(robot, command)) {
    return 'Reported location differs · ' + (pose.mapId || 'No map') + ' / ' + (robot.lastNodeId || 'No node')
  }
  const distance = Math.hypot(pose.x - expected.x, pose.y - expected.y)
  const delta = pose.theta - expected.theta
  const angle = Math.abs(radToDeg(Math.atan2(Math.sin(delta), Math.cos(delta))))
  return 'Localized at ' + command.nodeId + ' · Offset ' + distance.toFixed(2) + ' m' +
    (expected.theta == null ? '' : ' · Heading difference ' + angle.toFixed(1) + '°')
}
