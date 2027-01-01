import { z } from 'zod'
import { IsoDateTime } from './time'

const Id = z.string().min(1)
const Count = z.number().int().nonnegative()
const Operation = z.object({
  actionId: Id.nullable(), actionType: Id,
  loadId: z.string().nullish().catch(undefined),
  loadType: z.string().nullish().catch(undefined),
  result: z.object({ actionId: Id, actionType: Id, status: Id }).nullable(),
})
const Visit = z.object({
  visitId: Id, missionId: Id, missionRevision: Count, missionState: Id, assignmentAttemptId: Id,
  stepIndex: Count, stepAttempt: Count, stationId: Id,
  phase: z.enum(['CURRENT', 'UPCOMING']), stepState: Id,
  robotId: Id, registrationId: Id, arrivalNodeId: Id.nullable(), operations: z.array(Operation),
})
const Evidence = z.object({
  state: Id, source: Id.nullish(), observedAt: IsoDateTime.nullish(),
}).nullish().catch(null)
const Station = z.object({
  stationId: Id, visitsComplete: z.boolean(), visits: z.array(Visit),
  queue: z.object({ stationId: Id, state: z.enum(['EMPTY', 'UNDETERMINED', 'UNKNOWN']).catch('UNKNOWN') }).nullish().catch(null),
  occupancy: Evidence, reservation: Evidence, equipment: Evidence,
})

export const ControlStations = z.array(Station).nullish().catch(null)
