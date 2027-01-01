import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'
import { RobotFactsheet } from '../../src/api/factsheet'
import { getRobotFactsheet } from '../../src/api/robots'
import { cachedChargingLimits, useFactsheet } from '../../src/composables/useFactsheet'
import {
  batteryBand, drawing, duplicateSetNames, loadPositions, loadReference, loadSize, measure,
  motionParameters, names, outlines, pair, percent, positionSummary, range,
} from '../../src/lib/factsheet'

vi.mock('../../src/api/robots', () => ({ getRobotFactsheet: vi.fn() }))
vi.mock('../../src/api/client', () => ({ getBaseUrl: () => '/api', getMockMode: () => false }))

describe('VDA factsheet', () => {
  it('validates charging time in seconds without substituting defaults or losing other limits', () => {
    const limits = minimumChargingTime => RobotFactsheet.parse({ mobileRobotConfiguration: {
      batteryCharging: { criticalLowChargingLevel: 0, maximumDesiredChargingLevel: 100,
        minimumDesiredChargingLevel: -2, minimumChargingTime },
    } }).mobileRobotConfiguration.batteryCharging
    for (const seconds of [0, 300, 4294967295]) expect(limits(seconds).minimumChargingTime).toBe(seconds)
    for (const invalid of [undefined, null, -1, 0.1, '120', 4294967296]) {
      expect(limits(invalid)).toEqual({ criticalLowChargingLevel: 0, minimumDesiredChargingLevel: null,
        maximumDesiredChargingLevel: 100, minimumChargingTime: null })
    }
  })

  it('uses the exact charge and only consistent, reported thresholds', () => {
    const limits = { criticalLowChargingLevel: 10, minimumDesiredChargingLevel: 25.2, maximumDesiredChargingLevel: 90 }
    expect(batteryBand(9.9, limits)).toBe('critical')
    expect(batteryBand(10, limits)).toBe('low')
    expect(batteryBand(25.1, limits)).toBe('low')
    expect(batteryBand(25.2, limits)).toBe('neutral')
    expect(batteryBand(0, { criticalLowChargingLevel: 7 })).toBe('critical')
    expect(batteryBand(8, { minimumDesiredChargingLevel: 30 })).toBe('low')
    expect(batteryBand(2, { ...limits, maximumDesiredChargingLevel: 5 })).toBe('neutral')
    expect(batteryBand(null, limits)).toBe('neutral')
    expect(batteryBand(5, null)).toBe('neutral')
  })

  it('keeps partial sections, explicit false and zero, ignores unrelated attachments', () => {
    const data = RobotFactsheet.parse({
      physicalParameters: { minimumSpeed: 0, maximumSpeed: 'bad' },
      mobileRobotGeometry: { envelopes3d: [{ data: 'unused' }] },
      protocolFeatures: { mobileRobotActions: [{ actionType: 'pick', cancelAllowed: false }] },
      typeSpecification: { supportedZones: [] },
    })
    expect(data.mobileRobotGeometry.envelopes3d).toBeUndefined()
    expect(data.protocolFeatures.mobileRobotActions[0].cancelAllowed).toBe(false)
    expect(measure(data.physicalParameters.minimumSpeed, 'm/s')).toBe('0 m/s')
    expect(measure(data.physicalParameters.maximumSpeed, 'm/s')).toBe('Invalid value')
    expect(names(data.typeSpecification.supportedZones)).toBe('None')
    expect(names(data.typeSpecification.navigationTypes)).toBe('Not reported')
    expect(percent(0)).toBe('0%')
    expect(percent(79.8)).toBe('80%')
    expect(percent(null)).toBe('—')
    expect(RobotFactsheet.safeParse({ message: 'Unexpected response' }).success).toBe(false)
  })

  it('preserves the offset origin, scale, forward and left axes for a mechanical outline', () => {
    const vertices = [{ x: -0.5, y: -0.4 }, { x: 0.7, y: -0.4 }, { x: 0.7, y: 0.4 }]
    const data = RobotFactsheet.parse({ mobileRobotGeometry: { envelopes2d: [
      { envelope2dId: 'safety', vertices }, { envelope2dId: 'mechanical', vertices },
    ] } })
    const shapes = outlines(data)
    expect(shapes.map(s => s.envelope2dId)).toEqual(['mechanical', 'safety'])
    const view = drawing(shapes[0].vertices)
    expect(view.length).toBe(1.2)
    expect(view.width).toBe(0.8)
    expect(view.ox).toBeLessThan((view.left + view.right) / 2)
    expect((view.right - view.left) / (view.bottom - view.top)).toBeCloseTo(1.5)
    expect(view.points.split(' ').at(-1)).toBe(view.right + ',' + view.top)
  })

  it('only draws a schematic with both known dimensions, ignoring malformed polygons', () => {
    const data = RobotFactsheet.parse({
      mobileRobotGeometry: { envelopes2d: [null, { vertices: [{ x: 0, y: 0 }, {}, {}] }] },
      physicalParameters: { width: 0.6 },
    })
    expect(outlines(data)).toEqual([])
    data.physicalParameters.length = 1
    expect(outlines(data)[0].schematic).toBe(true)
  })
})

