import { describe, expect, it } from 'vitest'
import { exactTarget, roadSnap } from '../../src/lib/editor/precision'
import { junctionNetwork } from '../../src/lib/editor/junction'
import { placeSelection } from '../../src/lib/editor/placement'
import { editRoad } from '../../src/lib/editor/roadOperations'
import { routeNetwork, checkRoute } from '../../src/lib/editor/routeCheck'

const point = (id,u,v,fields={}) => ({id,u,v,...fields})
const edge = (from,to,fields={}) => ({id:from+to,from,to,cost:0,maxSpeed:1,...fields})
const floor = (waypoints,edges,stations=[]) => ({waypoints,edges,stations,meta:{resolution:.1,origin:[-4,-6,0]}})
const action = {actionType:'signal',actionId:'send',blockingType:'NONE',extra:true}
const corridor = {leftWidth:.5,rightWidth:.3,vendor:'A'}
const main = floor([point('a',0,40),point('b',100,40)],[
  edge('a','b',{actions:[action],corridor,cost:3,maxSpeed:.6,custom:{key:42}}),edge('b','a',{maxSpeed:.9}),
])
const reserve = (n,map=main) => Array.from({length:n},(_,i)=>'n'+(map.waypoints.length+i))
const options = {side:1,distance:1.5,first:1,count:4,spacing:2,length:2,speed:.7,direction:'both'}
const run = (map,mode,overrides={},ids=['ab']) => ({...map,...editRoad(map,ids,mode,{...options,...overrides},reserve)})
const trip = (map,...ids) => checkRoute(routeNetwork(map),ids)

describe('metric construction',()=>{
  it('uses metres and positive Y up, without rounding to nearby points',()=>{
    const targets = [{x:10,y:15,id:'p'}]
    expect(exactTarget({x:10,y:40},2.5,90,.1,targets).nodeId).toBe('p')
    expect(exactTarget({x:10,y:40},2.49,90,.1,targets).nodeId).toBeUndefined()
    expect(exactTarget({x:0,y:0},.2,-90,.1,[]).y).toBeCloseTo(2)
    expect(exactTarget({x:0,y:0},0,0,.1,[])).toBeNull()
  })
  it('snaps to midpoint, perpendicular and true crossing within tolerance',()=>{
    const net = junctionNetwork(main)
    expect(roadSnap(net,{x:49,y:41},null,2)).toMatchObject({kind:'Midpoint',x:50,y:40})
    expect(roadSnap(net,{x:30,y:41},{x:31,y:0},2)).toMatchObject({kind:'Perpendicular',x:31})
    expect(roadSnap(net,{x:50,y:43},null,2)).toBeUndefined()
    const cross = floor([...main.waypoints,point('c',51,0),point('d',51,60)],[...main.edges,edge('c','d')])
    expect(roadSnap(junctionNetwork(cross),{x:50,y:41},null,2)).toMatchObject({kind:'Intersection',x:51})
  })
})

describe('parallel roads and branch rows',()=>{
  it('offsets a bend in path order, with a constant distance to both legs',()=>{
    const map = floor([...main.waypoints,point('c',100,0)],[edge('b','c'),edge('a','b')])
    const out = run(map,'offset',{},['ab','bc'])
    expect(out.waypoints.slice(3).map(p=>[p.u,p.v])).toEqual([[0,25],[85,25],[85,0]])
    expect(trip(out,'n2','n4').length).toBeCloseTo(11)
    expect(()=>run(map,'offset',{distance:6},['ab','bc'])).toThrow(/folds/)
  })
  it('preserves originals and asymmetric limits, flips corridors without repeating actions',()=>{
    const before = structuredClone(main)
    const out = run(main,'offset',{reverse:true,side:-1})
    expect(out.waypoints[2].v).toBe(55)
    expect(out.edges[2]).toMatchObject({from:'n3',to:'n2',maxSpeed:.6,corridor:{leftWidth:.3,rightWidth:.5,vendor:'A'},custom:{key:42}})
    expect(out.edges[3].maxSpeed).toBe(.9)
    expect(out.edges.flatMap(e=>e.actions || [])).toEqual([action])
    expect(main).toEqual(before)
    expect(()=>run(out,'offset',{side:-1})).toThrow(/overlaps/)
  })
  it('connects each branch on both lanes, with one entry action and unique IDs',()=>{
    const before=structuredClone(main)
    const out=run(main,'branches')
    expect(out.waypoints).toHaveLength(10)
    expect(out.edges).toHaveLength(18)
    expect(new Set(out.edges.map(e=>e.id)).size).toBe(out.edges.length)
    expect(out.edges.flatMap(e=>e.actions || [])).toEqual([action])
    expect(out.edges.filter(e=>e.corridor?.vendor==='A')).toHaveLength(5)
    expect(out.edges.find(e=>e.id==='ab').cost).toBe(3)
    expect(trip(out,'a','b').length).toBeCloseTo(10)
    expect(trip(out,'b','a').length).toBeCloseTo(10)
    expect(trip(out,'n3','n9').length).toBeCloseTo(10)
    expect(main).toEqual(before)
  })
  it('reuses endpoints, supports one-way and rejects a row longer than the road',()=>{
    const out=run(main,'branches',{direction:'out',first:0,count:2,spacing:10})
    expect(out.waypoints).toHaveLength(4)
    expect(trip(out,'a','n2').ok).toBe(true)
    expect(trip(out,'n2','a').ok).toBe(false)
    expect(()=>run(main,'branches',{count:8})).toThrow(/exceeds/)
    expect(()=>run(main,'branches',{count:101})).toThrow(/100/)
  })
  it('preserves other roads when a branch also crosses a second section',()=>{
    const map=floor([...main.waypoints,point('c',0,30),point('d',100,30)],[...main.edges,edge('c','d')])
    const out=run(map,'branches',{count:1})
    expect(trip(out,'a','d').length).toBeCloseTo(11)
    expect(out.edges.find(e=>e.id==='cd').from).toBe('c')
  })
})

