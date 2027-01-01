import { z } from 'zod'
import { IsoDateTime } from './time'
import { ControlStations } from './controlStations'

const Counter = z.number().int().nonnegative()
const Id = z.string().min(1)
export const ControlMap = z.object({
  mapId: Id, mapInstanceId: Id, mapVersion: Counter.positive(),
  environmentRevision: Counter, instanceId: Id,
})

const Visit = z.object({ nodeId: Id, sequenceId: Counter })
const Issue = z.object({
  commandId: Id, orderId: z.string(), orderUpdateId: Counter,
  outcome: z.string(), sentAt: IsoDateTime.nullish(), acknowledgedAt: IsoDateTime.nullish(),
})
const Review = z.object({ at: IsoDateTime, result: z.string(), reasons: z.array(z.string()) })
const MissionContext = z.object({
  registrationId: Id, missionId: Id, stepIndex: Counter, assignmentAttemptId: Id.nullish(),
})
const Decision = MissionContext.extend({
  decision: z.string().nullable(), reasonCode: z.string().nullable(), lastReview: Review.nullish(), lastIssue: Issue.nullish(),
})
const Route = MissionContext.extend({
  robotId: Id, stepAttempt: Counter, executionId: Id.nullable(), executionRevision: Counter.nullish(),
  confirmedOrderUpdateId: Counter.nullish(), progressSource: z.string(),
  goals: z.array(Id), arrivalNodeId: Id.nullish(),
  visits: z.array(Visit), edgeIds: z.array(Id),
  confirmedEnd: Visit.nullable(), pendingEnd: Visit.nullable(), lastNodeId: z.string().nullable(),
  lastNodeSequenceId: Counter.nullable(), remainingBaseM: z.number().nonnegative().nullable(),
  calculatedAt: IsoDateTime.nullable(), command: Issue.nullable(), nextMissionId: Id.nullish(),
  issuedLimitsMps: z.array(z.number().nonnegative().nullable()).optional(),
  pendingLimitsMps: z.array(z.number().nonnegative().nullable()).optional(),
})
const LoadPosition = z.string().trim().min(1).nullish().catch(undefined)
const LoadMass = z.number().finite().nonnegative().nullish().catch(undefined)
const TrafficLoad = z.object({
  loadId: z.string().nullish(), loadType: z.string().nullish(),
  loadPosition: LoadPosition, position: LoadPosition, massKg: LoadMass, weightKg: LoadMass,
}).transform(({ loadId, loadType, loadPosition, position, massKg, weightKg }) => ({
  loadId: loadId ?? '', loadType: loadType ?? '',
  loadPosition: loadPosition ?? position ?? undefined, massKg: massKg ?? weightKg ?? undefined,
}))
const Participant = z.object({
  robotId: Id, registrationId: z.string(), mapId: Id.nullable(), assignedMapId: Id.nullable(),
  reconciliation: z.string(), connection: z.string(),
  observationEpoch: Counter.nullish(), headerId: Counter.nullish(), lastStateAt: IsoDateTime.nullable(),
  loadsKnown: z.boolean().optional().catch(undefined), loads: z.array(TrafficLoad).nullish().catch(null),
  recoveryId: Id.optional(), interruptedAt: IsoDateTime.optional(),
})
const Resource = z.object({
  type: z.string(), id: Id, edgeIds: z.array(Id).optional(),
  passageIndex: Counter.optional(), sectionIndex: Counter.optional(),
  passageIndices: z.array(Counter).optional(), from: Id.optional(), to: Id.optional(), direction: z.string().optional(),
})
const Wait = MissionContext.extend({
  waitId: Id, since: IsoDateTime, reasonSince: IsoDateTime, reasonCode: z.string(),
  blockerIds: z.array(Id).nullable(), cyclic: z.boolean(), cycleMembers: z.array(Id).nullable(),
  resource: Resource.nullable(), dependencies: z.array(z.object({
    blockerId: Id.nullable(), reasonCode: z.string(), resources: z.array(Resource), visit: Counter,
  })),
})
const Reservation = z.object({
  reservationId: Id, kind: z.string(), resourceType: z.string(), resourceId: Id.nullable(),
  ownerRegistrationId: Id.nullable(), requesterRegistrationId: Id.nullish(),
  missionId: Id.nullable(), stepIndex: Counter.nullable(), commandId: Id.nullable(),
  direction: z.string().optional(), laneDirection: z.string().optional(),
  resources: z.array(Resource).optional(), edgeIds: z.array(Id).optional(),
  contours: z.array(z.object({
    vertices: z.array(z.tuple([z.number(), z.number()])), paddingM: z.number().nonnegative(),
  })).optional(),
})

export const TrafficSnapshot = ControlMap.extend({
  revision: Counter, planningSequence: Counter.nullable(), dispatchInstanceId: Id.nullable(),
  capturedAt: IsoDateTime, validUntil: IsoDateTime, complete: z.boolean(),
  stations: ControlStations, visitsComplete: z.boolean().optional().catch(false),
  participants: z.array(Participant), routes: z.array(Route), decisions: z.array(Decision),
  waits: z.array(Wait).nullable(), reservations: z.array(Reservation),
})