describe('load handling and motion from the robot factsheet', () => {
  const load = fields => RobotFactsheet.parse({
    loadSpecification: { loadSets: [{ setName: 'SET1', loadType: 'EPAL', ...fields }] },
  }).loadSpecification.loadSets[0]

  it('keeps global payload and each load set independent, including zero and missing limits', () => {
    const data = RobotFactsheet.parse({
      typeSpecification: { maximumLoadMass: 1000 },
      loadSpecification: { loadSets: [
        { maximumWeight: 800 }, {}, { maximumWeight: 0 }, { maximumWeight: null },
        { maximumWeight: '800' }, { maximumWeight: -1 }, null,
      ] },
    })
    expect(data.typeSpecification.maximumLoadMass).toBe(1000)
    const sets = data.loadSpecification.loadSets
    expect(sets.slice(0, 6).map(set => measure(set.maximumWeight, 'kg'))).toEqual([
      '800 kg', 'Not reported', '0 kg', 'Not reported', 'Invalid value', 'Invalid value',
    ])
    expect(sets[6]).toBeNull()
    expect(RobotFactsheet.parse({ typeSpecification: { maximumLoadMass: 0 } }).typeSpecification.maximumLoadMass).toBe(0)
  })

  it('accepts signed tilt and retains valid fields next to a malformed limit', () => {
    const set = load({
      minimumLoadhandlingTilt: -0.3, maximumLoadhandlingTilt: 0,
      minimumLoadhandlingHeight: -1, maximumLoadhandlingHeight: 0.8,
      minimumLoadhandlingDepth: 0.2, maximumLoadhandlingDepth: 0.6,
      maximumSpeed: 0, maximumAcceleration: 0.5, maximumDeceleration: -1, pickTime: 0,
    })
    expect(range(set.minimumLoadhandlingTilt, set.maximumLoadhandlingTilt, 'rad')).toBe('-0.3 – 0 rad')
    expect(range(set.minimumLoadhandlingHeight, set.maximumLoadhandlingHeight, 'm')).toBe('Invalid range')
    expect(range(set.minimumLoadhandlingDepth, set.maximumLoadhandlingDepth, 'm')).toBe('0.2 – 0.6 m')
    expect(set).toMatchObject({ maximumSpeed: 0, maximumAcceleration: 0.5, maximumDeceleration: null, pickTime: 0 })
    expect(pair(set.pickTime, set.dropTime, 's')).toBe('0 s / Not reported')
    expect(pair(undefined, undefined, 's')).toBe('Not reported')
  })

  it.each([
    [undefined, undefined, 'Not reported'], [undefined, 0, 'Max 0 m'], [0, undefined, 'Min 0 m'],
    [0, 0, '0 m'], [0.8, 0.2, 'Invalid range'], [1, null, 'Invalid range'],
  ])('represents limits %s to %s without filling in a missing end', (low, high, expected) => {
    expect(range(low, high, 'm')).toBe(expected)
  })

  it('distinguishes all reported positions from an explicit list or a bad reference', () => {
    const all = ['front', 'rear']
    expect(loadPositions(load({}).loadPositions, all)).toBe('All · front, rear')
    expect(loadPositions(['rear'], all)).toBe('rear')
    expect(loadPositions([], all)).toBe('All · front, rear')
    expect(loadPositions(['deck'], all)).toBe('Invalid position · deck')
    expect(loadPositions(undefined, undefined)).toBe('None')
    expect(loadPositions(['deck'], undefined)).toBe('Invalid position · deck')
    expect(loadPositions(load({ loadPositions: ['front', 'front'] }).loadPositions, all)).toBe('Invalid value')
  })

  it('distinguishes a partial passport from an explicitly empty or absent global slot list', () => {
    expect(positionSummary(undefined)).toBe('Not reported')
    expect(positionSummary({})).toBe('No handling device')
    expect(positionSummary({ loadPositions: [] })).toBe('No handling device')
    expect(positionSummary({ loadPositions: ['front', 'rear'] })).toBe('2 · front, rear')
    expect(positionSummary({ loadPositions: null })).toBe('Invalid value')
  })

  it('flags repeated set names without merging load profiles or rejecting siblings', () => {
    const sets = [load({}), null, load({ loadType: 'Bin' }), load({ setName: 'SET2' })]
    expect([...duplicateSetNames(sets)]).toEqual(['SET1'])
    expect(sets[0].loadType).toBe('EPAL')
    expect(sets[2].loadType).toBe('Bin')
  })

  it('preserves signed reference coordinates and never assumes an origin or a height', () => {
    const set = load({
      loadDimensions: { length: 1.2, width: 0.8 },
      boundingBoxReference: { x: -0.1, y: 0, z: 0.35, theta: -1.57 },
    })
    expect(loadSize(set.loadDimensions)).toBe('1.2 × 0.8 m · H not reported')
    expect(loadReference(set.boundingBoxReference)).toBe('-0.1 / 0 / 0.35 m')
    expect(set.boundingBoxReference.theta).toBe(-1.57)
    expect(loadReference(load({}).boundingBoxReference)).toBe('Not reported')
    expect(loadReference(load({ boundingBoxReference: { x: 0, y: 0 } }).boundingBoxReference)).toBe('Incomplete reference')
    expect(loadReference(load({ boundingBoxReference: { x: 0, y: 0, z: -1 } }).boundingBoxReference)).toBe('Invalid reference')
    expect(loadSize(load({ loadDimensions: { length: 0, width: 1 } }).loadDimensions)).toBe('Invalid dimensions')
  })

  it('shows motion declarations without inferring support from the robot speed or actions', () => {
    const data = RobotFactsheet.parse({
      physicalParameters: { minimumAngularSpeed: 0, maximumAngularSpeed: 1 },
      protocolFeatures: { optionalParameters: [
        { parameter: 'order.edges.maximumSpeed', support: 'SUPPORTED' },
        { parameter: 'order.nodes.nodePosition', support: 'REQUIRED' },
        { parameter: 'order.nodes.extension', support: 'UNKNOWN' },
        { parameter: 'state.loads', support: 'SUPPORTED' },
      ] },
    })
    expect(data.physicalParameters.minimumAngularSpeed).toBe(0)
    expect(motionParameters(data.protocolFeatures.optionalParameters)).toMatchObject([
      { label: 'Edge speed limit', support: 'Supported' },
      { label: 'Node coordinates', support: 'Required' },
      { label: 'order.nodes.extension', support: 'Invalid value' },
    ])
    expect(motionParameters(undefined)).toBeUndefined()
    expect(motionParameters([])).toEqual([])
  })
})

