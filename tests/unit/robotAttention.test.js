import { describe, expect, it, vi } from 'vitest'
import { reactive, ref } from 'vue'
import { useLiveAttention } from '../../src/composables/useLiveAttention'
import { attentionReason, sortByAttention } from '../../src/lib/robotAttention'
import { summarizeActiveAlarms } from '../../src/lib/liveAlarms'

const robot = {
  id: 'R1', registrationId: 'reg1', mapId: 'A', connection: 'ONLINE',
  lastStateAt: '2026-12-30T06:00:00Z', localized: true,
}
const paused = { id: 'M1', robotId: robot.id, state: 'PAUSED', mapId: 'A' }
const stopped = { safety: { emergencyStop: 'REMOTE' } }
const critical = { id: 'a1', active: true, robotId: 'R1', registrationId: 'reg1', severity: 'CRITICAL', code: 'ROBOT_ERROR' }

describe('Live Map attention priority', () => {
  it.each([
    [stopped, 'Emergency stop'],
    [{ availability: { state: 'ERROR', reasons: [{ code: 'EMERGENCY_STOP' }] } }, 'Emergency stop'],
    [{ errors: [{ level: 'FATAL' }], driving: true }, 'Critical error'],
    [{ availability: { state: 'ERROR' } }, 'Critical error'],
    [{ safety: { fieldViolation: true } }, 'Protective field'],
    [{ localized: false }, 'Localization lost'],
    [{ connection: 'CONNECTION_BROKEN' }, 'Connection lost'],
    [{ availability: { state: 'OFFLINE' } }, 'Connection lost'],
    [{ connection: 'STALE', availability: { state: 'OFFLINE' } }, 'Stale telemetry'],
    [{ mission: 'M1', paused: true }, 'Robot paused'],
    [{ mission: 'M1', availability: { state: 'PAUSED' } }, 'Robot paused'],
  ])('uses the confirmed state %o', (state, label) => {
    expect(attentionReason({ ...robot, ...state })?.label).toBe(label)
  })

  it.each([
    { charging: true }, { paused: true }, { availability: { state: 'IDLE' } },
    { errors: [{ level: 'WARNING' }, { level: 'URGENT' }] },
    { connection: 'HIBERNATING', availability: { state: 'OFFLINE' } },
    { connection: 'UNKNOWN', lastStateAt: null, availability: { state: 'OFFLINE' } },
    { lastStateAt: null, localized: false },
    { availability: { state: 'OFFLINE', reasons: [{ code: 'DISPATCH_UNAVAILABLE' }] } },
  ])('does not infer an incident from %o', state => {
    expect(attentionReason({ ...robot, ...state })).toBeNull()
  })

  it('only accepts a paused mission on the same robot and map', () => {
    const assigned = { ...robot, mission: 'M1' }
    expect(attentionReason(assigned, { mission: paused }).label).toBe('Mission paused')
    for (const change of [{ id: 'M2' }, { mapId: 'B' }, { robotId: 'R2' }, { state: 'RUNNING' }]) {
      expect(attentionReason(assigned, { mission: { ...paused, ...change } })).toBeNull()
    }
  })

  it('suppresses old State fields but keeps independent active alarms', () => {
    const stale = { ...robot, ...stopped, localized: false, paused: true }
    expect(attentionReason(stale, { stale: true }).label).toBe('Stale telemetry')
    expect(attentionReason(stale, { stale: true, alarms: [critical] })).toMatchObject({
      label: 'Critical error', alarmId: 'a1',
    })
  })

  it('selects the most urgent issue and links only the matching alarm', () => {
    const unit = { ...robot, ...stopped, errors: [{ level: 'FATAL' }] }
    const unrelated = attentionReason(unit, { alarms: [critical] })
    expect(unrelated.label).toBe('Emergency stop')
    expect(unrelated.alarmId).toBeUndefined()
    const stop = { ...critical, id: 'a2', code: 'EMERGENCY_STOP' }
    expect(attentionReason(unit, { alarms: [critical, stop] }).alarmId).toBe('a2')
    const offline = { ...critical, code: 'ROBOT_OFFLINE', severity: 'ERROR' }
    expect(attentionReason({ ...robot, connection: 'OFFLINE' }, { alarms: [offline] }).alarmId).toBe('a1')
  })

  it('orders by urgency and natural robot ID without changing the original list', () => {
    const fleet = [
      { ...robot, paused: true, mission: 'M1' }, { ...robot, id: 'R3', localized: false },
      { ...robot, id: 'R10', ...stopped }, { ...robot, id: 'R2', ...stopped },
    ]
    const issues = new Map(fleet.map(r => [r.id, attentionReason(r)]))
    expect(sortByAttention(fleet, issues).map(r => r.id)).toEqual(['R2', 'R10', 'R3', 'R1'])
    expect(fleet[0].id).toBe('R1')
  })
})

