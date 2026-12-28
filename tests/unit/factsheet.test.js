import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { RobotFactsheet } from '../../src/api/factsheet'
import { getRobotFactsheet } from '../../src/api/robots'
import { useFactsheet } from '../../src/composables/useFactsheet'
import { drawing, names, outlines, percent, measure } from '../../src/lib/factsheet'

vi.mock('../../src/api/robots', () => ({ getRobotFactsheet: vi.fn() }))
vi.mock('../../src/api/client', () => ({ getBaseUrl: () => '/api', getMockMode: () => false }))

describe('VDA factsheet', () => {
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
