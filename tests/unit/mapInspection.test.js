import { describe, expect, it } from 'vitest'
import { readMapFile } from '../../src/lib/mapFiles'
import { inspectionIndex, searchObjects, objectsAt, routeReferences } from '../../src/lib/mapInspection'
import { defaultLayers } from '../../src/lib/mapLayers'
import { matchesLiveFilter } from '../../src/lib/fleet'

const maps = import.meta.glob('../fixtures/node-traffic/maps/*.json', { eager: true, import: 'default' })

describe('Live Map inspection', () => {
  for (const [file, fixture] of Object.entries(maps)) it('reads without modifying ' + file, () => {
    const map = readMapFile(JSON.stringify(fixture))
    const original = structuredClone(map)
    const index = inspectionIndex(map)
    for (const node of [...map.waypoints, ...map.stations]) {
      expect(index.nodes.get(node.id).raw).toBe(node)
      expect(searchObjects(index, node.id)[0].id).toBe(node.id)
      objectsAt(index, { x:node.u, y:node.v }, 1, defaultLayers)
    }
    for (const edge of map.edges) expect(index.roads.get(edge.id).road.edges).toContain(edge)
    expect(map).toEqual(original)
  })

  const map = {
    meta:{ resolution:0.1 },
    waypoints:[{ id:'A', u:0, v:0 }, { id:'B', u:100, v:0 }],
    stations:[{ id:'S', name:'East bay', kind:'charge', u:40, v:50, interactionNodeIds:['A'] }],
    edges:['AB','BA','AB2','AX'].map(id => ({ id, from:id[0], to:id[1] })),
    zones:[{ id:'Z', type:'SPEED_LIMIT', vertices:[{u:-5,v:-5},{u:120,v:-5},{u:-5,v:120}] }],
  }
  const index = inspectionIndex(map)
  it('finds reverse and parallel edge IDs and station types, skips unresolved roads', () => {
    const road = searchObjects(index, ' ba ')[0]
    expect(road.road.twoWay).toBe(true)
    expect(road).toBe(searchObjects(index, 'AB2')[0])
    expect(index.nodes.get('A').roads).toEqual(['AB','BA','AB2'])
    expect(index.roads.has('AX')).toBe(false)
    for (const term of ['station','charging','east BAY']) expect(searchObjects(index,term)[0].id).toBe('S')
    expect(searchObjects(index,'speed')[0].id).toBe('Z')
  })
  it('uses screen tolerances, visible layers and the station approach at overlaps', () => {
    const ids = (x,y,unit,layers={}) => objectsAt(index,{x,y},unit,{...defaultLayers,...layers}).map(i=>i.id)
    expect(ids(0,0,1)).toEqual(['A','AB','Z'])
    expect(ids(50,5,1)).toEqual(['AB','Z'])
    expect(ids(50,5,0.5)).toEqual(['Z'])
    expect(ids(0,0,1,{roads:false,interactions:true,speedZones:false})).toEqual(['A'])
    expect(ids(40,50,1,{stations:false,zones:false})).toEqual([])
    expect(index.nodes.get('A').stations).toEqual(['S'])
  })
  it('respects rotated storage footprints outside the central symbol', () => {
    const station = { ...map.stations[0], compassStation:{version:1,type:'storage',side:'left',width:1,length:5,angle:90} }
    const storage = inspectionIndex({...map, stations:[station]})
    expect(objectsAt(storage,{x:60,y:50},1,defaultLayers)[0].id).toBe('S')
    expect(objectsAt(storage,{x:40,y:70},1,defaultLayers).some(i=>i.id==='S')).toBe(false)
  })
  it('uses reported edge IDs only and counts the shared boundary once', () => {
    const first = { goals:['B','A','B'], released:{nodes:['A','B'],edges:['AB']}, planned:{nodes:['B','A'],edges:['BA']} }
    const second = { goals:[], released:{nodes:[],edges:[]}, planned:{nodes:['A','B'],edges:[]} }
    const { nodes,edges } = routeReferences([first,second])
    expect([...nodes.get('B').get(first)]).toEqual(['Goal','Released'])
    expect([...nodes.get('B').get(second)]).toEqual(['Planned'])
    expect([...edges.get('AB').keys()]).toEqual([first])
    expect([...edges.get('BA').get(first)]).toEqual(['Planned'])
    expect(edges.has('AB2')).toBe(false)
  })
})

it('does not count missing telemetry as a reported state without a load or mission', () => {
  for (const filter of ['unreported','idle']) {
    expect(matchesLiveFilter({},filter)).toBe(false)
    expect(matchesLiveFilter({lastStateAt:'now'},filter)).toBe(true)
  }
  expect(matchesLiveFilter({operatingMode:'MANUAL'},'manual')).toBe(true)
  expect(matchesLiveFilter({charging:true},'charging')).toBe(false)
  expect(matchesLiveFilter({mission:'M1'},'mission')).toBe(true)
  expect(matchesLiveFilter({loads:[{loadId:'P1'}]},'loaded')).toBe(true)
})

it('filters actual charging by fresh State independently of the FMS status', () => {
  const busy = { availability: { state: 'BUSY' }, lastStateAt: 'now', charging: true }
  expect(matchesLiveFilter(busy, 'charging')).toBe(true)
  expect(matchesLiveFilter(busy, 'charging', true)).toBe(false)
  for (const charging of [false, null]) {
    expect(matchesLiveFilter({ ...busy, availability: { state: 'CHARGING' }, charging }, 'charging')).toBe(false)
  }
})
