// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, reactive, ref } from 'vue'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { useRobotsStore } from '../../src/stores/robots'
import { useMapsStore } from '../../src/stores/maps'
import * as api from '../../src/api/robots'
import { getMap, getMapApplication } from '../../src/api/maps'
import { getRecoveryAssessment, sendRobotCommand } from '../../src/api/operatorCommands'
import { createMission } from '../../src/api/missions'
import Configuration from '../../src/components/robots/RobotConfiguration.vue'
import Placement from '../../src/components/PlaceRobotDialog.vue'
import Builder from '../../src/components/missions/MissionBuilder.vue'

vi.mock('naive-ui', () => ({ useMessage: () => ({ warning: vi.fn(), success: vi.fn() }) }))
vi.mock('../../src/api/robots', () => ({
  updateRobot: vi.fn(), deleteRobot: vi.fn(), getRobot: vi.fn(), listRobots: vi.fn(),
}))
vi.mock('../../src/api/maps', () => ({ getMap: vi.fn(), getMapApplication: vi.fn() }))
vi.mock('../../src/api/operatorCommands', () => ({ getRecoveryAssessment: vi.fn(), sendRobotCommand: vi.fn() }))
vi.mock('../../src/api/missions', () => ({ createMission: vi.fn() }))
vi.mock('../../src/composables/useBackendHealth', () => ({
  useBackendHealth: () => ({ robotMapAssignment: ref(true), registrationAvailable: ref(true) }),
}))
vi.mock('../../src/composables/useRobotMqtt', () => ({ useRobotMqtt: () => ({ topicPrefix: () => 'test' }) }))

const map = {
  id: 'M', version: 1, width: 15, height: 15, meta: { resolution: 0.1, origin: [0, 0] },
  waypoints: [{ id: 'P', u: 1, v: 2 }], edges: [], stations: [], zones: [],
}
const robot = {
  id: 'R', name: 'Initial', registrationId: 'original', createdAt: '2026-01-01T10:00:00Z',
  manufacturer: 'K', serialNumber: '1', assignedMapId: 'M', mapId: 'M',
  lifecycle: 'ACTIVE', connection: 'ONLINE', labels: {},
}
let app, pinia, fleet, props

// Use the real Vue lifecycle, stores and dialog handlers without a portal or browser animation.
async function open(component) {
  let state
  app = createApp({
    setup() {
      state = component.setup(props, { emit: vi.fn(), expose: vi.fn() })
      return () => null
    },
  })
  app.use(pinia)
  app.mount(document.createElement('div'))
  await nextTick()
  await nextTick()
  return state
}

function poll(patch = {}) {
  const record = { ...robot, lastStateAt: new Date().toISOString(), ...patch }
  fleet.mergeRobots([record])
  props.robot = fleet.byId.get(robot.id)
  api.getRobot.mockResolvedValue(record)
  api.listRobots.mockResolvedValue([record])
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  pinia = createPinia()
  setActivePinia(pinia)
  fleet = useRobotsStore()
  props = reactive({})
  poll()
  props.assessment = {
    assessmentId: 'original-assessment', robotId: robot.id, registrationId: robot.registrationId, fresh: true,
    mapId: map.id, mapVersion: map.version, mapInstanceId: null,
    actions: { position: { allowed: true } },
  }
  const maps = useMapsStore()
  maps.maps = [map]
  maps.load = vi.fn()
  getMap.mockResolvedValue(map)
  getRecoveryAssessment.mockImplementation(async () => props.assessment)
  sendRobotCommand.mockImplementation(async (id, kind, body, requestId) => ({
    robotId: id, operation: kind.toUpperCase(), registrationId: body.expectedRegistrationId,
    requestId, commandId: 'op-' + requestId, commandStatus: 'SUCCEEDED',
  }))
})
afterEach(() => {
  app?.unmount()
  disposePinia(pinia)
  vi.resetAllMocks()
})

it('retains edits across a poll but blocks save and delete for a replacement', async () => {
  const dialog = await open(Configuration)
  dialog.name.value = 'Edited'
  poll({ name: 'Refreshed' })
  expect(dialog.name.value).toBe('Edited')
  poll({ registrationId: 'replacement' })
  await dialog.save()
  await dialog.remove()
  expect(api.updateRobot).not.toHaveBeenCalled()
  expect(api.deleteRobot).not.toHaveBeenCalled()
})

