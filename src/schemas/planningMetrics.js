import { z } from 'zod'
import { IsoDateTime } from './time'
import { ControlMap } from './controlTraffic'

const Count = z.number().int().nonnegative()
const Duration = z.number().nonnegative().nullable()
const CycleId = z.string().regex(/^p[1-9]\d*$/)
const Distribution = z.object({ count: Count, mean: Duration, p95: Duration, max: Duration })
const Group = z.object({
  groupId: z.string(), members: z.array(z.string()), branches: Count,
  limited: z.boolean(), branchLimitReached: z.boolean(), solutionFound: z.boolean(), failure: z.string().nullable(),
})
const Robot = z.object({
  robotId: z.string(), registrationId: z.string().nullable(), missionId: z.string(),
  decision: z.string().nullable(), reasonCode: z.string().nullable(), outcome: z.string(),
  baseChecked: z.boolean(), baseReasons: z.array(z.string()),
  commandId: z.string().nullable(), orderId: z.string().optional(), orderUpdateId: Count.optional(),
  checkedOn: CycleId.optional(), orderQueuedAt: IsoDateTime.nullable(), acknowledgedAt: IsoDateTime.nullable(),
  stateToOrderMs: Duration, orderToAckMs: Duration,
})
const Cycle = z.object({
  cycleId: CycleId, startedAt: IsoDateTime, result: z.string(), reason: z.string(),
  durationMs: Duration, triggerRobotId: z.string().nullable(), groups: z.array(Group), robots: z.array(Robot),
})

export const PlanningMetrics = ControlMap.extend({
  from: IsoDateTime, to: IsoDateTime, capturedAt: IsoDateTime,
  oldestAvailableAt: IsoDateTime.nullable(), historyTruncated: z.boolean(), evictedCycles: Count, capacity: Count,
  unit: z.literal('ms'), orderBoundary: z.literal('DISPATCH_MQTT_QUEUE'),
  cycleIds: z.array(CycleId), cycle: Cycle.nullable(),
  planMs: Distribution, validationMs: Distribution, stateToOrderMs: Distribution, orderToAckMs: Distribution,
  cyclesWithoutCommand: Count, ordersAwaitingAck: Count, outcomes: z.record(z.string(), Count),
})
