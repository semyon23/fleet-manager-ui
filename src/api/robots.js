import { ApiError, request, getMockMode, withMockDelay } from './client'
import { RegisterRobotRequest, RobotV2, RobotV2List, toViewRobot } from './schemas'
import { RobotFactsheet } from './factsheet'
import * as mocks from './mocks/robots.mock'

/**
 * Robots API — контракт v2, раздел 5.2. Шлюз разводит запросы: GET — в базу fms, остальное — в control.
 * - GET    /fms/robots                  → Robot[]
 * - GET    /fms/robots/:id              → Robot
 * - POST   /fms/robots                  `assignedMapId` is required.
 * - PATCH  /fms/robots/:id              Edit the registration selected by the operator.
 * - DELETE /fms/robots/:id              Returns the registration marked PENDING_DELETE.
 *
 * Наружу отдаём внутреннего робота (toViewRobot), а не ответ как есть.
 */

const path = (id) => `/fms/robots/${encodeURIComponent(id)}`

function registrationQuery(expectedRegistrationId) {
  if (!expectedRegistrationId) {
    throw new ApiError(409, 'REGISTRATION_UNVERIFIED', 'Reload the robot to verify its registration.')
  }
  return { expectedRegistrationId }
}

export async function listRobots() {
  if (getMockMode()) return withMockDelay(mocks.listRobots().map(toViewRobot))
  const robots = await request('GET', '/fms/robots', { schema: RobotV2List })
  return robots.map(toViewRobot)
}

export async function getRobot(id) {
  if (getMockMode()) return withMockDelay(toViewRobot(mocks.getRobot(id)))
  const robot = await request('GET', path(id), { schema: RobotV2 })
  if (robot.id !== id) throw new ApiError(409, 'REGISTRATION_CHANGED', 'FMS returned a different robot.')
  return toViewRobot(robot)
}

function factsheetHeaders(robot, headers) {
  const registration = headers.get('X-Registration-Id')
  const revision = headers.get('X-Factsheet-Revision')
  if ((robot.registrationId && registration && registration !== robot.registrationId) ||
      (robot.factsheetRevision && (!robot.registrationId || registration !== robot.registrationId || revision !== robot.factsheetRevision))) {
    throw new ApiError(409, 'FACTSHEET_CHANGED', 'Factsheet registration or revision changed. Refresh robot data.')
  }
  return { verified: !!robot.factsheetRevision }
}

export async function getRobotFactsheet(robot) {
  if (getMockMode()) return withMockDelay({
    data: RobotFactsheet.parse(mocks.getRobotFactsheet(robot.id)), metadata: { verified: false },
  })
  return request('GET', `${path(robot.id)}/factsheet`, {
    schema: RobotFactsheet, readHeaders: headers => factsheetHeaders(robot, headers),
  })
}

export async function registerRobot({ id, name, manufacturer, serialNumber, labels, assignedMapId }) {
  const body = RegisterRobotRequest.parse({ id, name: name || undefined, manufacturer, serialNumber, labels, assignedMapId })
  if (getMockMode()) return withMockDelay(toViewRobot(mocks.registerRobot(body)))
  return toViewRobot(await request('POST', '/fms/robots', { body, schema: RobotV2 }))
}

export async function updateRobot(id, { name, labels, assignedMapId, confirmMapChange }, expectedRegistrationId) {
  if (assignedMapId !== undefined && !assignedMapId) {
    throw new ApiError(400, 'INVALID_INPUT', 'Select a working map.')
  }
  const body = { name, labels, assignedMapId, confirmMapChange }
  const query = registrationQuery(expectedRegistrationId)
  if (getMockMode()) return withMockDelay(toViewRobot(mocks.updateRobot(id, body, expectedRegistrationId)))
  return toViewRobot(await request('PATCH', path(id), { body, query, schema: RobotV2 }))
}

export async function deleteRobot(id, expectedRegistrationId) {
  const query = registrationQuery(expectedRegistrationId)
  if (getMockMode()) return withMockDelay(toViewRobot(mocks.deleteRobot(id, false, expectedRegistrationId)))
  return toViewRobot(await request('DELETE', path(id), { query, schema: RobotV2 }))
}