it.each(['save', 'remove'])('checks the server and current fleet before %s', async action => {
  const dialog = await open(Configuration)
  dialog.name.value = 'Edited'
  api.getRobot.mockRejectedValueOnce({ code: 'TIMEOUT' })
  await dialog[action]()
  expect(dialog.error.value).toMatch(/not responding/)

  api.getRobot.mockResolvedValueOnce({ ...robot, registrationId: 'replacement' })
  await dialog[action]()
  expect(api.getRobot).toHaveBeenCalledTimes(2)
  expect(api.updateRobot).not.toHaveBeenCalled()
  expect(api.deleteRobot).not.toHaveBeenCalled()
})

it.each(['save', 'remove'])('blocks %s if a poll replaces the robot during verification', async action => {
  const dialog = await open(Configuration)
  dialog.name.value = 'Edited'
  api.getRobot.mockImplementationOnce(async () => {
    poll({ registrationId: 'replacement' })
    return robot
  })
  await dialog[action]()
  expect(api.getRobot).toHaveBeenCalledWith(robot.id)
  expect(api.updateRobot).not.toHaveBeenCalled()
  expect(api.deleteRobot).not.toHaveBeenCalled()
})

it.each([
  ['changed assignment', { assignedMapId: 'Other' }],
  ['new mission', { mission: 'M1' }],
  ['moving robot', { driving: true }],
  ['busy robot', { availability: { state: 'BUSY' } }],
])('does not reassign the map after a %s in the latest GET', async (_, patch) => {
  useMapsStore().maps.push({ ...map, id: 'B' })
  const dialog = await open(Configuration)
  dialog.assignedMapId.value = 'B'
  api.getRobot.mockResolvedValueOnce({ ...robot, ...patch })
  await dialog.save()
  expect(api.getRobot).toHaveBeenCalledOnce()
  expect(api.updateRobot).not.toHaveBeenCalled()
  expect(dialog.error.value).toBeTruthy()
})

it('rechecks assignment in the fleet after a successful GET', async () => {
  useMapsStore().maps.push({ ...map, id: 'B' })
  const dialog = await open(Configuration)
  dialog.assignedMapId.value = 'B'
  api.getRobot.mockImplementationOnce(async () => {
    poll({ assignedMapId: 'Other' })
    return robot
  })
  await dialog.save()
  expect(api.updateRobot).not.toHaveBeenCalled()
  expect(dialog.error.value).toMatch(/Assignment changed/)
})

it('does not repeat a delete refused by Control', async () => {
  api.deleteRobot.mockRejectedValueOnce({ status: 409, code: 'ROBOT_BUSY', message: 'Robot busy' })
  const dialog = await open(Configuration)
  await dialog.remove()
  expect(api.deleteRobot).toHaveBeenCalledTimes(1)
  expect(api.deleteRobot).toHaveBeenCalledWith('R', 'original')
  expect(dialog.error.value).toBe('Robot busy')
})

it('keeps the original patch and requires separate consent after a changed warning', async () => {
  useMapsStore().maps.push({ ...map, id: 'B' })
  const first = { robotId: 'R', registrationId: 'original', configRevision: 4, from: 'M', to: 'B', missionIds: ['m-1'], count: 1 }
  const next = { ...first, missionIds: ['m-1', 'm-2'], count: 2 }
  api.updateRobot.mockRejectedValueOnce({ status: 409, code: 'CONFIRMATION_REQUIRED', details: first })
    .mockRejectedValueOnce({ status: 409, code: 'CONFIRMATION_REQUIRED', details: next })
    .mockResolvedValueOnce({ ...robot, name: 'Edited', assignedMapId: 'B', configRevision: 5 })
  const dialog = await open(Configuration)
  dialog.assignedMapId.value = 'B'
  dialog.name.value = 'Edited'
  await dialog.save()
  expect(fleet.byId.get('R').assignedMapId).toBe('M')
  expect(dialog.warning.value.details).toEqual(first)
  await dialog.confirmAssignment()
  expect(api.updateRobot).toHaveBeenNthCalledWith(2, 'R', { assignedMapId: 'B', name: 'Edited', confirmMapChange: first }, 'original')
  expect(dialog.warning.value.details).toEqual(next)
  expect(fleet.byId.get('R').assignedMapId).toBe('M')
  await dialog.confirmAssignment()
  expect(api.updateRobot).toHaveBeenNthCalledWith(3, 'R', { assignedMapId: 'B', name: 'Edited', confirmMapChange: next }, 'original')
  expect(fleet.byId.get('R')).toMatchObject({ assignedMapId: 'B', mapId: 'M', configRevision: 5 })
})

