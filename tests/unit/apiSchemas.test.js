import { describe, it, expect } from 'vitest'
import * as S from '../../src/api/schemas'

describe('API schemas — happy path', () => {
  it('LoginResponse parses valid payload', () => {
    const ok = S.LoginResponse.safeParse({
      token: 't', refreshToken: 'r',
      expiresAt: '2026-08-27T11:15:00Z',
      user: { id: 'u1', email: 'a@b.com', name: 'A', role: 'admin' },
    })
    expect(ok.success).toBe(true)
  })

  it('MapEntity accepts minimum fields', () => {
    const ok = S.MapEntity.safeParse({
      id: 'm1', name: 'M', version: 1, width: 100, height: 100,
      meta: { resolution: 0.05, origin: [0, 0, 0] },
    })
    expect(ok.success).toBe(true)
  })

  it('Mission requires createdAt as ISO', () => {
    const bad = S.Mission.safeParse({
      id: 'm-1', name: 'x', mapId: 'm', priority: 'NORMAL', requestedRobotId: null, robotId: null,
      steps: [{ nodeId: 'n1' }], state: 'QUEUED', currentStep: null, stepStates: [], error: null,
      createdAt: 'yesterday', assignedAt: null, startedAt: null, finishedAt: null, updatedAt: 'yesterday',
      createdBy: null,
    })
    expect(bad.success).toBe(false)
  })

  it('Alarm in contract format parses, unknown severity does not', () => {
    const alarm = {
      id: 'al-1', severity: 'ERROR', source: 'ROBOT', code: 'ROBOT_OFFLINE', title: 'Robot offline',
      detail: 'amr-01: connection STALE', robotId: 'amr-01', missionId: null, active: true,
      createdAt: '2026-11-15T10:33:15.008Z', clearedAt: null, acknowledgedAt: null, acknowledgedBy: null,
    }
    expect(S.Alarm.safeParse(alarm).success).toBe(true)
    expect(S.Alarm.safeParse({ ...alarm, severity: 'LOUD' }).success).toBe(false)
  })

  it('Waypoint action blockingType must be enum', () => {
    const bad = S.Waypoint.safeParse({
      id: 'n1', u: 0, v: 0, name: 'n',
      actions: [{ actionId: 'a', actionType: 'pick', blockingType: 'HARDCORE' }],
    })
    expect(bad.success).toBe(false)
  })
})