function setup(unit) {
  const fleet = reactive({ robots: [unit], lastPollError: null })
  const activity = ref('attention')
  const alarms = reactive({ activeByRobot: new Map() })
  const alarmsStale = ref(false)
  const missionFor = vi.fn()
  const attention = useLiveAttention({ activity, fleet, staleStates: ref(new Set()), missionFor, alarms, alarmsStale })
  return { fleet, activity, attention, alarms, alarmsStale, missionFor }
}

describe('Live Map attention snapshots', () => {
  it('does not rescan for MQTT motion or evaluate missions with the filter off', () => {
    const { fleet, attention, activity, missionFor } = setup({ ...robot, mission: 'M1' })
    activity.value = 'all'
    expect(attention.value).toBeNull()
    expect(missionFor).not.toHaveBeenCalled()
    activity.value = 'attention'
    const result = attention.value
    for (let x = 0; x < 100; x++) fleet.robots[0].x = x
    expect(attention.value).toBe(result)
    expect(missionFor).toHaveBeenCalledTimes(1)
  })

  it('only links fresh open alarms from the same registration', () => {
    const { alarms, attention, alarmsStale } = setup(robot)
    const fleet = new Map([[robot.id, robot]])
    alarms.activeByRobot = summarizeActiveAlarms([
      { ...critical, id: 'old', registrationId: 'reg0' }, { ...critical, id: 'cleared', active: false },
    ], fleet)
    expect(attention.value.issues.size).toBe(0)
    alarms.activeByRobot = summarizeActiveAlarms([critical], fleet)
    expect(attention.value.issues.get('R1').alarmId).toBe('a1')
    alarmsStale.value = true
    expect(attention.value.issues.get('R1')).toMatchObject({ lastKnown: true, alarmId: null })
    alarmsStale.value = false
    alarms.activeByRobot = new Map()
    expect(attention.value.issues.size).toBe(0)
  })

  it('keeps the previous issue through filter changes without retaining a mutable robot', () => {
    const { activity, fleet, attention } = setup({ ...robot, ...stopped })
    expect(attention.value.issues.size).toBe(1)
    fleet.lastPollError = 'Network'
    activity.value = 'all'
    expect(attention.value).toBeNull()
    activity.value = 'attention'
    expect(attention.value.issues.get('R1')).toMatchObject({ label: 'Emergency stop', lastKnown: true })
    fleet.robots[0].mapId = 'B'
    expect(attention.value.issues.size).toBe(0)
  })

  it.each([{ registrationId: 'reg2' }, { mapId: 'B' }])('never transfers cached issues after %o', replacement => {
    const { fleet, attention, alarms } = setup(robot)
    alarms.activeByRobot = summarizeActiveAlarms([critical], new Map([[robot.id, robot]]))
    expect(attention.value.issues.size).toBe(1)
    fleet.robots[0] = { ...robot, availability: { state: 'OFFLINE', reasons: [{ code: 'DISPATCH_UNAVAILABLE' }] } }
    expect(attention.value.unavailable).toBe(true)
    expect(attention.value.issues.get('R1')).toMatchObject({ lastKnown: true, alarmId: null })
    Object.assign(fleet.robots[0], replacement)
    expect(attention.value.issues.size).toBe(0)
  })
})
