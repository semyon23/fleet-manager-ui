import { controlRouteView } from './controlRoutes'
import { reportedInventory } from './reportedLoads'

export function indexTraffic(snapshot) {
  const participants = new Map(snapshot.participants.filter(p => p.registrationId).map(p => [p.registrationId, p]))
  const routes = new Map()
  for (const raw of snapshot.routes) {
    const participant = participants.get(raw.registrationId)
    if (participant?.robotId !== raw.robotId) continue
    const route = controlRouteView(raw, snapshot)
    if (route) routes.set(raw.robotId, route)
  }
  const decisions = new Map(snapshot.decisions.map(row => [row.registrationId, row]))
  const waits = snapshot.waits && new Map(snapshot.waits.map(row => [row.registrationId, row]))
  return { mapId: snapshot.mapId, participants, routes, decisions, waits }
}

function sameStep(record, robot, route, mission) {
  if (!record || record.missionId !== robot.mission) return false
  if (mission?.id === robot.mission && Number.isInteger(mission.currentStep) && record.stepIndex !== mission.currentStep) return false
  return !route || (record.stepIndex === route.stepIndex &&
    (record.assignmentAttemptId ?? null) === (route.assignmentAttemptId ?? null))
}

function matchesParticipant(index, participant, robot) {
  return participant?.robotId === robot.id && robot.lifecycle === 'ACTIVE' &&
    participant.mapId === robot.mapId && (participant.assignedMapId ?? null) === (robot.assignedMapId ?? null) &&
    (robot.mapId === index.mapId || robot.assignedMapId === index.mapId)
}

export function withTrafficLoads(index, robot) {
  if (!index || !robot?.registrationId) return robot
  const participant = index.participants.get(robot.registrationId)
  if (!matchesParticipant(index, participant, robot) || participant.reconciliation !== 'CURRENT' ||
      typeof participant.loadsKnown !== 'boolean' || !participant.lastStateAt ||
      Date.parse(participant.lastStateAt) < Date.parse(robot.lastStateAt)) return robot
  const inventory = reportedInventory(participant.loads, participant.loadsKnown)
  if (robot.loadsReported === inventory.loadsReported && robot.loads.length === inventory.loads.length &&
      inventory.loads.every((load, i) => ['loadId', 'loadType', 'loadPosition', 'massKg']
        .every(field => load[field] === robot.loads[i][field]))) return robot
  return { ...robot, ...inventory }
}

export function robotTraffic(index, robot, mission = null) {
  if (!index || !robot?.registrationId) return null
  const participant = index.participants.get(robot.registrationId)
  if (!matchesParticipant(index, participant, robot)) return null
  const route = index.routes.get(robot.id)
  const decision = index.decisions.get(robot.registrationId)
  const wait = index.waits?.get(robot.registrationId)
  return {
    participant,
    route: route && sameStep(route.control, robot, null, mission) ? route : null,
    decision: sameStep(decision, robot, route?.control, mission) ? decision : null,
    wait: sameStep(wait, robot, route?.control, mission) ? wait : null,
    waitsKnown: !!index.waits,
  }
}

export function controlWaiting(index, fleet, staleStates) {
  if (!index?.waits) return null
  const waiting = new Set()
  for (const registrationId of index.waits.keys()) {
    const participant = index.participants.get(registrationId)
    const robot = fleet.get(participant?.robotId)
    if (participant?.reconciliation !== 'CURRENT' || robot?.registrationId !== registrationId ||
        robot.driving || staleStates.has(robot.id) || !robotTraffic(index, robot)?.wait) return null
    waiting.add(robot.id)
  }
  return waiting
}

export function trafficOwner(index, registrationId, fleet) {
  if (!registrationId) return { text: 'Unknown', robotId: null }
  const participant = index?.participants.get(registrationId)
  const robot = fleet.get(participant?.robotId)
  return robot?.registrationId === registrationId && robot.lifecycle === 'ACTIVE'
    ? { text: robot.id, robotId: robot.id } : { text: registrationId, robotId: null }
}
