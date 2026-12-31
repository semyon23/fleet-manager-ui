import { describe, expect, it } from 'vitest'
import {
  changeRequirement, effectiveRequirements, hasRequirements, requirementErrors,
} from '../../src/lib/stationRequirements'
import { assertPublishable } from '../../src/lib/nodeTraffic'
import { backup, copyPayload, readMapFile } from '../../src/lib/mapFiles'
import { exportLif } from '../../src/lib/exportLif'
import { parseLif, restoreCompassSettings } from '../../src/lib/importLif'
import { checkPublishedDocument } from '../../src/lib/editor/changes'
import { inspectMap } from '../../src/lib/editor/checks'
import { lifLimitations } from '../../src/lib/editor/lifLimitations'
import { renameNode } from '../../src/lib/editor/network'
import { routeNetwork } from '../../src/lib/editor/routeCheck'
import { copyPoints, pastePoints } from '../../src/lib/editor/selection'
import { remapApproaches, removeUnlinkedRules } from '../../src/lib/editor/stationLinks'
import { editStations, stationOptions } from '../../src/lib/editor/stations'
import reference from '../fixtures/node-traffic/maps/05-stations.compass.json'

const original = reference.map
const station = original.stations.find(s => s.id === 'park')
const base = {
  transferMethod: 'roller', transferSide: 'left', transferHeightM: .45, transferDepthM: 0,
  allowedActions: ['pick', 'drop'], allowedLoadTypes: ['EPAL', 'box'], maxLoadMassKg: 1000,
  requiredEquipment: ['lift'], allowedRobotClasses: ['CARRIER'], allowedRobotIds: ['R1', 'R2'],
}
const second = { maxLoadMassKg: 600, transferHeightM: .8, allowedActions: ['drop'], requiredEquipment: ['fork'] }
const configured = { ...station, compassRequirements: { version: 1, station: base, approaches: { P2: second } } }
const floor = item => ({ ...original, stations: original.stations.map(s => s.id === station.id ? item : s) })
const roundTrip = map => readMapFile(JSON.stringify(backup(map)))

