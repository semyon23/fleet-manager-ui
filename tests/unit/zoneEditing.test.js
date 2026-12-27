import { describe, expect, it } from 'vitest'
import { drawZone, dragZone, roadZone, transformZone, validZone, zoneFrame, zoneGroup } from '../../src/lib/editor/zoneGeometry'
import { routeRestrictions, zoneIssues } from '../../src/lib/editor/zoneChecks'
import { backup, readMapFile } from '../../src/lib/mapFiles'
import { buildZoneSet } from '../../src/lib/vdaLayout'

const pt = (u, v) => ({ u, v })
const a = { id:'a', ...pt(10,50) }
const b = { id:'b', ...pt(110,50) }
const c = { id:'c', ...pt(110,130) }
const edge = { id:'ab', from:'a', to:'b', maxSpeed:1, cost:7, extra:{ key:42 } }
const floor = {
  id:'floor', name:'Floor', version:7, width:500, height:400,
  meta:{ resolution:.1, origin:[0,0,0] }, waypoints:[a,b,c],
  edges:[edge,{ ...edge, id:'bc', from:'b', to:'c' }], stations:[], zones:[], assignedRobots:[],
}
const box = (u=30,v=30) => drawZone('rect',[pt(u,v),pt(u+40,v+40)])
const speed = { id:'z001', type:'SPEED_LIMIT', maximumSpeed:.4, vertices:box(), vendor:{ foo:true } }
const blocked = { id:'stop', type:'BLOCKED', vertices:box() }
const road = { a,b,edge }

describe('Zone geometry', () => {
  it('recovers the circle and its radius from stored vertices after resize', () => {
    const vertices = drawZone('circle',[pt(100,50),pt(105,50)])
    expect(vertices).toHaveLength(48)
    const frame = zoneFrame(vertices)
    expect(frame.radius).toBeCloseTo(5)
    const out = dragZone({ vertices },{ frame,mode:'resize' },pt(100,65))
    expect(zoneFrame(out.vertices).radius).toBeCloseTo(15)
    expect(validZone(out.vertices)).toBe(true)
  })

  it('resizes along the local axes and keeps the opposite side fixed', () => {
    const vertices = drawZone('rotated',[pt(50,20),pt(50,40),pt(65,35)])
    const frame = zoneFrame(vertices)
    expect(frame.angle).toBeCloseTo(-Math.PI/2)
    const out = dragZone({ vertices },{ frame,mode:'resize',index:[1,0] },pt(60,55))
    expect(out.vertices[0].v).toBeCloseTo(20)
    expect(zoneFrame(out.vertices).width).toBeCloseTo(35)
    expect(zoneFrame(out.vertices).height).toBeCloseTo(15)
  })

  it('rotates the direction with the contour and preserves vertex extensions', () => {
    const vertices = box()
    vertices[0].custom = 5
    const z = { id:'d',type:'DIRECTED',direction:0,vertices }
    const out = transformZone(z,zoneFrame(vertices),{ angle:Math.PI/2 })
    expect(out.direction).toBeCloseTo(Math.PI/2)
    expect(out.vertices[0]).toMatchObject({ custom:5 })
    expect(out.vertices[0].v).toBeCloseTo(70)
    expect(z.direction).toBe(0)
  })

  it('rejects repeated corners, self-intersections and zero-depth boxes', () => {
    expect(validZone([a,b,b,c])).toBe(false)
    expect(validZone([a,b,pt(10,130),c])).toBe(false)
    expect(validZone(drawZone('rotated',[a,b,pt(30,50)]))).toBe(false)
  })

  it('buffers both sides of a two-way bend and leaves all roads intact', () => {
    const map = { ...floor, edges:[...floor.edges,{ ...edge,id:'ba',from:'b',to:'a' }] }
    const before = structuredClone(map)
    const vertices = roadZone(map,['ab','ba','bc'],2.5)
    expect(vertices).toEqual([pt(10,37.5),pt(122.5,37.5),pt(122.5,130),
      pt(97.5,130),pt(97.5,62.5),pt(10,62.5)])
    expect(map).toEqual(before)
  })

  it('rejects invalid widths, forks and custom trajectories', () => {
    expect(()=>roadZone(floor,['ab'],0)).toThrow(/width/)
    const fork = { ...floor, waypoints:[a,b,c,{ id:'d',...pt(140,50) }],
      edges:[...floor.edges,{ id:'bd',from:'b',to:'d' }] }
    expect(()=>roadZone(fork,['ab','bc','bd'],2)).toThrow(/forks/)
    expect(()=>roadZone({ ...floor,edges:[{ ...edge,trajectory:{} }] },['ab'],2)).toThrow(/trajectory/)
  })
})

