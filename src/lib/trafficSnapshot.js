import { networkForMap } from './mapApplication'

export function trafficScope(map, application) {
  const network = networkForMap(map, application)
  return network && { mapId: map.id, mapInstanceId: map.mapInstanceId, mapVersion: map.version,
    environmentRevision: network.revision }
}

export function sameTrafficMap(a, b) {
  return !!a && !!b && a.mapId === b.mapId && a.mapInstanceId === b.mapInstanceId &&
    a.mapVersion === b.mapVersion && a.environmentRevision === b.environmentRevision
}

export function sameTrafficSources(a, b) {
  return a.instanceId === b.instanceId && a.dispatchInstanceId === b.dispatchInstanceId
}

// Bound display time by the server's validity window and by request age.
export function trafficLifetime(snapshot, elapsedMs, wallNow) {
  const captured = Date.parse(snapshot.capturedAt)
  const expires = Date.parse(snapshot.validUntil)
  if (!snapshot.complete || !Number.isFinite(captured) || expires <= captured) return 0
  const remaining = Math.min(expires - wallNow, expires - captured - elapsedMs)
  return Number.isFinite(remaining) ? Math.max(0, remaining) : 0
}

function olderObservation(previous, current) {
  if (previous?.reconciliation !== 'CURRENT' || current.reconciliation !== 'CURRENT' ||
      previous.observationEpoch == null || current.observationEpoch == null) return false
  if (current.observationEpoch !== previous.observationEpoch) return current.observationEpoch < previous.observationEpoch
  const time = Date.parse(current.lastStateAt)
  const old = Date.parse(previous.lastStateAt)
  return time < old || (time === old && current.headerId != null && previous.headerId != null &&
    current.headerId < previous.headerId)
}

export function regressedObservations(previous, current) {
  if (!previous || !sameTrafficSources(previous, current)) return false
  const byRegistration = new Map(previous.participants.filter(p => p.registrationId).map(p => [p.registrationId, p]))
  return current.participants.some(p => olderObservation(byRegistration.get(p.registrationId), p))
}

export function trafficEndpointMissing(error) {
  return [405, 501].includes(error.status) ||
    (error.status === 404 && ['HTTP_404', 'NOT_FOUND'].includes(error.code))
}
