// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { ApiError } from '../../src/api/client'
import { getRecoveryAssessment, getRobotCommand, sendRobotCommand } from '../../src/api/operatorCommands'
import { listRobots } from '../../src/api/robots'
import { useRobotCommands } from '../../src/stores/robotCommands'
import { useRobotsStore } from '../../src/stores/robots'

vi.mock('../../src/api/operatorCommands', () => ({
  getRecoveryAssessment: vi.fn(), getRobotCommand: vi.fn(), sendRobotCommand: vi.fn(),
}))
vi.mock('../../src/api/robots', () => ({ listRobots: vi.fn() }))

const time = Date.parse('2027-01-01T10:00:00Z')
const at = offset => new Date(time + offset).toISOString()
const robot = (patch = {}) => ({
  id: 'R1', registrationId: 'reg-1', manufacturer: 'KTC', serialNumber: '01', createdAt: at(-5000),
  lifecycle: 'ACTIVE', assignedMapId: 'WH', mapId: 'WH', connection: 'ONLINE', paused: false, lastStateAt: at(-1000), ...patch,
})
const permitted = { allowed: true, reasonCode: null }
const assessment = (r = robot(), patch = {}) => ({
  robotId: r.id, registrationId: r.registrationId, assessmentId: 'control/reg-1/hall-8/recovery',
  fresh: true, stage: 'READY', mapId: 'WH', mapVersion: 8, mapInstanceId: 'floor-1',
  actions: { pause: permitted, resume: permitted, position: permitted }, ...patch,
})
const target = {
  command: { mapId: 'WH', nodeId: 'P1', theta: 1.5 }, expected: { x: 2, y: 3, theta: 1.5 }, mapVersion: 8, mapInstanceId: 'floor-1',
}
const receipt = (entry, commandStatus, patch = {}) => ({
  robotId: entry.id, registrationId: entry.registrationId, operation: entry.kind.toUpperCase(),
  requestId: entry.requestId, commandId: 'op-' + entry.requestId, commandStatus, ...patch,
})

let pinia, fleet, commands

function start(robots = [robot()]) {
  pinia = createPinia()
  setActivePinia(pinia)
  fleet = useRobotsStore()
  fleet.mergeRobots(robots)
  commands = useRobotCommands()
}

async function flush() { await vi.advanceTimersByTimeAsync(1) }

async function poll(...robots) {
  listRobots.mockResolvedValue(robots)
  await fleet.pollOnce()
  await nextTick()
}

