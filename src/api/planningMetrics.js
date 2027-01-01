import { request } from './client'
import { PlanningMetrics } from '../schemas/planningMetrics'

export function getPlanningMetrics(map, period, report, cycleId) {
  const query = {
    mapId: map.id, ...period, cycleId,
    expectedMapInstanceId: report?.mapInstanceId ?? map.mapInstanceId,
    expectedMapVersion: report?.mapVersion, expectedInstanceId: report?.instanceId,
  }
  return request('GET', '/fms/planning/metrics', { query, schema: PlanningMetrics, timeoutMs: 5000 })
}
