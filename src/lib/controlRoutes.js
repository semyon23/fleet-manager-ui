import { goalPoints, routePolylines } from './robotRoutes'

function visitIndex(visits, visit) {
  if (!visit) return -1
  return visits.findIndex(point => point.sequenceId === visit.sequenceId && point.nodeId === visit.nodeId)
}

function pathPart(route, start, end) {
  const visits = route.visits.slice(start, end + 1)
  return { visits, nodes: visits.map(p => p.nodeId), edges: route.edgeIds.slice(start, Math.max(start, end)) }
}

export function splitControlRoute(route) {
  const { visits, edgeIds, confirmedEnd, pendingEnd, lastNodeId, lastNodeSequenceId } = route
  if (!visits.length || edgeIds.length !== visits.length - 1 ||
      visits.some((visit, index) => index > 0 && visit.sequenceId <= visits[index - 1].sequenceId)) return null

  const confirmed = visitIndex(visits, confirmedEnd)
  const pending = visitIndex(visits, pendingEnd)
  const last = visitIndex(visits, lastNodeSequenceId == null ? null : { nodeId: lastNodeId, sequenceId: lastNodeSequenceId })
  if ((confirmedEnd && confirmed < 0) || (pendingEnd && (pending < 0 || pending < confirmed)) ||
      (lastNodeSequenceId != null && (last < 0 || last > confirmed))) return null

  return {
    released: pathPart(route, Math.max(0, last), confirmed),
    pending: pending >= 0 ? pathPart(route, Math.max(0, confirmed), pending) : pathPart(route, 0, -1),
    planned: pathPart(route, Math.max(0, confirmed, pending), visits.length - 1),
  }
}

export function controlRouteView(route, snapshot) {
  const parts = splitControlRoute(route)
  if (!parts) return null
  const { mapId, mapVersion, mapInstanceId } = snapshot
  return {
    robotId: route.robotId, registrationId: route.registrationId, mapId, mapVersion, mapInstanceId,
    missionId: route.missionId, stepIndex: route.stepIndex, progressSource: route.progressSource,
    goals: route.goals, nextMissionId: route.nextMissionId ?? null, control: route, ...parts,
  }
}

function drawnPart(part, position, hasEdge) {
  if (!part.edges.length) return []
  const points = [position(part.nodes[0])]
  part.edges.forEach((id, i) => {
    if (!hasEdge(id, part.nodes[i], part.nodes[i + 1])) points.push(null)
    points.push(position(part.nodes[i + 1]))
  })
  return routePolylines(points)
}

export function controlRouteGeometry(route, position, hasEdge) {
  const current = route.released.visits[1]
  const next = current ?? route.pending.visits[1] ?? route.planned.visits[1] ?? route.planned.visits[0]
  const end = route.control.confirmedEnd
  const endPoint = end && position(end.nodeId)
  const nextPoint = next && position(next.nodeId)
  const released = drawnPart(route.released, position, hasEdge)
  return {
    releasedFrom: () => released, pending: drawnPart(route.pending, position, hasEdge),
    planned: drawnPart(route.planned, position, hasEdge), goals: goalPoints(route, position),
    next: nextPoint ? { ...nextPoint, id: next.nodeId, sequenceId: next.sequenceId, pending: !current } : null,
    end: endPoint ? { ...endPoint, id: end.nodeId, sequenceId: end.sequenceId } : null,
  }
}
