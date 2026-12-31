import { actionResults } from './actionResults'
import { matchesAssignment, operationState, requestedLoadId } from './cargoTracking'
import { matchesMapPublication } from './liveMap'
import { loadFlow, loadParam } from './missionLoads'

function requestedType(row) {
  const type = loadParam(row.action, 'loadType') ?? (row.source && loadParam(row.source.action, 'loadType'))
  return typeof type?.value === 'string' ? type.value.trim() : ''
}

function operations(rows, report, paused) {
  const { results } = actionResults(rows.map(row => row.action), report?.actions || [])
  const step = { current: report?.state === 'RUNNING', state: report?.state }
  return rows.flatMap((row, i) => {
    if (!row.kind) return []
    const result = results[i]
    const lastKnown = !!result && (paused || report?.waitingForTraffic === true)
    return [{
      label: row.kind === 'pick' ? 'Pick' : 'Drop',
      loadId: requestedLoadId(row.action),
      loadType: requestedType(row),
      exchange: row.kind === 'pick' && row.exchange && !row.issue,
      state: operationState(step, { result }, false, lastKnown),
    }]
  })
}

function visit(mission, index, current, rows) {
  const report = current ? mission.stepStates[index] : { state: 'PENDING' }
  const paused = mission.state === 'PAUSED'
  const actions = operations(rows, report, paused)
  return {
    missionId: mission.id, robotId: mission.robotId, step: index + 1, actions,
    exchange: actions.some(action => action.exchange),
    paused, waiting: current && !paused && report?.waitingForTraffic === true,
  }
}

// Only an explicit station target counts. Interaction points can serve several
// stations and a route can cross them without a visit.
export function stationVisits({ map, stationId, missions, robots, staleStates }) {
  const current = []
  const upcoming = []
  let incomplete = false
  for (const mission of missions) {
    if (mission.mapId !== map.id || !['RUNNING', 'PAUSED', 'ASSIGNED'].includes(mission.state)) continue
    const assigned = mission.state === 'ASSIGNED'
    const first = assigned ? 0 : mission.currentStep
    let flow
    const robot = robots.get(mission.robotId)
    const valid = matchesMapPublication(mission, map) && matchesAssignment(robot, mission) &&
      robot.track === mission.track && !staleStates.has(robot.id)
    mission.steps.forEach((step, index) => {
      if (step.nodeId !== stationId || index < first) return
      const state = mission.stepStates[index]?.state
      if (['COMPLETED', 'FAILED', 'CANCELED', 'SKIPPED'].includes(state)) return
      if (!valid) {
        incomplete = true
        return
      }
      const active = !assigned && index === first
      const visits = active ? current : upcoming
      flow ??= loadFlow(mission.steps)
      visits.push(visit(mission, index, active, flow[index]))
    })
  }
  return { current, upcoming, incomplete }
}
