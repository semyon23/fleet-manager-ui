// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getMapApplication, updateMap, deleteMap } from '../../src/api/maps'
import { getRobotFactsheet, updateRobot, deleteRobot } from '../../src/api/robots'
import { sendRobotCommand, getRobotCommand } from '../../src/api/operatorCommands'
import { RobotV2, toViewRobot } from '../../src/api/schemas'
import { networkForMap, unsupportedMapRules } from '../../src/lib/mapApplication'
import { commandScope } from '../../src/storage/robotCommands'

const now = '2027-01-01T10:00:00Z'
const robot = {
  id: 'R', name: 'R', manufacturer: 'KTC', serialNumber: '1', lifecycle: 'ACTIVE',
  registrationId: 'reg-2', configRevision: 7, assignedMapId: 'A', createdAt: now, updatedAt: now, status: null, availability: null,
}
const map = {
  id: 'A/B', name: 'Hall', version: 8, mapInstanceId: 'hall-2',
  width: 10, height: 10, meta: { resolution: 0.01, origin: [0, 0] },
  waypoints: [], edges: [],
}
const application = {
  mapId: map.id, mapInstanceId: map.mapInstanceId, savedVersion: map.version,
  activeVersion: 8, activeRevision: 4, applicationStatus: 'ACTIVE', inputsAvailable: true,
  validation: { version: 8, status: 'PASSED', issues: [] }, network: { version: 8, revision: 4 },
  robotConfirmationSupported: false,
}
const reply = (data, status = 200) => new Response(data == null ? null : JSON.stringify(data), { status })

beforeEach(() => {
  window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false }
  localStorage.clear()
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => {
  delete window.__FLEET_CONFIG__
  vi.unstubAllGlobals()
})

it('guards PATCH and DELETE by registration and reads the accepted deletion body', async () => {
  fetch.mockResolvedValueOnce(reply(robot)).mockResolvedValueOnce(reply({ ...robot, lifecycle: 'PENDING_DELETE' }, 202))
  await updateRobot('R', { name: 'New' }, robot.registrationId)
  expect(fetch.mock.calls[0][0]).toBe('/api/fms/robots/R?expectedRegistrationId=reg-2')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ name: 'New' })
  expect(await deleteRobot('R', robot.registrationId)).toMatchObject({ registrationId: 'reg-2', lifecycle: 'PENDING_DELETE' })
  expect(fetch.mock.calls[1][0]).toBe('/api/fms/robots/R?expectedRegistrationId=reg-2')
  await expect(updateRobot('R', { assignedMapId: null }, robot.registrationId)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  await expect(deleteRobot('R', null)).rejects.toMatchObject({ code: 'REGISTRATION_UNVERIFIED' })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('discovers and suppresses State from an earlier registration', () => {
  const parsed = RobotV2.parse({ ...robot, status: {
    registrationId: 'reg-1', connection: 'ONLINE', operatingMode: 'AUTOMATIC',
    pose: { mapId: 'Y', x: 1, y: 1, theta: 0 }, localized: true,
    lastNodeId: 'N1', driving: false, paused: true, missionId: 'M1',
    safety: { emergencyStop: 'NONE', fieldViolation: false }, factsheetReceivedAt: now, lastStateAt: now,
  } })
  expect(toViewRobot(parsed)).toMatchObject({
    configRevision: 7, mapId: null, assignedMapId: 'A', paused: false, mission: null,
    statePose: null, lastStateAt: null, factsheetReceivedAt: null,
  })
})

it('checks passport headers before reading the body and permits an unverified legacy response', async () => {
  const modern = { ...robot, factsheetRevision: '18446744073709551615' }
  const payload = { manufacturer: 'KTC', serialNumber: '1', typeSpecification: { maximumLoadMass: 0 } }
  const passport = (registration, revision) => new Response(JSON.stringify(payload), {
    headers: { 'X-Registration-Id': registration, 'X-Factsheet-Revision': revision },
  })
  const wrong = passport('reg-1', modern.factsheetRevision)
  const decode = vi.spyOn(wrong, 'json')
  fetch.mockResolvedValueOnce(wrong).mockResolvedValueOnce(passport('reg-2', '18446744073709551614'))
    .mockResolvedValueOnce(reply(payload)).mockResolvedValueOnce(passport('reg-2', modern.factsheetRevision))
    .mockResolvedValueOnce(reply(payload)).mockResolvedValueOnce(reply(null, 404))
  for (let i = 0; i < 3; i++) await expect(getRobotFactsheet(modern)).rejects.toMatchObject({ code: 'FACTSHEET_CHANGED' })
  expect(decode).not.toHaveBeenCalled()
  await expect(getRobotFactsheet(modern)).resolves.toMatchObject({ data: payload, metadata: { verified: true } })
  await expect(getRobotFactsheet(robot)).resolves.toMatchObject({ data: payload, metadata: { verified: false } })
  await expect(getRobotFactsheet(modern)).rejects.toMatchObject({ status: 404 })
})

it('binds application and map writes to the reviewed document', async () => {
  fetch.mockResolvedValueOnce(reply(application)).mockResolvedValueOnce(reply({ ...map, version: 9 }))
    .mockResolvedValueOnce(reply(null, 204))
  const applied = await getMapApplication(map)
  expect(fetch.mock.calls[0][0]).toBe('/api/fms/maps/A%2FB/application?version=8&expectedMapInstanceId=hall-2')
  expect(networkForMap(map, applied)).toEqual(expect.objectContaining({ version: 8, revision: 4 }))
  expect(networkForMap({ ...map, mapInstanceId: 'new' }, applied)).toBeNull()
  expect(networkForMap(map, { ...applied, applicationStatus: 'PENDING' })).toBeNull()
  await updateMap(map.id, { version: map.version, mapInstanceId: map.mapInstanceId })
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ version: 8, mapInstanceId: 'hall-2' })
  expect(await deleteMap(map.id, map)).toBeNull()
  expect(fetch.mock.calls[2][0]).toBe('/api/fms/maps/A%2FB?expectedMapInstanceId=hall-2&expectedMapVersion=8')
})