describe('resize to first crossing',()=>{
  const base=(x)=>floor([...main.waypoints,point('c',x,0),point('d',x,70)],
    [edge('a','b',{maxSpeed:.6,corridor}),edge('b','a'),edge('c','d',{cost:2,actions:[action]})])
  it('extends to the nearest crossing and keeps lanes independent',()=>{
    const map=base(125)
    map.waypoints.push(point('e',160,0),point('f',160,80))
    map.edges.unshift(edge('e','f'))
    const out=run(map,'extend')
    expect(out.waypoints.at(-1)).toMatchObject({u:125,v:40})
    expect(out.edges).toContainEqual(edge('e','f'))
    expect(trip(out,'a','d').length).toBeCloseTo(15.5)
    expect(trip(out,'c','a').length).toBeCloseTo(16.5)
    expect(out.edges.flatMap(e=>e.actions || [])).toEqual([action])
    expect(()=>run(map,'extend',{end:'start'})).toThrow(/No usable/)
  })
  it('trims both directions and keeps custom corridor fields, actions and IDs',()=>{
    const out=run(base(60),'trim')
    expect(out.waypoints.some(p=>p.id==='b')).toBe(false)
    expect(out.edges.find(e=>e.id==='ab')).toMatchObject({corridor,maxSpeed:.6})
    expect(trip(out,'a','d').length).toBeCloseTo(9)
    expect(trip(out,'c','a').length).toBeCloseTo(10)
  })
  it('trims a sampled chain and protects station references and actions',()=>{
    const map=base(60)
    map.waypoints.push(point('tip',130,40))
    map.edges.push(edge('b','tip'))
    const trim=()=>run(map,'trim',{},['ab','btip'])
    expect(trim().waypoints.some(p=>p.id==='tip')).toBe(false)
    map.stations.push({...point('dock',10,30),interactionNodeIds:['tip']})
    expect(trim).toThrow(/station/)
    map.stations=[]
    map.edges.at(-1).actions=[action]
    expect(trim).toThrow(/action/)
  })
  it('rejects custom trajectories at an intersection before applying changes',()=>{
    const map=base(130)
    map.edges.at(-1).trajectory={degree:2}
    expect(()=>run(map,'extend')).toThrow(/trajectory/)
    expect(map.edges).toHaveLength(3)
  })
})

describe('move, copy and mirror',()=>{
  const map=floor([{...main.waypoints[0],theta:0,allowedDeviationXY:{a:.2,b:.1,theta:0}},main.waypoints[1]],
    [{...main.edges[0],orientationType:'TANGENTIAL',orientation:.25}],[{...point('s',0,70),kind:'parking',interactionNodeIds:['a','b']}])
  it('moves without rewriting IDs and mirrors the heading and asymmetric corridor',()=>{
    const moved=placeSelection(map,['a','b'],'move',{dx:1.25,dy:2})
    expect(moved.waypoints[0]).toMatchObject({id:'a',u:12.5,v:20})
    const mirror=placeSelection(map,['a','b'],'mirror',{dx:0,dy:0,axis:'vertical'})
    expect(mirror.waypoints[0]).toMatchObject({u:100,theta:Math.PI,allowedDeviationXY:{theta:Math.PI}})
    expect(mirror.edges[0]).toMatchObject({orientation:-.25,corridor:{leftWidth:.3,rightWidth:.5,vendor:'A'}})
    expect(mirror.edges[0].actions).toEqual([action])
  })
  it('copies internal references and assigns distinct action IDs',()=>{
    const copy=placeSelection(map,['a','b','s'],'copy',{dx:2,dy:1})
    expect(copy.stations[1].interactionNodeIds).toEqual(copy.waypoints.slice(2).map(p=>p.id))
    expect(copy.edges[1].actions[0].actionId).not.toBe(action.actionId)
    expect(copy.edges[1].custom).toEqual({key:42})
    expect(()=>placeSelection(map,['a'],'move',{dx:10,dy:0})).toThrow(/already exists/)
  })
  it('protects special trajectories even if just one endpoint is moved',()=>{
    const special={...map,edges:[{...map.edges[0],trajectory:{degree:3}}]}
    expect(()=>placeSelection(special,['a'],'move',{dx:0,dy:1})).toThrow(/trajectory/)
  })
})

it('trims a complete free spur up to an already connected three-way junction only',()=>{
  const map=floor([point('a',0,40),point('b',50,40),point('c',0,0),point('d',0,80)],
    [edge('a','b'),edge('c','a'),edge('a','d')])
  const result=run(map,'trim')
  expect(result.waypoints.map(n=>n.id)).toEqual(['a','c','d'])
  expect(result.edges).toEqual(map.edges.slice(1))
  expect(()=>run({...map,edges:map.edges.slice(0,2)},'trim')).toThrow(/No usable/)
})

it('rejects disjoint selection, ambiguous ends and invalid metric input without new points',()=>{
  const map=floor([...main.waypoints,point('c',0,0),point('d',20,0)],[...main.edges,edge('c','d')])
  expect(()=>run(map,'offset',{},['ab','cd'])).toThrow(/open chain/)
  expect(exactTarget({x:0,y:0},1e308,90,.01,[])).toBeNull()
  expect(exactTarget({x:0,y:0},1,0,.1,[{x:10,y:0},{x:10,y:0}])).toBeNull()
})