describe('Robot v2 (контракт, раздел 5.1) → внутренний робот', () => {
  // Как его отдаёт база fms (GET /fms/robots/:id)
  const robot = {
    id: 'amr-01', name: 'AMR 01', manufacturer: 'ktc', serialNumber: 'amr1', labels: { zone: 'A' },
    lifecycle: 'ACTIVE', createdAt: '2026-11-03T19:47:59.396Z', updatedAt: '2026-11-03T19:47:59.396Z',
    status: {
      connection: 'ONLINE', operatingMode: 'AUTOMATIC',
      pose: { x: 12.4, y: 8.2, theta: 1.57, mapId: 'map_1' }, localized: true, lastNodeId: 'n7',
      driving: false, paused: false,
      power: { stateOfCharge: 78.4, charging: false, voltage: 48, range: null },
      safety: { emergencyStop: 'NONE', fieldViolation: false },
      errors: [{ errorType: 'noRoute', level: 'WARNING', description: 'x', hint: '', references: { nodeId: 'n8' } }],
      loads: [], missionId: 'm-102',
      factsheetReceivedAt: '2026-11-03T19:47:59.000Z', lastStateAt: '2026-11-03T19:47:59.606Z',
    },
    availability: { state: 'BUSY', reasons: [] },
    graphPosition: null,
    info: null,
  }

  it('parses a full robot', () => {
    expect(S.RobotV2.safeParse(robot).success).toBe(true)
  })

  it('parses a robot without status and availability (nothing from the robot yet)', () => {
    expect(S.RobotV2.safeParse({ ...robot, status: null, availability: null }).success).toBe(true)
  })

  it('rejects an unknown availability state and lifecycle', () => {
    expect(S.RobotV2.safeParse({ ...robot, availability: { state: 'FLYING', reasons: [] } }).success).toBe(false)
    expect(S.RobotV2.safeParse({ ...robot, lifecycle: 'GONE' }).success).toBe(false)
  })

  it('maps to the internal robot', () => {
    const r = S.toViewRobot(S.RobotV2.parse(robot))
    expect(r.id).toBe('amr-01')
    expect(r.name).toBe('AMR 01')
    expect(r.serialNumber).toBe('amr1')
    expect(r.createdAt).toBe(robot.createdAt)
    expect(r.factsheetReceivedAt).toBe(robot.status.factsheetReceivedAt)
    expect(r.voltage).toBe(48)
    expect(r.range).toBeNull()
    expect(r.availability.state).toBe('BUSY')
    expect(r.driving).toBe(false)
    expect(r.battery).toBe(78.4)
    expect(r.x).toBe(12.4)
    expect(r.mapId).toBe('map_1')
    expect(r.mission).toBe('m-102')
    expect(r.loads).toEqual([])
    expect(r.connection).toBe('ONLINE')
    expect(r.localized).toBe(true)
    expect(r.safety).toEqual(robot.status.safety)
    expect(r.positionInitialized).toBe(true)
  })

  it('robot without status and availability has empty defaults', () => {
    const r = S.toViewRobot({ ...robot, status: null, availability: null })
    expect(r).toMatchObject({ voltage: null, range: null, factsheetReceivedAt: null })
    expect(r.availability).toBe(null)
    expect(r.driving).toBe(false)
    expect(r.battery).toBeNull()
    expect(r.charging).toBeNull()
    expect(r.mission).toBe(null)
    expect(r.loads).toEqual([])
    expect(r.connection).toBe('UNKNOWN')
    expect(r.localized).toBeNull()
    expect(r.safety).toBeNull()
  })

  it('keeps zeroes, missing power and invalid fields distinct without losing the robot', () => {
    const read = power => S.toViewRobot(S.RobotV2.parse({ ...robot, status: { ...robot.status, power } }))
    expect(read({ stateOfCharge: 0, charging: false, range: 0, voltage: 0 }))
      .toMatchObject({ battery: 0, charging: false, range: 0, voltage: 0 })
    expect(read({ stateOfCharge: 101, charging: true, range: -2, voltage: 49 }))
      .toMatchObject({ battery: null, charging: true, range: null, voltage: 49 })
    expect(read({ stateOfCharge: 21, charging: 'true' })).toMatchObject({ battery: 21, charging: null })
    expect(read(undefined)).toMatchObject({ battery: null, charging: null })
    expect(S.toViewRobot({ ...robot, status: { ...robot.status, lastStateAt: null } }))
      .toMatchObject({ battery: null, charging: null, voltage: null, range: null })
  })

  it('keeps optional load measurements separate from missing and empty lists', () => {
    const read = (loads, loadsObserved) => S.toViewRobot(S.RobotV2.parse({ ...robot, status: { ...robot.status, loads, loadsObserved } }))
    const base = { loadId: '001', loadType: 'Box' }
    expect(read(undefined)).toMatchObject({ loadsReported: false, loads: [] })
    expect(read(null)).toMatchObject({ loadsReported: false, loads: [] })
    expect(read([])).toMatchObject({ loadsReported: false, loads: [] })
    expect(read([], true)).toMatchObject({ loadsReported: true, loads: [] })
    expect(read([], false)).toMatchObject({ loadsReported: false, loads: [] })
    expect(read([base], false)).toMatchObject({ loadsReported: false, loads: [] })
    const measured = { ...base, massKg: 0, loadPosition: 'L' }
    expect(read([measured]).loads).toEqual([measured])
    expect(read([{ ...base, massKg: -1, loadPosition: ' ' }]).loads).toEqual([base])
    expect(read([{ ...base, massKg: '12', loadPosition: null }]).loads).toEqual([base])
  })

  it('preserves every reported load even when the robot supplies no identifiers', () => {
    const loads = [{ loadId: 'p-42', loadType: 'pallet' }, { loadId: '', loadType: '' }]
    const source = { ...robot, status: { ...robot.status, loads, missionId: null } }
    expect(S.toViewRobot(S.RobotV2.parse(source)).loads).toEqual(loads)
  })

  it('register request checks the id like the server does', () => {
    const ok = { id: 'amr-01', manufacturer: 'ktc', serialNumber: 'amr1', assignedMapId: 'warehouse' }
    expect(S.RegisterRobotRequest.safeParse(ok).success).toBe(true)
    expect(S.RegisterRobotRequest.safeParse({ ...ok, id: 'with space' }).success).toBe(false)
    expect(S.RegisterRobotRequest.safeParse({ ...ok, serialNumber: '' }).success).toBe(false)
  })
})