it.each(['save', 'remove'])('ignores a late %s result after a registration change', async action => {
  const dialog = await open(Configuration)
  const method = action === 'save' ? api.updateRobot : api.deleteRobot
  dialog.name.value = 'Edited'
  method.mockImplementation(async () => {
    poll({ registrationId: 'replacement', name: 'Current' })
    return { ...robot, name: 'Edited' }
  })
  await dialog[action]()
  expect(method).toHaveBeenCalledOnce()
  expect(fleet.byId.get('R')).toMatchObject({ registrationId: 'replacement', name: 'Current' })
})

it('cancels a placement if the robot changes while the map is read', async () => {
  const dialog = await open(Placement)
  dialog.choose('P')
  getMap.mockImplementation(async () => {
    poll({ registrationId: 'replacement' })
    return map
  })
  await dialog.submit()
  expect(sendRobotCommand).not.toHaveBeenCalled()
})

async function reviewMission(robotId = null) {
  const dialog = await open(Builder)
  dialog.form.requestedRobotId = robotId
  dialog.form.steps[0].nodeId = 'P'
  dialog.review()
  expect(dialog.reviewing.value).toBe(true)
  return dialog
}

it('requires a new review if the explicitly selected robot was replaced', async () => {
  const dialog = await reviewMission('R')
  poll({ registrationId: 'replacement' })
  await dialog.submit()
  expect(createMission).not.toHaveBeenCalled()
})

it('preserves the reviewed identity across a reload after a lost response', async () => {
  const dialog = await reviewMission('R')
  createMission.mockRejectedValue(new Error('Lost response'))
  await dialog.submit()
  expect(createMission).toHaveBeenCalledOnce()
  app.unmount()
  poll({ registrationId: 'replacement' })
  const restored = await open(Builder)
  await restored.submit()
  expect(createMission).toHaveBeenCalledOnce()
})

it.each([
  ['unchanged', {}, {}, 1],
  ['new instance', { mapInstanceId: 'old' }, { mapInstanceId: 'new' }, 0],
  ['new creation date', { createdAt: '2026-01-01' }, { createdAt: '2026-02-01' }, 0],
  ['changed origin', {}, { meta: { resolution: 0.1, origin: [1, 0] } }, 0],
  ['moved target', {}, { waypoints: [{ id: 'P', u: 3, v: 2 }] }, 0],
])('checks map and target before placement and automatic assignment — %s', async (_, original, update, calls) => {
  const initial = { ...map, ...original }
  getMap.mockResolvedValue(initial)
  props.assessment.mapInstanceId = initial.mapInstanceId ?? null
  getMapApplication.mockResolvedValue({ mapId: initial.id, mapInstanceId: initial.mapInstanceId,
    savedVersion: initial.version, activeVersion: initial.version, activeRevision: 1,
    network: { version: initial.version, revision: 1 }, applicationStatus: 'ACTIVE', inputsAvailable: true })
  const placement = await open(Placement)
  placement.choose('P')
  getMap.mockResolvedValue({ ...initial, ...update })
  await placement.submit()
  await nextTick()
  await nextTick()
  expect(sendRobotCommand).toHaveBeenCalledTimes(calls)
  app.unmount()

  getMap.mockResolvedValue(initial)
  const mission = await reviewMission()
  getMap.mockResolvedValue({ ...initial, ...update })
  await mission.submit()
  expect(createMission).toHaveBeenCalledTimes(calls)
})
