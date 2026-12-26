import { expect, it } from 'vitest'
import { backup, readMapFile } from '../../src/lib/mapFiles'
import { stationMeta, stationOverlaps, stationTypes } from '../../src/lib/stations'
import { inspectMap, reachable } from '../../src/lib/editor/checks'
import { placeSelection } from '../../src/lib/editor/placement'
import { buildStations, editStations, stationOptions } from '../../src/lib/editor/stations'

const old = { id:'legacy',kind:'charge',u:300,v:20,interactionNodeIds:['west'],vendor:{socket:3} }
const edge = { id:'main',from:'west',to:'east',cost:5,maxSpeed:.8,custom:'keep',corridor:{leftWidth:.5,rightWidth:.3},
  actions:[{actionId:'scan',actionType:'read',blockingType:'HARD',actionParameters:[]}] }
const map = {
  id:'warehouse',name:'Warehouse',version:7,width:500,height:400,meta:{resolution:.05,origin:[0,0,0]},
  waypoints:[{id:'west',u:10,v:150},{id:'east',u:260,v:150}],
  stations:[old],edges:[edge,{id:'reverse',from:'east',to:'west',cost:1,maxSpeed:.9}],zones:[],assignedRobots:[],
}
const reserve = n=>Array.from({length:n},(_,i)=>'n'+i)
const build = (options={},base=map)=>buildStations(base,{u:50,v:100},{...stationOptions(),...options},reserve)
const roundtrip = data=>readMapFile(JSON.stringify(backup(data)))

it('opens and saves a legacy map without adding metadata or dropping unknown fields',()=>{
  expect(roundtrip(map)).toEqual(map)
  for (const t of stationTypes) {
    const {patch,changed:[s]}=build({type:t.type})
    expect(['charge','loading','parking','custom']).toContain(s.kind)
    expect(stationMeta(s)).toEqual(t)
    expect(roundtrip({...map,...patch})).toEqual({...map,...patch})
    expect(patch.stations[0]).toBe(old)
    expect(patch.waypoints.at(-1)).not.toHaveProperty('actions')
  }
})

it('rotates non-square footprints, rows, approach sides and headings in map coordinates',()=>{
  const {patch,changed}=build({rows:2,columns:2,angle:90})
  expect(changed.map(s=>s.id)).toEqual(['A01','A02','B01','B02'])
  expect(changed[1].v).toBeCloseTo(70)
  expect(changed[2].u).toBeCloseTo(110)
  const p=patch.waypoints[2]
  expect(p.u).toBeCloseTo(72)
  expect(p.theta).toBeCloseTo(Math.PI)
  expect(build({heading:'any'}).patch.waypoints.at(-1)).not.toHaveProperty('theta')
  expect(build({heading:'fixed',fixed:-90}).patch.waypoints.at(-1).theta).toBeCloseTo(-Math.PI/2)
  expect(build({heading:'back'}).patch.waypoints.at(-1).theta).toBeCloseTo(-Math.PI/2)
})

it('connects each approach both ways, preserves costs and executes the original entry action once',()=>{
  const before=structuredClone(map)
  const {patch,changed}=build({columns:4,connect:true})
  const next={...map,...patch}
  expect(map).toEqual(before)
  expect(patch.edges).toHaveLength(18)
  expect(patch.edges[0]).toMatchObject({...edge,to:expect.any(String)})
  expect(patch.edges.flatMap(e=>e.actions || [])).toEqual(edge.actions)
  expect(patch.edges.reduce((n,e)=>n+e.cost,0)).toBe(6)
  expect(patch.edges.filter(e=>e.custom==='keep')).toHaveLength(5)
  for (const s of changed) {
    expect(reachable(next,'west',s.id)).toBe(true)
    expect(reachable(next,s.id,'east')).toBe(true)
    expect(patch.edges.some(e=>[e.from,e.to].includes(s.id))).toBe(false)
  }
  expect(roundtrip(next)).toEqual(next)
})

it('splits a road under an approach without making a zero length spur',()=>{
  const {patch}=build({clearance:2,connect:true})
  expect(patch.waypoints).toHaveLength(3)
  expect(patch.edges).toHaveLength(4)
  expect(patch.waypoints.at(-1).theta).toBeCloseTo(Math.PI/2)
})

it('rejects invalid batches and collisions before changing the source',()=>{
  const before=structuredClone(map)
  for (const options of [{id:'west'},{id:'legacy'},{id:'__proto__'},{rows:0},{columns:501},{dx:.8,columns:2},
    {angle:''},{heading:'fixed',fixed:''},{connect:true,reach:.1},{width:0}]) expect(()=>build(options)).toThrow()
  const custom={...map,edges:[{...edge,trajectory:{degree:3}}]}
  expect(()=>build({connect:true},custom)).toThrow(/trajectory/)
  expect(map).toEqual(before)
})