describe('MapEntity — поля VDA 5050 v3 и зоны', () => {
  const base = {
    id: 'm1', name: 'F1', version: 3, width: 100, height: 100,
    meta: { resolution: 0.05, origin: [0, 0, 0] },
  }

  it('сохраняет атрибуты узла/ребра и зоны', () => {
    const m = S.MapEntity.parse({
      ...base,
      waypoints: [{ id: 'n1', u: 1, v: 2, name: 'n1', theta: 1.57, allowedDeviationXY: { a: 0.2, b: 0.1, theta: 0 },
        actions: [{ actionId: 'a', actionType: 'waitForTrigger', blockingType: 'HARD', actionParameters: [{ key: 'triggerType', value: ['LOCAL'] }] }] }],
      edges: [{ id: 'e', from: 'n1', to: 'n1', maxSpeed: 1, corridor: { leftWidth: 0.5, rightWidth: 0.5, releaseRequired: true, releaseLossBehavior: 'RETURN' } }],
      zones: [{ id: 'z1', type: 'SPEED_LIMIT', vertices: [{ u: 0, v: 0 }, { u: 10, v: 0 }, { u: 10, v: 10 }], maximumSpeed: 0.3 }],
    })
    expect(m.waypoints[0].theta).toBe(1.57)
    expect(m.waypoints[0].actions[0].actionParameters[0].value).toEqual(['LOCAL'])
    expect(m.edges[0].corridor.releaseLossBehavior).toBe('RETURN')
    expect(m.zones[0].maximumSpeed).toBe(0.3)
  })

  it('не теряет поля, которых схема не знает: документ карты хранится как есть', () => {
    const m = S.MapEntity.parse({
      ...base,
      description: 'floor 1',
      waypoints: [{ id: 'n1', u: 1, v: 2, stopAllowed: false }],
      edges: [{ id: 'e', from: 'n1', to: 'n1', note: 'x' }],
    })
    expect(m.description).toBe('floor 1')
    expect(m.waypoints[0].stopAllowed).toBe(false)
    expect(m.edges[0].note).toBe('x')
  })

  it('список карт — без графа и картинки, версия обязательна', () => {
    const summary = S.MapSummary.parse(base)
    expect(summary.waypoints).toBeUndefined()   // у полной карты здесь был бы [] по умолчанию
    expect(S.MapEntity.parse(base).waypoints).toEqual([])
    expect(summary.version).toBe(3)
    const { version, ...noVersion } = base
    expect(S.MapSummary.safeParse(noVersion).success).toBe(false)
  })

  it('отклоняет зону с неизвестным типом или < 3 вершин', () => {
    expect(() => S.MapEntity.parse({ ...base, zones: [{ id: 'z', type: 'LAVA', vertices: [{ u: 0, v: 0 }, { u: 1, v: 0 }, { u: 1, v: 1 }] }] })).toThrow()
    expect(() => S.MapEntity.parse({ ...base, zones: [{ id: 'z', type: 'BLOCKED', vertices: [{ u: 0, v: 0 }] }] })).toThrow()
  })
})