describe('Station and approach requirements', () => {
  it('leaves legacy maps unchanged on view, reset and backup', () => {
    const maps = import.meta.glob('../fixtures/node-traffic/maps/*.json', { eager: true, import: 'default' })
    expect(Object.keys(maps)).toHaveLength(9)
    for (const { map } of Object.values(maps)) {
      const before = structuredClone(map)
      expect(hasRequirements(map)).toBe(false)
      for (const s of map.stations) {
        expect(effectiveRequirements(s, null)).toEqual({})
        expect(changeRequirement(s, null, 'maxLoadMassKg', undefined)).toBe(s)
      }
      expect(map).toEqual(before)
      expect(roundTrip(map).stations).toEqual(before.stations)
    }
  })

  it('inherits by node ID, combines equipment and never edits the shared road point', () => {
    expect(effectiveRequirements(configured, 'P1')).toEqual(base)
    expect(effectiveRequirements(configured, 'P2')).toEqual({ ...base, ...second, requiredEquipment: ['lift', 'fork'] })
    const updated = changeRequirement(configured, 'P2', 'requiredEquipment', ['lift', 'roller'])
    expect(effectiveRequirements(updated, 'P2').requiredEquipment).toEqual(['lift', 'roller'])
    expect(effectiveRequirements(original.stations.find(s => s.id === 'load'), 'P2')).toEqual({})
    expect(configured.compassRequirements.approaches.P2).toEqual(second)
    expect(floor(updated).waypoints).toBe(original.waypoints)
  })

  it('distinguishes no limit, zero, closed access and inheritance', () => {
    const zero = changeRequirement(station, null, 'maxLoadMassKg', 0)
    const closed = changeRequirement(zero, 'P1', 'allowedRobotIds', [])
    expect(effectiveRequirements(closed, 'P1')).toEqual({ maxLoadMassKg: 0, allowedRobotIds: [] })
    expect(effectiveRequirements(closed, 'P2')).toEqual({ maxLoadMassKg: 0 })
    const reset = changeRequirement(closed, 'P1', 'allowedRobotIds', undefined)
    expect(reset).toEqual(zero)
    expect(changeRequirement(reset, null, 'maxLoadMassKg', undefined)).toEqual(station)
    expect(() => changeRequirement(zero, 'P2', 'maxLoadMassKg', 1)).toThrow(/exceeds/)
    const blocked = changeRequirement(station, null, 'allowedRobotIds', [])
    expect(() => changeRequirement(blocked, 'P2', 'allowedRobotIds', ['R1'])).toThrow(/cannot extend/)
  })

  it.each([
    ['maxLoadMassKg', 1001], ['transferHeightM', -1], ['transferDepthM', Infinity],
    ['maxLoadMassKg', '900'], ['transferSide', ' '], ['transferMethod', ['fork']],
    ['allowedActions', []], ['allowedActions', ['pick', 'pick']], ['allowedLoadTypes', ['unknown']],
    ['requiredEquipment', [3]], ['allowedRobotClasses', ['TUGGER']], ['allowedRobotIds', ['R3']],
  ])('rejects invalid or wider %s rules on edit and before publication (%j)', (key, value) => {
    expect(() => changeRequirement(configured, 'P1', key, value)).toThrow()
    const bad = { ...station, compassRequirements: { version: 1, station: base, approaches: { P1: { [key]: value } } } }
    expect(() => assertPublishable(floor(bad))).toThrow(/park · P1/)
    expect(effectiveRequirements(bad, 'P1')).toBeNull()
    expect(changeRequirement(bad, 'P1', key, undefined).compassRequirements).toEqual({ version: 1, station: base })
  })

  it('checks existing overrides when tightening the parent', () => {
    expect(() => changeRequirement(configured, null, 'maxLoadMassKg', 500)).toThrow(/P2/)
    expect(() => changeRequirement(configured, null, 'allowedActions', ['pick'])).toThrow(/P2/)
    expect(() => changeRequirement(configured, 'unlinked', 'transferMethod', 'fork')).toThrow(/no longer linked/)
    const inherit = changeRequirement(configured, 'P2', 'maxLoadMassKg', undefined)
    expect(effectiveRequirements(inherit, 'P2').maxLoadMassKg).toBe(1000)
    expect(effectiveRequirements(configured, 'P2').maxLoadMassKg).toBe(600)
  })

  it('keeps opaque fields, geometry, payload and original on changes and Save As', () => {
    const data = { version: 1, vendor: 'a', station: { extra: 0 }, approaches: { P2: { other: [1] } } }
    const source = { ...station, custom: 'v', compassRequirements: data }
    const parent = changeRequirement(source, null, 'transferHeightM', 0)
    const next = changeRequirement(parent, 'P2', 'maxLoadMassKg', 300)
    const saved = roundTrip(floor(next))
    expect(copyPayload(saved, 'Copy', 'copy').stations).toEqual(floor(next).stations)
    expect(next.compassRequirements.approaches.P2).toEqual({ other: [1], maxLoadMassKg: 300 })
    expect(changeRequirement(next, 'P2', 'maxLoadMassKg', undefined)).toEqual(parent)
    expect(changeRequirement(parent, null, 'transferHeightM', undefined)).toEqual(source)
    expect(lifLimitations([original, saved]).join(' ')).toContain('station and approach requirements')
  })

  it('rekeys on rename and copy, removing only the deleted link on unlink', () => {
    const map = floor(configured)
    const renamed = renameNode(map, 'P2', 'north')
    expect(renamed.stations[1].interactionNodeIds).toEqual(['P1', 'north'])
    expect(renamed.stations[1].compassRequirements.approaches).toEqual({ north: second })
    expect(renamed.stations[2].interactionNodeIds).toEqual(['north'])
    const copy = pastePoints(map, copyPoints(map, ['park', 'P2']), 10).stations[0]
    expect(copy.interactionNodeIds).toEqual(['P1', 'P2_1'])
    expect(copy.compassRequirements.approaches).toEqual({ P2_1: second })
    const unlinked = remapApproaches(copy, id => id === 'P2_1' ? null : id)
    expect(unlinked.compassRequirements).toEqual({ version: 1, station: base })
    expect(configured.compassRequirements.approaches).toEqual({ P2: second })
    const options = { ...stationOptions(configured), id: 'moved', angle: 90 }
    const edit = editStations(map, ['park'], options)
    expect(edit.changed[0].compassRequirements).toEqual(configured.compassRequirements)
  })

  it('locates orphaned overrides without applying them to a renamed point', () => {
    const orphan = { ...configured, interactionNodeIds: ['P1'] }
    expect(inspectMap(floor(orphan))).toContainEqual(expect.objectContaining({
      error: true, id: 'park', message: expect.stringMatching(/unlinked approach · P2/),
    }))
    expect(removeUnlinkedRules(orphan, 'P2').compassRequirements).toEqual({ version: 1, station: base })
    expect(() => remapApproaches(orphan, () => 'P2')).toThrow(/before reusing/)
    expect(removeUnlinkedRules(configured, 'P2')).toBe(configured)
  })

  it('retains matching station rules on LIF replacement and reports removed links', () => {
    const map = floor(configured)
    const layout = parseLif(JSON.parse(JSON.stringify(exportLif(map))), map)
    expect(hasRequirements(layout)).toBe(false)
    layout.stations.reverse()
    const imported = restoreCompassSettings(map, layout)
    const find = graph => graph.stations.find(s => s.id === 'park')
    expect(find(imported).compassRequirements).toEqual(configured.compassRequirements)
    expect(find(imported).compassStation).toEqual(configured.compassStation)
    expect(hasRequirements(layout)).toBe(false)
    find(layout).interactionNodeIds = ['P1']
    const replaced = restoreCompassSettings(map, layout)
    expect(() => assertPublishable(replaced)).toThrow(/unlinked approach · P2/)
    expect(find(replaced).compassRequirements.approaches.P2).toEqual(second)
  })

  it('leaves direct station routing and topology checks independent of compatibility', () => {
    const map = floor(changeRequirement(configured, 'P2', 'allowedRobotIds', []))
    const graph = routeNetwork(map)
    expect(graph.approaches('park')).toEqual(['P1', 'P2'])
    expect(graph.approaches('direct')).toEqual(['direct'])
    expect(requirementErrors(map.stations[1])).toEqual([])
  })

  it.each([{ version: 2, extra: true }, null, { version: 1, approaches: { P1: null } }])(
    'preserves unsupported data for backup without guessing a format · %j', data => {
      const unknown = { ...station, compassRequirements: data }
      expect(roundTrip(floor(unknown)).stations[1]).toEqual(unknown)
      expect(() => changeRequirement(unknown, null, 'transferSide', 'left')).toThrow()
      expect(() => assertPublishable(floor(unknown))).toThrow(/park/)
    })

  it('rejects dropped, changed, added or resurrected rules in the publication response', () => {
    const saved = floor(configured)
    checkPublishedDocument(saved, roundTrip(saved))
    expect(() => checkPublishedDocument(saved, original)).toThrow(/compassRequirements/)
    expect(() => checkPublishedDocument(original, saved)).toThrow(/compassRequirements/)
    const changed = changeRequirement(configured, 'P2', 'transferSide', 'right')
    expect(() => checkPublishedDocument(saved, floor(changed))).toThrow(/compassRequirements/)
  })
})
