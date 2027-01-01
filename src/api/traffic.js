import { request } from './client'
import { TrafficSnapshot } from '../schemas/controlTraffic'

export function getTraffic({ mapId, mapInstanceId, mapVersion }) {
  const query = { mapId, expectedMapInstanceId: mapInstanceId, expectedMapVersion: mapVersion }
  return request('GET', '/fms/traffic', { query, schema: TrafficSnapshot, timeoutMs: 3000 })
}
