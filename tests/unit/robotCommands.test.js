// @vitest-environment jsdom
import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { createPinia, setActivePinia, disposePinia } from 'pinia'
import { nextTick } from 'vue'
import { useRobotCommands } from '../../src/stores/robotCommands'
import { useRobotsStore } from '../../src/stores/robots'
import { useMapsStore } from '../../src/stores/maps'
import { pauseRobot, resumeRobot, setPosition, listRobots } from '../../src/api/robots'

vi.mock('../../src/api/robots', () => ({
  pauseRobot: vi.fn(), resumeRobot: vi.fn(), setPosition: vi.fn(), listRobots: vi.fn(),
}))

const time = Date.parse('2026-12-30T12:00:00Z')
const at = offset => new Date(time + offset).toISOString()
const robot = (patch = {}) => ({
  id: 'R1', manufacturer: 'KTC', serialNumber: '01', createdAt: at(-5000), lifecycle: 'ACTIVE',
  assignedMapId: 'WH', mapId: 'WH', connection: 'ONLINE', paused: false, lastStateAt: at(-1000), ...patch,
})
const target = { command: { mapId: 'WH', nodeId: 'P1' }, expected: { x: 2, y: 3 }, mapVersion: 4 }
let pinia, fleet, commands

async function poll(...robots) {
  listRobots.mockResolvedValueOnce(robots)
  await fleet.pollOnce()
  await nextTick()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(time)
  pinia = createPinia()
  setActivePinia(pinia)
  fleet = useRobotsStore()
  fleet.mergeRobots([robot()])
  commands = useRobotCommands()
})
afterEach(() => {
  disposePinia(pinia)
  vi.resetAllMocks()
  vi.useRealTimers()
})