function send(kind, destination, selected = robot()) {
  return commands.send(selected, kind, destination, assessment(selected))
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
  vi.setSystemTime(time)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  getRecoveryAssessment.mockImplementation(async (id, registrationId) => assessment({ id, registrationId }))
  sendRobotCommand.mockImplementation(async (id, kind, body, requestId) =>
    receipt({ id, kind, registrationId: body.expectedRegistrationId, requestId }, 'SENT'))
  getRobotCommand.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Unknown command'))
  listRobots.mockResolvedValue([robot()])
  start()
})
afterEach(async () => {
  await vi.dynamicImportSettled()
  disposePinia(pinia)
  vi.resetAllMocks()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Operator command receipts', () => {
  it('creates one durable key and sends assessment, registration and map preconditions', async () => {
    const entry = send('position', target)
    expect(entry.phase).toBe('checking')
    expect(send('position', target)).toBeNull()
    await flush()
    expect(entry.requestId).toMatch(/^[a-f0-9-]{36}$/)
    expect(sendRobotCommand).toHaveBeenCalledExactlyOnceWith('R1', 'position', {
      expectedRegistrationId: 'reg-1', expectedAssessmentId: assessment().assessmentId,
      mapId: 'WH', nodeId: 'P1', theta: 1.5, expectedMapVersion: 8, expectedMapInstanceId: 'floor-1',
    }, entry.requestId)
    expect(entry.commandId).toBe('op-' + entry.requestId)
    expect(entry.phase).toBe('waiting')
  })

  it('rechecks the reviewed assessment and refuses a changed map or registration before POST', async () => {
    getRecoveryAssessment.mockResolvedValueOnce(assessment(robot(), { mapVersion: 9 }))
    const entry = send('position', target)
    await flush()
    expect(entry.phase).toBe('rejected')
    expect(entry.message).toMatch(/map changed/)
    getRecoveryAssessment.mockResolvedValueOnce(assessment(robot({ registrationId: 'replacement' })))
    expect(send('pause')).toBeTruthy()
    await flush()
    expect(sendRobotCommand).not.toHaveBeenCalled()
  })

  it('requires server permission, fresh State, and a matching registration', () => {
    const denied = assessment(robot(), { fresh: false, stage: 'AWAITING_STATE' })
    expect(commands.send(robot(), 'pause', null, denied)).toBeNull()
    expect(commands.send(robot(), 'pause', null, assessment(robot({ registrationId: 'other' })))).toBeNull()
    expect(send('pause', null, robot({ registrationId: null }))).toBeNull()
    expect(sendRobotCommand).not.toHaveBeenCalled()
  })

  it('does not confirm execution from a matching State or an ACK', async () => {
    const entry = send('pause')
    await flush()
    await flush()
    await poll(robot({ paused: true, lastStateAt: at(2) }))
    expect(fleet.lastPollError).toBeNull()
    expect(fleet.pollApplied).toBeGreaterThan(entry.afterPoll)
    expect(Date.parse(fleet.byId.get('R1').lastStateAt)).toBeGreaterThan(entry.sentAt)
    expect(entry.observation).toBe('Robot reports paused')
    expect(entry.phase).toBe('waiting')
    getRobotCommand.mockResolvedValueOnce(receipt(entry, 'ACKNOWLEDGED', { actionId: 'a1' }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(entry.receipt.commandStatus).toBe('ACKNOWLEDGED')
    expect(commands.blocked(robot(), 'resume')).toBe(true)
    getRobotCommand.mockResolvedValueOnce(receipt(entry, 'SUCCEEDED', { actionId: 'a1' }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(entry.phase).toBe('succeeded')
    expect(entry.receipt.actionId).toBe('a1')
    expect(commands.blocked(robot(), 'resume')).toBe(false)
  })

  it('treats a successful first response and a rejected receipt as terminal', async () => {
    sendRobotCommand.mockImplementationOnce(async (id, kind, body, requestId) =>
      receipt({ id, kind, registrationId: body.expectedRegistrationId, requestId }, 'SUCCEEDED'))
    const entry = send('pause')
    await flush()
    expect(entry.phase).toBe('succeeded')
    sendRobotCommand.mockImplementationOnce(async (id, kind, body, requestId) => {
      const result = receipt({ id, kind, registrationId: body.expectedRegistrationId, requestId }, 'REJECTED')
      throw new ApiError(409, 'INVALID_STATE', 'Robot unavailable', undefined, result)
    })
    const rejected = send('pause')
    await flush()
    expect(rejected.phase).toBe('rejected')
    expect(rejected.commandId).toContain(rejected.requestId)
    await vi.advanceTimersByTimeAsync(5000)
    expect(getRobotCommand).not.toHaveBeenCalled()
  })

  it('restores a lost response by the same key across reload, including a temporary 404', async () => {
    sendRobotCommand.mockRejectedValueOnce(new ApiError(0, 'TIMEOUT', 'Lost response'))
    const entry = send('position', target)
    await flush()
    expect(entry.phase).toBe('unknown')
    const key = entry.requestId
    disposePinia(pinia)
    getRobotCommand.mockClear()
    getRobotCommand.mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Still pending'))
    getRobotCommand.mockResolvedValueOnce(receipt(entry, 'SUCCEEDED'))
    start()
    await flush()
    expect(getRobotCommand).toHaveBeenCalledWith(expect.objectContaining({ requestId: key }))
    await vi.advanceTimersByTimeAsync(2100)
    expect(commands.entries.get('R1').phase).toBe('succeeded')
    expect(sendRobotCommand).toHaveBeenCalledOnce()
  })

  it('ignores a mismatched receipt and never attaches an old command to a replacement', async () => {
    const entry = send('pause')
    await flush()
    getRobotCommand.mockResolvedValueOnce(receipt(entry, 'SUCCEEDED', { registrationId: 'other' }))
    await vi.advanceTimersByTimeAsync(2000)
    expect(entry.phase).toBe('unknown')
    expect(entry.receipt.commandStatus).toBe('SENT')
    await poll(robot({ registrationId: 'reg-2' }))
    expect(commands.entries.size).toBe(0)
    disposePinia(pinia)
    start([robot({ registrationId: 'reg-2' })])
    await flush()
    expect(commands.entries.size).toBe(0)
  })

  it('pauses reads in a hidden tab and keeps an unknown outcome after the deadline', async () => {
    const entry = send('pause')
    await flush()
    const hidden = Object.getOwnPropertyDescriptor(document, 'hidden').get
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(61_000)
    expect(getRobotCommand).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await flush()
    expect(entry.phase).toBe('unknown')
    expect(entry.nextRead).toBeNull()
    expect(sendRobotCommand).toHaveBeenCalledOnce()
    getRobotCommand.mockResolvedValueOnce(receipt(entry, 'FAILED', { reasonCode: 'ACTION_FAILED' }))
    commands.readAgain('R1')
    await flush()
    expect(entry.phase).toBe('failed')
  })
})