it('reports unsupported zones and preserves their document data', () => {
  const draft = { ...map, zones: [{ id: 'z3', type: 'DIRECTED' }], sections: [{ id: 's1' }] }
  const rules = { zoneTypes: ['BLOCKED', 'SPEED_LIMIT'], manualSections: false }
  expect(unsupportedMapRules(draft, rules)).toEqual(['Unsupported zones · z3 (DIRECTED)', 'Manual sections are unsupported.'])
  expect(draft.zones).toEqual([{ id: 'z3', type: 'DIRECTED' }])
})

it('scopes command recovery to the API address and tolerates a broken address', () => {
  expect(commandScope('/api', false)).toBe(commandScope(window.location.origin + '/api/', false))
  expect(commandScope('/api', true)).not.toBe(commandScope('/api', false))
  expect(commandScope('http://[', false)).toBeNull()
})

it('reads 202 and 200 command receipts and preserves a rejected 409 receipt', async () => {
  const sent = { requestId: 'req-1', commandId: 'op-1', robotId: 'R', registrationId: 'reg-2', operation: 'PAUSE', commandStatus: 'SENT' }
  const rejected = { ...sent, commandStatus: 'REJECTED', code: 'INVALID_STATE', message: 'Robot unavailable' }
  fetch.mockResolvedValueOnce(reply(sent, 202)).mockResolvedValueOnce(reply(sent, 200)).mockResolvedValueOnce(reply(rejected, 409))
  const body = { expectedRegistrationId: 'reg-2', expectedAssessmentId: 'assessment' }
  expect(await sendRobotCommand('R', 'pause', body, 'req-1')).toEqual(sent)
  expect(fetch.mock.calls[0][1].headers['Idempotency-Key']).toBe('req-1')
  expect(await getRobotCommand({ requestId: 'req-1' })).toEqual(sent)
  expect(fetch.mock.calls[1][0]).toBe('/api/fms/commands?requestId=req-1')
  await expect(sendRobotCommand('R', 'pause', body, 'req-1')).rejects.toMatchObject({
    code: 'INVALID_STATE', result: { commandId: 'op-1', commandStatus: 'REJECTED' },
  })
  expect(fetch).toHaveBeenCalledTimes(3)
})