describe('Zone validation and route preview', () => {
  it('reports crossings even when both road endpoints are outside', () => {
    const map = { ...floor,zones:[blocked,speed,{ ...blocked,id:'gate',type:'RELEASE' }] }
    expect(zoneIssues(map)).toMatchObject([{ kind:'edge',id:'ab' }])
    const hits = routeRestrictions(map,[road])
    expect(hits).toMatchObject([{ blocked:true },{ rule:'0.4 m/s' },{ rule:'Permission required' }])
    for (const hit of hits) expect(hit.length).toBeCloseTo(4)
  })

  it('sums disjoint intervals and multiple visits to a concave zone', () => {
    const vertices = [pt(20,20),pt(80,20),pt(80,60),pt(60,60),pt(60,40),pt(40,40),pt(40,60),pt(20,60)]
    const hits = routeRestrictions({ ...floor,zones:[{ ...speed,vertices }] },[road,{ a:b,b:a,edge }])
    expect(hits).toHaveLength(1)
    expect(hits[0].length).toBeCloseTo(8)
  })

  it('ignores boundary travel, corner contact and zero-length sections', () => {
    const roads = [{ a:pt(5,30),b:pt(80,30),edge },{ a:pt(0,60),b:pt(60,0),edge },
      { a:pt(40,40),b:pt(40,40),edge }]
    expect(routeRestrictions({ ...floor,zones:[blocked] },roads)).toEqual([])
  })

  it('points to the first conflicting leg and accepts reverse travel on a two-way axis', () => {
    const zones = [{ ...blocked,type:'DIRECTED',direction:0 },
      { ...blocked,id:'both',type:'BIDIRECTED',direction:0 },
      { ...blocked,id:'cross',type:'BIDIRECTED',direction:Math.PI/2 }]
    expect(routeRestrictions({ ...floor,zones },[road,{ a:b,b:a,edge }])).toMatchObject([
      { conflict:true,index:1 },{ conflict:false },{ conflict:true,index:0 },
    ])
  })

  it('warns about intersecting speed areas, but not a shared side', () => {
    const issues = u=>zoneIssues({ ...floor,zones:[speed,{ ...speed,id:'other',vertices:box(u) }] })
    expect(issues(70)).toHaveLength(0)
    expect(issues(69)).toHaveLength(1)
    expect(issues(30)).toHaveLength(1)
  })

  it('checks both the rotated station footprint and its approach', () => {
    const station = { id:'s',u:82,v:50,kind:'custom',interactionNodeIds:['a'],
      compassStation:{ version:1,type:'storage',width:2,length:2,angle:45,side:'bottom',clearance:.5 } }
    const issues = zoneIssues({ ...floor,stations:[station],zones:[blocked] })
    expect(issues.map(i=>i.message).join(' ')).toMatch(/Footprint.*Check approach a/)
  })

  it('does not replace a custom curve with a straight segment', () => {
    const curved = { ...edge,trajectory:{ degree:2 } }
    const map = { ...floor,zones:[blocked],edges:[curved] }
    expect(routeRestrictions(map,[{ ...road,edge:curved }])).toEqual([])
    expect(zoneIssues(map)[0].message).toContain('not checked')
  })
})

describe('Zone batch operations and compatibility', () => {
  it('reflects headings, copies in metres and keeps the original zone objects', () => {
    const zone = { ...blocked,type:'DIRECTED',direction:0 }
    const zones = [zone,speed]
    const ids = zones.map(z=>z.id)
    const mirrored = zoneGroup(zones,ids,{ mode:'mirror',axis:'vertical',dx:0,dy:0 },.1)
    expect(mirrored.changed[0].direction).toBeCloseTo(Math.PI)
    const copy = zoneGroup(zones,ids,{ mode:'copy',dx:2,dy:1 },.1)
    expect(copy.changed.map(z=>z.id)).toEqual(['z002','z003'])
    expect(copy.changed[1].vertices[0]).toEqual(pt(50,20))
    expect(copy.zones.slice(0,2)).toEqual(zones)
    expect(()=>zoneGroup(zones,ids,{ mode:'speed',speed:.2 },.1)).toThrow(/speed zones/)
  })

  it('round-trips an older document with nested extensions and keeps its Zone Set stable', () => {
    const vertices = box()
    vertices[0].extra = 'keep'
    const stations = [{ id:'s',kind:'custom',u:150,v:90,interactionNodeIds:['b'],
      compassStation:{ version:1,type:'storage',vendor:42 } }]
    const action = { actionType:'scan',blockingType:'NONE',vendor:'keep',
      actionParameters:[{ key:'target',value:'bay-4',extra:9 }] }
    const zones = [
      { ...speed,vertices }, blocked,
      { id:'gate',type:'RELEASE',releaseLossBehavior:'EVACUATE',vertices:box(80) },
      { id:'single',type:'DIRECTED',direction:1.75,directedLimitation:'STRICT',vertices:box(130) },
      { id:'lane',type:'BIDIRECTED',direction:-.67,bidirectedLimitation:'SOFT',vertices:box(180) },
      { id:'scan',type:'ACTION',entryActions:[action],duringActions:[],exitActions:[action],vertices:box(230) },
      { id:'faster',type:'PRIORITY',priorityFactor:.82,vertices:box(280) },
      { id:'avoid',type:'PENALTY',penaltyFactor:.75,vertices:box(330) },
      { id:'line',type:'LINE_GUIDED',vertices:box(380) },
      { id:'plan',type:'COORDINATED_REPLANNING',vertices:box(430) },
    ]
    const map = { ...floor,stations,zones }
    const before = structuredClone(map)
    const set = buildZoneSet(map)
    const reopened = readMapFile(JSON.stringify(backup(map)))
    zoneFrame(reopened.zones[0].vertices)
    zoneIssues(reopened)
    routeRestrictions(reopened,[road])
    expect(reopened).toEqual(before)
    expect(buildZoneSet(reopened)).toEqual(set)
    expect(map).toEqual(before)
  })
})
