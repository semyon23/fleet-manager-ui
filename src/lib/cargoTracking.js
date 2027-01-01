import { actionResults } from './actionResults'
import { handlesLoad, loadFlow, loadParam } from './missionLoads'
import { mapMismatch } from './robotMaps'

// Search may be fuzzy. A link between a request and telemetry must be exact.
export function requestedLoadId(action) {
  if (!handlesLoad(action)) return ''
  const params = action.actionParameters?.filter(p => p.key.trim() === 'loadId')
  const id = params?.length === 1 && params[0].value
  return typeof id === 'string' && id.trim() === id ? id : ''
}

export function requestsLoad(mission, id) {
  return !!id && mission.steps.some(step => step.actions?.some(action => requestedLoadId(action) === id))
}

function operation(row, step, result) {
  return { ...row, id: requestedLoadId(row.action), node: step.nodeId, status: result?.status }
}

// One journey per occurrence, including an initial Drop and a final Pick.
// The builder already resolves matching pickups across intermediate visits.
export function cargoJourneys(mission) {
  const journeys = []
  const pickups = new Map()
  loadFlow(mission.steps).forEach((rows, i) => {
    if (!rows.some(row => row.kind)) return
    const step = mission.steps[i]
    const { results } = actionResults(step.actions, mission.stepStates?.[i]?.actions || [], mission)
    rows.forEach((row, j) => {
      if (!row.kind) return
      const stop = operation(row, step, results[j])
      const pair = pickups.get(row.source)
      if (stop.kind === 'drop' && stop.id && pair?.id === stop.id && !row.source.issue) {
        pair.drop = stop
        pair.via = mission.steps.slice(pair.pick.step + 1, i).map(s => s.nodeId)
        return
      }
      const journey = { id: stop.id, [stop.kind]: stop, via: [] }
      if (stop.kind === 'pick') pickups.set(row, journey)
      journeys.push(journey)
    })
  })
  return journeys
}

// An assigned visit can belong to a robot still finishing a different mission.
// A current operation additionally requires agreement with the robot's State.
export function matchesAssignment(robot, mission) {
  if (!robot?.lastStateAt || !mission || robot.id !== mission.robotId) return false
  if (!robot.mapId || robot.mapId !== mission.mapId || mapMismatch(robot)) return false
  if (mission.robotRegistrationId && mission.robotRegistrationId !== robot.registrationId) return false
  const assigned = Date.parse(mission.assignedAt || mission.startedAt)
  if (!Number.isFinite(assigned) || assigned < Date.parse(robot.createdAt)) return false
  if (mission.state === 'ASSIGNED') return !mission.startedAt
  return ['RUNNING', 'PAUSED'].includes(mission.state) && robot.mission === mission.id &&
    assigned <= Date.parse(robot.lastStateAt) && Number.isInteger(mission.currentStep) && !!mission.steps[mission.currentStep]
}

function couldCarry({ pick, drop }, index) {
  if (pick && (pick.step > index || pick.status === 'FAILED' || pick.status === 'WAITING')) return false
  if (drop && (drop.step < index || drop.status === 'FINISHED')) return false
  return true
}

function possibleJourneys(journeys, currentStep) {
  const candidates = new Map()
  const ambiguous = new Set()
  let anonymousDrop = -1
  for (const journey of journeys) {
    if (!journey.id && journey.drop?.step <= currentStep) anonymousDrop = journey.drop.step
    if (journey.pick?.issue || journey.drop?.issue) ambiguous.add(journey.id)
    if (!journey.id || !couldCarry(journey, currentStep)) continue
    if (candidates.has(journey.id)) ambiguous.add(journey.id)
    candidates.set(journey.id, journey)
  }
  for (const [id, trip] of candidates) {
    if (ambiguous.has(id) || (trip.pick?.step <= anonymousDrop && !trip.drop)) candidates.delete(id)
  }
  return candidates
}

function duplicateIds(fleet) {
  const seen = new Set()
  const duplicates = new Set()
  for (const robot of fleet) {
    for (const { loadId } of robot.loads) {
      if (seen.has(loadId)) duplicates.add(loadId)
      seen.add(loadId)
    }
  }
  return duplicates
}

// A plan explains a reported load. It cannot put a load on the robot.
export function linkedLoads(robot, mission, { stale, journeys, fleet = [robot] }) {
  const links = new Map()
  if (stale || mission?.state === 'ASSIGNED' || !matchesAssignment(robot, mission) || !robot.loads.length) return links
  const candidates = possibleJourneys(journeys ?? cargoJourneys(mission), mission.currentStep)
  if (!candidates.size) return links
  const duplicates = duplicateIds(fleet)
  for (const load of robot.loads) {
    const route = candidates.get(load.loadId)
    if (!route || duplicates.has(load.loadId)) continue
    const conflicts = [route.pick, route.drop].some(stop => {
      const type = stop && loadParam(stop.action, 'loadType')?.value
      return type && load.loadType && type !== load.loadType
    })
    if (!conflicts) links.set(load.loadId, route)
  }
  return links
}

export function operationState(step, action, finished, stale) {
  const status = action.result?.status
  if (status === 'FINISHED') return { label: 'Finished', tone: 'done' }
  if (status === 'FAILED') return { label: 'Failed', tone: 'failed' }
  if (status && (stale || finished)) return { label: 'Last reported · ' + status, tone: 'muted' }
  if (status === 'WAITING') return { label: 'Waiting', tone: 'muted' }
  if (status && !step.current) return { label: 'Last reported · ' + status, tone: 'muted' }
  if (status === 'RUNNING') return { label: 'Running', tone: 'active' }
  if (status) return { label: status, tone: 'muted' }
  if (!finished && !stale && step.state === 'PENDING' && !step.current) return { label: 'Planned', tone: 'muted' }
  return { label: 'Not reported', tone: 'muted' }
}
