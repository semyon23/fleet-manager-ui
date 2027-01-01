import { sameTrafficMap } from './trafficSnapshot'

export const metricLabels = {
  planMs: 'Planning', validationMs: 'Validation',
  stateToOrderMs: 'State to Dispatch queue', orderToAckMs: 'Queue to robot acknowledgement',
}

export function planningPeriod(range) {
  if (!range) return {}
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite)) return null
  const [from, to] = range.map(value => new Date(value))
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || +from < 0 || from >= to) return null
  return { from: from.toISOString(), to: to.toISOString() }
}

export function matchesMetricsMap(report, map) {
  return !!report && report.mapId === map.id && (!map.mapInstanceId || report.mapInstanceId === map.mapInstanceId)
}

export function matchesMetricsContext(report, base) {
  return !base || (sameTrafficMap(report, base) && report.instanceId === base.instanceId)
}

export function metricValue(value) {
  return value == null ? '—' : Number(value.toFixed(3)).toString()
}
