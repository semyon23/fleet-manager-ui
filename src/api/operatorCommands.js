import { z } from 'zod'
import { getMockMode, request, withMockDelay } from './client'
import * as mocks from './mocks/operatorCommands.mock'

const Permission = z.object({ allowed: z.boolean(), reasonCode: z.string().nullable() })
const Assessment = z.object({
  robotId: z.string(),
  registrationId: z.string().min(1),
  assessmentId: z.string().min(1),
  recoveryId: z.string().nullish(),
  stage: z.string(),
  fresh: z.boolean(),
  headerId: z.number().nullish(),
  lastStateAt: z.string().nullish(),
  mapId: z.string().nullable(),
  mapInstanceId: z.string().nullable(),
  mapVersion: z.number().int().positive().nullable(),
  actions: z.object({ pause: Permission, resume: Permission, position: Permission }),
})
const Receipt = z.object({
  requestId: z.string().min(1),
  commandId: z.string().min(1),
  robotId: z.string(),
  registrationId: z.string().min(1),
  operation: z.enum(['PAUSE', 'RESUME', 'POSITION']),
  commandStatus: z.enum(['ACCEPTED', 'SENT', 'ACKNOWLEDGED', 'SUCCEEDED', 'FAILED', 'REJECTED', 'UNKNOWN']),
  reason: z.string().nullish(),
  reasonCode: z.string().nullish(),
  actionId: z.string().nullish(),
  acceptedAt: z.string().nullish(),
  sentAt: z.string().nullish(),
  acknowledgedAt: z.string().nullish(),
  completedAt: z.string().nullish(),
}).passthrough()

const RouteAssessment = z.object({
  granted: z.boolean(),
  reason: z.string(),
  reasonCode: z.string().nullish(),
  instanceId: z.string(),
  revision: z.number(),
})
const robotPath = id => '/fms/robots/' + encodeURIComponent(id)

export async function getRecoveryAssessment(id, expectedRegistrationId) {
  if (getMockMode()) return withMockDelay(mocks.getRecoveryAssessment(id, expectedRegistrationId))
  return request('GET', robotPath(id) + '/recovery-assessment', {
    query: { expectedRegistrationId }, schema: Assessment, timeoutMs: 4000,
  })
}

export async function getRouteAssessment(robotId, missionId) {
  if (getMockMode()) return null
  return request('GET', '/fms/routes/recovery-assessment', {
    query: { robotId, missionId }, schema: RouteAssessment, timeoutMs: 4000,
  })
}

export async function sendRobotCommand(id, kind, body, requestId) {
  if (getMockMode()) return withMockDelay(mocks.sendRobotCommand(id, kind, body, requestId))
  return request('POST', robotPath(id) + '/' + kind, {
    body, headers: { 'Idempotency-Key': requestId }, singleAttempt: true, schema: Receipt,
    errorSchema: Receipt.extend({ commandStatus: z.literal('REJECTED') }),
  })
}

export async function getRobotCommand({ requestId, commandId }) {
  if (getMockMode()) return withMockDelay(mocks.getRobotCommand(requestId))
  return commandId ? request('GET', '/fms/commands/' + encodeURIComponent(commandId), { schema: Receipt, timeoutMs: 4000 })
    : request('GET', '/fms/commands', { query: { requestId }, schema: Receipt, timeoutMs: 4000 })
}