it('keeps existing approach parameters and accepts a second side explicitly',()=>{
  const {patch,changed:[s]}=build()
  const data={...map,...patch}
  s.compassStation.vendor=7
  const edit=editStations(data,[s.id],{...stationOptions(s),approach:true,side:'top'},()=>['second'])
  expect(edit.changed[0].interactionNodeIds).toEqual(['n0','second'])
  expect(edit.changed[0].compassStation.vendor).toBe(7)
  expect(edit.patch.waypoints[2]).toBe(data.waypoints[2])
  expect(edit.patch.waypoints[3].theta).toBeCloseTo(-Math.PI/2)
  expect(s.interactionNodeIds).toEqual(['n0'])
  expect(()=>editStations(data,[s.id],{...stationOptions(s),approach:true},reserve)).toThrow(/occupied/)
})

it('renumbers direct stations, retains graph references and custom titles, and moves associated points',()=>{
  const {patch,changed}=build({columns:2})
  const data={...map,...patch,edges:[...map.edges,{...edge,from:'A02'}]}
  changed[0].name='Buffer'
  const result=editStations(data,['A02','A01'],{...stationOptions(changed[0]),columns:2,layout:true,dx:2,
    format:'series',prefix:'ST-',renumber:true,retype:true,type:'workstation'},reserve)
  expect(result.changed.map(s=>s.id)).toEqual(['ST-001','ST-002'])
  expect(result.changed[0].name).toBe('Buffer')
  expect(result.changed[1].name).toBe('ST-002')
  expect(result.patch.edges.at(-1).from).toBe('ST-002')
  expect(result.patch.waypoints.at(-1).u).toBeCloseTo(90)
  expect(result.patch.stations[0]).toBe(old)
  expect(stationMeta(result.changed[0]).type).toBe('workstation')
})

it('copies and mirrors linked points with fresh IDs, protecting shared points on move',()=>{
  const {patch,changed:[s]}=build({side:'left',angle:30})
  const data={...map,...patch}
  const opts={withApproaches:true,dx:5,dy:0,axis:'vertical',copy:true}
  const copy=placeSelection(data,[s.id],'mirror',opts)
  expect(copy.stations.at(-1).compassStation).toMatchObject({angle:-30,side:'right'})
  expect(copy.stations.at(-1).interactionNodeIds).toEqual([copy.waypoints.at(-1).id])
  expect(copy.waypoints.at(-1).id).not.toBe('n0')
  data.stations.push({...old,id:'other',interactionNodeIds:['n0']})
  expect(()=>placeSelection(data,[s.id],'move',opts)).toThrow(/shared/)
})

it('allows touching rotated rectangles and detects overlapping ones, duplicate references and missing roads',()=>{
  const {changed}=build({columns:2,angle:45,dx:1.2})
  expect(stationOverlaps(changed,.05)).toEqual([])
  changed[1].u-=1
  changed[1].interactionNodeIds=['west','west','bad']
  const errors=inspectMap({...map,stations:changed,edges:[edge]}).map(i=>i.message).join(' ')
  for (const what of ['Overlaps','Duplicate approach','Invalid approach','Missing entry']) expect(errors).toContain(what)
  expect(inspectMap({...map,stations:[{...old,interactionNodeIds:[]}],edges:[{...edge,to:old.id}]}).some(i=>i.message.includes('No approach'))).toBe(false)
})

it('rejects a spur through the next row and invalid renumbering',()=>{
  expect(()=>build({columns:1,rows:2,dy:1.6,connect:true,reach:5})).toThrow(/crosses/)
  const {patch,changed}=build({columns:2})
  expect(()=>editStations({...map,...patch},changed.map(s=>s.id),{...stationOptions(changed[0]),renumber:true,columns:0},reserve)).toThrow(/columns/)
})

it('protects another format version and retains the original station type as fallback',()=>{
  const station={...old,compassStation:{version:2,type:'storage',vendor:42}}
  const data={...map,stations:[station]}
  expect(stationMeta(station).type).toBe('charge')
  expect(()=>editStations(data,[station.id],stationOptions(station),reserve)).toThrow(/Unsupported/)
  expect(roundtrip(data)).toEqual(data)
})

it('rejects moving an approach onto an existing road point',()=>{
  const {patch,changed}=build({columns:2})
  const data={...map,...patch,waypoints:[...patch.waypoints,{id:'busy',u:90,v:122}]}
  const options={...stationOptions(changed[0]),columns:2,layout:true,dx:2}
  expect(()=>editStations(data,changed.map(s=>s.id),options,reserve)).toThrow(/Approach occupied/)
})
