import { expect, it } from 'vitest'
import { floor, metricsFrame } from '../fixtures/controlTraffic'
import { PlanningMetrics } from '../../src/schemas/planningMetrics'
import { matchesMetricsContext, matchesMetricsMap, metricValue, planningPeriod } from '../../src/lib/planningMetrics'

it('preserves zero measurements, empty pairs, and the query time window', () => {
  expect(planningPeriod([0, 1000])).toEqual({ from: '1970-01-01T00:00:00.000Z', to: '1970-01-01T00:00:01.000Z' })
  expect(planningPeriod([null, 1000])).toBeNull()
  expect(planningPeriod([1000, 1000])).toBeNull()
  const report = PlanningMetrics.parse(metricsFrame())
  expect(metricValue(report.stateToOrderMs.mean)).toBe('0')
  expect(metricValue(report.orderToAckMs.mean)).toBe('—')
  expect(report.cycle.groups[0]).toMatchObject({ branchLimitReached: true, solutionFound: true })
})

it('isolates metrics across Control restarts, recreated maps and changed environments', () => {
  const before = metricsFrame()
  expect(matchesMetricsMap(before, floor)).toBe(true)
  expect(matchesMetricsMap(before, { ...floor, mapInstanceId: 'replaced' })).toBe(false)
  expect(matchesMetricsContext(metricsFrame({ environmentRevision: 43 }), before)).toBe(false)
  expect(matchesMetricsContext(metricsFrame({ instanceId: 'control-new' }), before)).toBe(false)
  expect(matchesMetricsContext(metricsFrame({ ordersAwaitingAck: 0 }), before)).toBe(true)
})