describe('Operator commands', () => {
  it('reserves one request per robot before POST settles and accepts independent commands', async () => {
    let done
    pauseRobot.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
    const r2 = robot({ id: 'R2', serialNumber: '02', paused: true })
    fleet.addRobot(r2)
    const entry = commands.send(robot(), 'pause')
    expect(entry.phase).toBe('sending')
    expect(commands.send(robot(), 'pause')).toBeNull()
    expect(commands.send(robot(), 'position', target)).toBeNull()
    commands.send(r2, 'resume')
    expect(resumeRobot).toHaveBeenCalledWith('R2')
    expect(pauseRobot).toHaveBeenCalledTimes(1)
    expect(setPosition).not.toHaveBeenCalled()
    done()
    await nextTick()
    expect(entry.phase).toBe('waiting')
    await poll(robot({ paused: true, lastStateAt: at(0) }), r2)
    expect(entry.phase).toBe('observed')
    expect(commands.entries.get('R2').phase).toBe('waiting')
    await vi.advanceTimersByTimeAsync(8000)
    expect(commands.entries.has('R1')).toBe(false)
  })

  it('ignores a GET started before the click and earlier, reused or future State timestamps', async () => {
    listRobots.mockResolvedValueOnce([robot({ paused: true, lastStateAt: at(0) })])
    const earlier = fleet.pollOnce()
    const entry = commands.send(robot(), 'pause')
    await earlier
    expect(entry.phase).toBe('waiting')
    for (const offset of [-1000, -50, 3400]) {
      await poll(robot({ paused: true, lastStateAt: at(offset) }))
      expect(entry.phase).toBe('waiting')
    }
    await poll(robot({ lastStateAt: at(0) }))
    await poll(robot({ paused: true, lastStateAt: at(0) }))
    expect(entry.phase).toBe('waiting')
    await poll(robot({ paused: true, lastStateAt: at(1) }))
    expect(entry.phase).toBe('observed')
  })

  it('requires fresh REST State for Resume and Place, while Pause remains available', () => {
    const stale = robot({ lastStateAt: at(-30000) })
    fleet.mergeRobots([stale])
    expect(commands.send(stale, 'position', target)).toBeNull()
    const paused = { ...stale, paused: true }
    fleet.mergeRobots([paused])
    expect(commands.send(paused, 'resume')).toBeNull()
    fleet.mergeRobots([stale])
    expect(commands.send(stale, 'pause').phase).toBe('sending')
  })

  it('waits for the target map to localize an unplaced robot and ignores MQTT coordinates', async () => {
    const unplaced = robot({ mapId: null, localized: false })
    fleet.mergeRobots([unplaced])
    const entry = commands.send(unplaced, 'position', target)
    const here = robot({ localized: true, lastNodeId: 'P1', lastStateAt: at(0), statePose: { mapId: 'WH', x: 2, y: 3, theta: 0 } })
    await poll({ ...here, lastNodeId: 'P2' })
    fleet.applyTelemetry('R1', { mapId: 'WH', x: 2, y: 3, positionInitialized: true })
    await nextTick()
    expect(entry.phase).toBe('waiting')
    await poll({ ...here, lastStateAt: at(1) })
    expect(entry.message).toBe('Localized at P1 · Offset 0.00 m')
    expect(setPosition).toHaveBeenCalledTimes(1)
  })

  it.each([{ mapId: 'WH-2' }, { assignedMapId: 'WH-2' }])('invalidates old context on %j even if it changes back', async patch => {
    const entry = commands.send(robot(), 'pause')
    await poll(robot(patch))
    await poll(robot({ paused: true, lastStateAt: at(0) }))
    expect(entry.phase).toBe('unknown')
    expect(entry.message).toContain('Map changed')
  })

  it('keeps Pause available if the robot starts moving during placement', async () => {
    const entry = commands.send(robot(), 'position', target)
    const moving = robot({ driving: true, lastStateAt: at(0) })
    await poll(moving)
    expect(entry.phase).toBe('unknown')
    expect(commands.send(moving, 'position', target)).toBeNull()
    expect(commands.send(moving, 'pause').phase).toBe('sending')
    expect(pauseRobot).toHaveBeenCalledTimes(1)
  })

  it('does not apply an old placement to a new map version', async () => {
    const entry = commands.send(robot(), 'position', target)
    useMapsStore().maps = [{ id: 'WH', version: 5 }]
    await nextTick()
    expect(entry.phase).toBe('unknown')
  })

  it('keeps a pending command only for the matching registration ID', async () => {
    const original = robot({ registrationId: 'reg-1' })
    await poll(original)
    const entry = commands.send(original, 'pause')
    await poll(original)
    expect(commands.entries.get(original.id)).toBe(entry)
    await poll(robot({ registrationId: 'reg-2' }))
    expect(commands.entries.size).toBe(0)
    expect(commands.send(original, 'pause')).toBeNull()
    expect(pauseRobot).toHaveBeenCalledTimes(1)
  })

  it('ignores a late response for a previous registration with the same id', async () => {
    let done
    pauseRobot.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
    commands.send(robot(), 'pause')
    const replacement = robot({ createdAt: at(-100), paused: true })
    await poll(replacement)
    expect(commands.entries.has('R1')).toBe(false)
    const current = commands.send(replacement, 'resume')
    done()
    await nextTick()
    expect(commands.entries.get('R1')).toBe(current)
    expect(current.message).toContain('Resume sent')
    fleet.removeRobot('R1', fleet.byId.get('R1'))
    await nextTick()
    expect(commands.entries.size).toBe(0)
  })

  it.each(['REST', 'robot'])('does not attribute an observation after %s loss to a previous request', async source => {
    let done
    pauseRobot.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
    const entry = commands.send(robot(), 'pause')
    if (source === 'REST') {
      listRobots.mockRejectedValueOnce(new Error('offline'))
      await fleet.pollOnce()
    } else fleet.applyTelemetry('R1', { connection: 'OFFLINE' })
    await nextTick()
    expect(entry.phase).toBe('unknown')
    commands.dismiss('R1')
    expect(commands.blocked(robot(), 'pause')).toBe(true)
    await poll(robot({ paused: true, lastStateAt: at(0) }))
    done()
    await nextTick()
    expect(entry.phase).toBe('unknown')
    commands.dismiss('R1')
    expect(commands.entries.size).toBe(0)
    expect(pauseRobot).toHaveBeenCalledTimes(1)
  })

  it.each([1, 30])('times out at two fleet intervals, minimum 15 s, without another request (%i s)', async seconds => {
    fleet.pollSeconds = seconds
    const entry = commands.send(robot(), 'pause')
    await vi.advanceTimersByTimeAsync(Math.max(15000, seconds * 2000) - 1)
    expect(entry.phase).toBe('waiting')
    await vi.advanceTimersByTimeAsync(1)
    expect(entry.phase).toBe('unknown')
    expect(commands.send(robot(), 'pause')).toBeNull()
    expect(pauseRobot).toHaveBeenCalledTimes(1)
    expect(listRobots).not.toHaveBeenCalled()
  })
})
