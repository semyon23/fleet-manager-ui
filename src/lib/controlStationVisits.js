import { operationState } from './cargoTracking'

export function hasStationReport(snapshot) {
  return !!snapshot && (snapshot.stations !== undefined || snapshot.visitsComplete !== undefined)
}

function matchesKnownMission(visit, mission) {
  if (!Number.isInteger(mission?.missionRevision) || mission.missionRevision < visit.missionRevision) return true
  const attempt = mission.stepStates?.[visit.stepIndex]?.attempts
  return mission.missionRevision === visit.missionRevision &&
    mission.steps[visit.stepIndex]?.nodeId === visit.stationId && mission.robotId === visit.robotId &&
    (!mission.assignmentAttemptId || mission.assignmentAttemptId === visit.assignmentAttemptId) &&
    (visit.phase !== 'CURRENT' || mission.currentStep === visit.stepIndex) &&
    (!Number.isInteger(attempt) || attempt === visit.stepAttempt)
}

function matchesRobot(visit, robot, mapId) {
  return robot?.registrationId === visit.registrationId && robot.lifecycle === 'ACTIVE' &&
    (!robot.mapId || robot.mapId === mapId) && (!robot.assignedMapId || robot.assignedMapId === mapId) &&
    (robot.mapId === mapId || robot.assignedMapId === mapId) &&
    (visit.phase !== 'CURRENT' || visit.missionId === robot.mission)
}

function visitOperations(visit, stale) {
  const actions = []
  for (const action of visit.operations) {
    const type = action.actionType
    if (type !== 'pick' && type !== 'drop') continue
    const result = action.actionId && action.result?.actionId === action.actionId &&
      action.result.actionType === type ? action.result : null
    const step = { state: visit.stepState, current: visit.phase === 'CURRENT' }
    actions.push({ kind: type, label: type === 'pick' ? 'Pick' : 'Drop',
      loadId: action.loadId, loadType: action.loadType, result: result?.status,
      state: operationState(step, { result }, false, stale || visit.missionState === 'PAUSED') })
  }
  const exchange = visit.operations.length === 2 && actions[0]?.kind === 'drop' && actions[1]?.kind === 'pick' &&
    !!actions[0].loadId && !!actions[1].loadId && actions[0].loadId !== actions[1].loadId
  if (exchange) actions[1].exchange = true
  return { actions, exchange }
}

function displayVisit(visit, robot, mission, waiting, stale) {
  const { actions, exchange } = visitOperations(visit, stale)
  const failed = actions.some(action => action.result === 'FAILED')
  const paused = visit.missionState === 'PAUSED'
  return {
    visitId: visit.visitId, missionId: visit.missionId, missionName: mission?.name, robotId: robot.id, robotName: robot.name,
    step: visit.stepIndex + 1, arrivalNodeId: visit.arrivalNodeId, actions, exchange, paused,
    waiting: !paused && visit.phase === 'CURRENT' && waiting?.missionId === visit.missionId &&
      waiting.assignmentAttemptId === visit.assignmentAttemptId && waiting.stepIndex === visit.stepIndex,
    failed: failed || visit.stepState === 'FAILED', failureNote: !failed && visit.stepState === 'FAILED',
  }
}

function reportedState(report, current) {
  return current && report?.source && report.observedAt ? report.state : 'UNKNOWN'
}

export function controlVisitsByStation({ map, snapshot, current, robots, missions }) {
  const reports = new Map((snapshot.stations ?? []).map(report => [report.stationId, report]))
  const knownNodes = new Set(map.waypoints.map(node => node.id))
  const waits = new Map((snapshot.waits ?? []).map(wait => [wait.registrationId, wait]))
  return new Map(map.stations.map(station => {
    const report = reports.get(station.id)
    const complete = current && snapshot.visitsComplete === true && report?.visitsComplete === true
    const result = { current: [], upcoming: [], incomplete: !complete, capturedAt: snapshot.capturedAt,
      source: 'control', stale: !current }
    const seen = new Set()
    for (const visit of report?.visits ?? []) {
      const robot = robots.get(visit.robotId)
      const mission = missions?.get(visit.missionId)
      const arrival = visit.arrivalNodeId
      const approaches = station.interactionNodeIds
      const validArrival = arrival == null || arrival === station.id ||
        (knownNodes.has(arrival) && (!approaches?.length || approaches.includes(arrival)))
      const actionIds = visit.operations.flatMap(action => action.actionId ? [action.actionId] : [])
      if (visit.stationId !== station.id || seen.has(visit.visitId) || !validArrival ||
          new Set(actionIds).size !== actionIds.length ||
          !matchesRobot(visit, robot, map.id) || !matchesKnownMission(visit, mission)) {
        result.incomplete = true
        continue
      }
      seen.add(visit.visitId)
      const group = visit.phase === 'CURRENT' ? result.current : result.upcoming
      group.push(displayVisit(visit, robot, mission, waits.get(visit.registrationId), !current))
    }
    const queue = report?.queue
    result.queue = !result.incomplete && queue?.stationId === station.id ? queue.state : 'UNKNOWN'
    if (result.queue === 'EMPTY' && (result.current.length || result.upcoming.length)) result.queue = 'UNKNOWN'
    result.occupancy = reportedState(report?.occupancy, current)
    result.reservation = reportedState(report?.reservation, current)
    result.equipment = reportedState(report?.equipment, current)
    return [station.id, result]
  }))
}
