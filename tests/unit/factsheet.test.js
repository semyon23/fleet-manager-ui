import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref } from 'vue'
import { RobotFactsheet } from '../../src/api/factsheet'
import { getRobotFactsheet } from '../../src/api/robots'
import { cachedChargingLimits, useFactsheet } from '../../src/composables/useFactsheet'
import { batteryBand, drawing, names, outlines, percent, measure } from '../../src/lib/factsheet'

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
    expect(measure(data.physicalParameters.maximumSpeed, 'm/s')).toBe('—')
    expect(names(data.typeSpecification.supportedZones)).toBe('None')
    expect(names(data.typeSpecification.navigationTypes)).toBe('—')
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

describe('on-demand passport', () => {
  let scope
  const open = (robot, tab) => scope.run(() => useFactsheet(() => robot.value, tab))
  beforeEach(() => {
    scope = effectScope()
    getRobotFactsheet.mockReset()
  })
  afterEach(() => scope.stop())

  it('shares limits with passive fleet rows without fetching or evicting any passport', async () => {
    const robot = ref({ id: 'cache', createdAt: 'A', factsheetReceivedAt: '1' })
    const limits = computed(() => cachedChargingLimits(robot.value))
    const { refresh } = open(robot, ref('overview'))
    expect(limits.value).toBeNull()
    getRobotFactsheet.mockResolvedValueOnce({ mobileRobotConfiguration: { batteryCharging: { minimumChargingTime: 0 } } })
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
    const passport = criticalLowChargingLevel => ({ mobileRobotConfiguration: {
      batteryCharging: { criticalLowChargingLevel, minimumDesiredChargingLevel: 30 },
    } })
    getRobotFactsheet.mockResolvedValueOnce(passport(20)).mockResolvedValueOnce(passport(10))
    for (const robot of [first, second]) await open(ref(robot), ref('overview')).refresh()
    expect(batteryBand(15, cachedChargingLimits(first))).toBe('critical')
    expect(batteryBand(15, cachedChargingLimits(second))).toBe('low')
  })

  it('refreshes requested charging limits if a new passport arrives during a read', async () => {
    const robot = ref({ id: 'late', factsheetReceivedAt: 'old' })
    const { refresh } = open(robot, ref('overview'))
    let finish
    const passport = seconds => ({ mobileRobotConfiguration: { batteryCharging: { minimumChargingTime: seconds } } })
    getRobotFactsheet.mockReturnValueOnce(new Promise(resolve => { finish = resolve })).mockResolvedValueOnce(passport(300))
    const first = refresh()
    robot.value.factsheetReceivedAt = 'new'
    await nextTick()
    finish(passport(0))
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
    finish({ version: '3.0' })
    await Promise.resolve()
    expect(other.sheet.value.data).toBe(sheet.value.data)
    tab.value = 'capabilities'
    robot.value = { ...robot.value, x: 2 }
    await nextTick()
    expect(getRobotFactsheet).toHaveBeenCalledTimes(1)
    getRobotFactsheet.mockResolvedValueOnce({ version: '3.1' })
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
      .mockResolvedValueOnce({ serialNumber: '02', version: 'new' })
    const { sheet, refresh } = open(robot, ref('specifications'))
    robot.value.createdAt = 'new'
    await nextTick()
    finish({ serialNumber: '02', version: 'old' })
    await Promise.resolve()
    expect(sheet.value.data.version).toBe('new')
    getRobotFactsheet.mockRejectedValueOnce({ code: 'NETWORK' })
    await refresh()
    expect(sheet.value.data.version).toBe('new')
    expect(sheet.value.error).toContain('No connection')
    getRobotFactsheet.mockResolvedValueOnce({ serialNumber: '03' })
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
    getRobotFactsheet.mockResolvedValueOnce({ version: 'old' }).mockResolvedValueOnce({ version: 'new' })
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
})