describe('on-demand passport', () => {
  let scope
  const passport = (data, verified = false) => ({ data, metadata: { verified } })
  const open = (robot, tab) => scope.run(() => useFactsheet(() => robot.value, tab))
  beforeEach(() => {
    scope = effectScope()
    getRobotFactsheet.mockReset()
  })
  afterEach(() => scope.stop())

  it('does not present a malformed identity as an anonymous legacy passport', async () => {
    const robot = ref({ id: 'mismatch', serialNumber: '02', manufacturer: 'KTC' })
    const data = RobotFactsheet.parse({ manufacturer: 'KTC', serialNumber: 2, typeSpecification: { maximumLoadMass: 900 } })
    getRobotFactsheet.mockResolvedValueOnce(passport(data))
    const { sheet, refresh } = open(robot, ref('overview'))
    await refresh()
    expect(sheet.value.data).toBeNull()
    expect(sheet.value.error).toContain('does not match')
  })

  it('isolates load limits when the registration changes with the same ID, serial and passport time', async () => {
    const robot = ref({ id: 'carrier', registrationId: 'old', serialNumber: '02', factsheetReceivedAt: 'A' })
    let finish
    getRobotFactsheet.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(passport({ serialNumber: '02', typeSpecification: { maximumLoadMass: 0 } }))
    const { sheet } = open(robot, ref('specifications'))
    robot.value.registrationId = 'new'
    await nextTick()
    finish(passport({ serialNumber: '02', typeSpecification: { maximumLoadMass: 900 } }))
    await Promise.resolve()
    expect(sheet.value.data.typeSpecification.maximumLoadMass).toBe(0)
    expect(getRobotFactsheet).toHaveBeenCalledTimes(2)
  })

  it('shares limits with passive fleet rows without fetching or evicting any passport', async () => {
    const robot = ref({ id: 'cache', createdAt: 'A', factsheetReceivedAt: '1' })
    const limits = computed(() => cachedChargingLimits(robot.value))
    const { refresh } = open(robot, ref('overview'))
    expect(limits.value).toBeNull()
    getRobotFactsheet.mockResolvedValueOnce(passport({ mobileRobotConfiguration: { batteryCharging: { minimumChargingTime: 0 } } }))
    await refresh()
    for (let i = 0; i < 200; i++) expect(cachedChargingLimits({ id: 'fleet-' + i })).toBeNull()
    expect(limits.value.minimumChargingTime).toBe(0)
    expect(cachedChargingLimits({ ...robot.value, createdAt: 'B' })).toBeNull()
    expect(cachedChargingLimits({ ...robot.value, registrationId: 'replacement' })).toBeNull()
    expect(cachedChargingLimits({ ...robot.value, factsheetReceivedAt: '2' })).toBeNull()
    expect(getRobotFactsheet).toHaveBeenCalledTimes(1)
    getRobotFactsheet.mockRejectedValueOnce({ status: 503 })
    await refresh()
    expect(limits.value).toBeNull()
  })

  it('uses each robot’s own thresholds at the same state of charge', async () => {
    const first = { id: 'one-robot', factsheetReceivedAt: 'A' }
    const second = { id: 'another-robot', factsheetReceivedAt: 'A' }
    const withLimits = criticalLowChargingLevel => passport({ mobileRobotConfiguration: {
      batteryCharging: { criticalLowChargingLevel, minimumDesiredChargingLevel: 30 },
    } })
    getRobotFactsheet.mockResolvedValueOnce(withLimits(20)).mockResolvedValueOnce(withLimits(10))
    for (const robot of [first, second]) await open(ref(robot), ref('overview')).refresh()
    expect(batteryBand(15, cachedChargingLimits(first))).toBe('critical')
    expect(batteryBand(15, cachedChargingLimits(second))).toBe('low')
  })

  it('refreshes requested charging limits if a new passport arrives during a read', async () => {
    const robot = ref({ id: 'late', factsheetReceivedAt: 'old' })
    const { refresh } = open(robot, ref('overview'))
    let finish
    const withLimits = seconds => passport({ mobileRobotConfiguration: { batteryCharging: { minimumChargingTime: seconds } } })
    getRobotFactsheet.mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(withLimits(300))
    const first = refresh()
    robot.value.factsheetReceivedAt = 'new'
    await nextTick()
    finish(withLimits(0))
    await first
    expect(cachedChargingLimits(robot.value).minimumChargingTime).toBe(300)
    expect(getRobotFactsheet).toHaveBeenCalledTimes(2)
  })

  it('shares in-flight reads, ignores pose changes and only fetches a new version on demand', async () => {
    const robot = ref({ id: 'one', factsheetReceivedAt: 'A' })
    const tab = ref('overview')
    const { sheet } = open(robot, tab)
    expect(getRobotFactsheet).not.toHaveBeenCalled()
    let finish
    getRobotFactsheet.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    tab.value = 'specifications'
    await nextTick()
    const other = open(robot, ref('capabilities'))
    expect(getRobotFactsheet).toHaveBeenCalledTimes(1)
    finish(passport({ version: '3.0' }))
    await Promise.resolve()
    expect(other.sheet.value.data).toBe(sheet.value.data)
    tab.value = 'capabilities'
    robot.value = { ...robot.value, x: 2 }
    await nextTick()
    expect(getRobotFactsheet).toHaveBeenCalledTimes(1)
    getRobotFactsheet.mockResolvedValueOnce(passport({ version: '3.1' }))
    robot.value.factsheetReceivedAt = 'B'
    await nextTick()
    await Promise.resolve()
    expect(sheet.value.data.version).toBe('3.1')
    expect(getRobotFactsheet).toHaveBeenCalledTimes(2)
  })

  it('isolates registrations and late replies, rejects a different serial and clears missing data', async () => {
    const robot = ref({ id: 'two', createdAt: 'old', serialNumber: '02' })
    let finish
    getRobotFactsheet.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(passport({ serialNumber: '02', version: 'new' }))
    const { sheet, refresh } = open(robot, ref('specifications'))
    robot.value.createdAt = 'new'
    await nextTick()
    finish(passport({ serialNumber: '02', version: 'old' }))
    await Promise.resolve()
    expect(sheet.value.data.version).toBe('new')
    getRobotFactsheet.mockRejectedValueOnce({ code: 'NETWORK' })
    await refresh()
    expect(sheet.value.data.version).toBe('new')
    expect(sheet.value.error).toContain('No connection')
    getRobotFactsheet.mockResolvedValueOnce(passport({ serialNumber: '03' }))
    await refresh()
    expect(sheet.value.error).toContain('does not match')
    expect(sheet.value.data).toBeNull()
    getRobotFactsheet.mockRejectedValueOnce({ status: 404 })
    await refresh()
    expect(sheet.value.missing).toBe(true)
    expect(sheet.value.data).toBeNull()
  })

  it('updates visible charging limits without polling or fetching for a new registration', async () => {
    const robot = ref({ id: 'three', createdAt: 'A', factsheetReceivedAt: 'first' })
    const tab = ref('overview')
    const { sheet, refresh } = open(robot, tab)
    getRobotFactsheet.mockResolvedValueOnce(passport({ version: 'old' })).mockResolvedValueOnce(passport({ version: 'new' }))
    await refresh()
    robot.value.factsheetReceivedAt = 'second'
    await nextTick()
    await Promise.resolve()
    expect(sheet.value.data.version).toBe('new')
    robot.value.createdAt = 'B'
    await nextTick()
    expect(sheet.value.data).toBeNull()
    expect(getRobotFactsheet).toHaveBeenCalledTimes(2)
  })

  it('discards an older revision with the same receipt time and preserves a rejected update separately', async () => {
    const robot = ref({ id: 'modern', registrationId: 'reg', factsheetReceivedAt: 'A', factsheetRevision: '9007199254740992' })
    let finish
    const limits = mass => passport({ typeSpecification: { maximumLoadMass: mass } }, true)
    getRobotFactsheet.mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(limits(0))
    const { sheet } = open(robot, ref('specifications'))
    robot.value.factsheetRevision = '9007199254740993'
    await nextTick()
    finish(limits(750))
    await Promise.resolve()
    expect(sheet.value.data.typeSpecification.maximumLoadMass).toBe(0)
    expect(sheet.value.verified).toBe(true)
    robot.value.factsheetError = 'INVALID_PROFILE'
    await nextTick()
    expect(sheet.value.data.typeSpecification.maximumLoadMass).toBe(0)
    expect(getRobotFactsheet.mock.calls.map(([r]) => r.factsheetRevision)).toEqual([
      '9007199254740992', '9007199254740993',
    ])
  })
})
