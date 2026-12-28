export function mapChoices(maps) {
  return maps.map(({ id, name }) => ({ value: id, label: name && name !== id ? name + ' (' + id + ')' : id }))
}

export function displayMapId(robot) {
  return robot.assignedMapId || robot.mapId
}

export function mapMismatch(robot) {
  return !!robot.assignedMapId && !!robot.mapId && robot.assignedMapId !== robot.mapId
}

export function canRequestRobot(robot, mapId, assignmentSupported) {
  if (!mapId || robot.lifecycle !== 'ACTIVE' || robot.mapId !== mapId) return false
  if (robot.assignedMapId) return robot.assignedMapId === mapId
  return assignmentSupported === false
}

export function assignmentLocked(robot) {
  return !!(robot?.mission || robot?.driving || robot?.availability?.state === 'BUSY')
}

export function robotsByMap(robots) {
  const result = new Map()
  for (const { id, assignedMapId } of robots) {
    if (!assignedMapId) continue
    if (!result.has(assignedMapId)) result.set(assignedMapId, [])
    result.get(assignedMapId).push(id)
  }
  return result
}
