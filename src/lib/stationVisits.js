import { actionResults } from './actionResults'
import { matchesAssignment, operationState, requestedLoadId } from './cargoTracking'
import { matchesMapPublication } from './liveMap'
import { loadFlow, loadParam } from './missionLoads'

function requestedType(row) {
  const type = loadParam(row.action, 'loadType') ?? (row.source && loadParam(row.source.action, 'loadType'))
  return typeof type?.value === 'string' ? type.value.trim() : ''
}

function operations(rows, report, paused, mission) {
  const { results } = actionResults(rows.map(row => row.action), report?.actions || [], mission)
  const step = { current: report?.state === 'RUNNING', state: report?.state }
  return rows.flatMap((row, i) => {
    if (!row.kind) return []
    const result = results[i]
    const lastKnown = !!result && (paused || report?.waitingForTraffic === true)
    return [{
      kind: row.kind, label: row.kind === 'pick' ? 'Pick' : 'Drop',
      loadId: requestedLoadId(row.action),
      loadType: requestedType(row),
      exchange: row.kind === 'pick' && row.exchange && !row.issue,
      result: result?.status,
      state: operationState(step, { result }, false, lastKnown),
    }]
  })
}

function visit(mission, robot, index, current, rows) {
  const report = current ? mission.stepStates[index] : { state: 'PENDING' }
  const paused = mission.state === 'PAUSED'
  const actions = operations(rows, report, paused, mission)
  const failed = report?.state === 'FAILED' || report?.actions?.some(a => a.status === 'FAILED') === true
  return {
    missionId: mission.id, missionName: mission.name, robotId: robot.id, robotName: robot.name,
    step: index + 1, actions,
    exchange: actions.some(action => action.exchange),
    failed, failureNote: failed && !actions.some(action => action.result === 'FAILED'),
    paused, waiting: current && !paused && report?.waitingForTraffic === true,
  }
}

// Only an explicit station target counts. Interaction points can serve several
// stations and a route can cross them without a visit.
export function visitsByStation({ map, missions, robots, staleStates }) {
  const stations = new Map(map.stations.map(s => [s.id, { current: [], upcoming: [], incomplete: false }]))
  for (const mission of missions) {
    if (mission.mapId !== map.id || !['RUNNING', 'PAUSED', 'ASSIGNED'].includes(mission.state)) continue
    const assigned = mission.state === 'ASSIGNED'
    const first = assigned ? 0 : mission.currentStep
    const knownStep = Number.isInteger(first) && !!mission.steps[first]
    let flow
    const robot = robots.get(mission.robotId)
    const valid = matchesMapPublication(mission, map) && matchesAssignment(robot, mission) &&
      robot.track === mission.track && !staleStates.has(robot.id)
    mission.steps.forEach((step, index) => {
      const station = stations.get(step.nodeId)
      if (!station || (knownStep && index < first)) return
      const active = !assigned && index === first
      const state = mission.stepStates[index]?.state
      if (['COMPLETED', 'CANCELED', 'SKIPPED'].includes(state) || (state === 'FAILED' && !active)) return
      if (!valid) {
        station.incomplete = true
        return
      }
      const visits = active ? station.current : station.upcoming
      flow ??= loadFlow(mission.steps)
      visits.push(visit(mission, robot, index, active, flow[index]))
    })
  }
  return stations
}
