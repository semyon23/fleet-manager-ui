import { z } from 'zod'
import { IsoDateTime } from './time'

const quantity = z.number().nonnegative().nullish()
const Assignment = z.object({
  decision: z.string(), reasonCode: z.string().nullish(), partial: z.boolean().optional(),
  evaluatedAt: IsoDateTime.nullish(), arrivalNodeId: z.string().nullish(),
  arrivalMs: quantity, emptyDistanceM: quantity,
})
const Candidate = z.object({
  robotId: z.string(), registrationId: z.string().nullish(), status: z.string(),
  arrivalNodeId: z.string().nullish(), arrivalMs: quantity, lowerBoundMs: quantity, emptyDistanceM: quantity,
  reasonCode: z.string().nullish(), detail: z.string().nullish(),
})

export const MissionAssignment = z.object({
  missionId: z.string(), mapId: z.string().nullable(), mapInstanceId: z.string().nullish(), mapVersion: quantity,
  missionRevision: z.number().int().nonnegative().nullable(),
  robotId: z.string().nullable(), requestedRobotId: z.string().nullable(), registrationId: z.string().nullable(),
  assignmentAttemptId: z.string().nullable(), assignment: Assignment.nullable(), candidates: z.array(Candidate).nullable(),
})
