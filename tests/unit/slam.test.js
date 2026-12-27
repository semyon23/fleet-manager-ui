import { describe, expect, it } from 'vitest'
import { parsePGM } from '../../src/lib/pgm'
import { parseNav2Meta, serializeNav2Meta, pixelToWorld } from '../../src/lib/nav2meta'
import { buildZoneSet } from '../../src/lib/vdaLayout'
import { cellValue, occupiedTest, pgmBlob, TRANSPARENT } from '../../src/lib/slam/image'
import { paint, noiseMask } from '../../src/lib/slam/paint'
import { alignmentAngle, extendedFrame, reframe, rotateMap } from '../../src/lib/slam/geometry'

const map={
  id:'floor',name:'Floor',width:80,height:60,
  meta:{resolution:.1, origin:[-2,1,0],raw:{custom:'keep'},other:5},
  waypoints:[{id:'p',u:25,v:22,theta:0,allowedDeviationXY:{a:.2,b:.1,theta:0,ext:1},actions:[{actionId:'1'}]}],
  stations:[{id:'s',u:52,v:33,kind:'custom',interactionNodeIds:['p'],
    compassStation:{version:1,type:'storage',width:1,length:2,angle:30,side:'top',vendor:2}}],
  edges:[{id:'e',from:'p',to:'s',orientation:0,orientationType:'GLOBAL',corridor:{leftWidth:.5,rightWidth:.35},speed:1}],
  zones:[{id:'z',type:'DIRECTED',direction:0,directedLimitation:'STRICT',extra:12,
    vertices:[{u:10,v:20,custom:'keep'},{u:12,v:15},{u:18,v:20}]}],
}
const raster=new Uint16Array(map.width*map.height).map((_,i)=>i%256)
const pos=(m,p)=>pixelToWorld(m.meta,p.u,p.v,m.height)
const box={x:5,y:5,width:65,height:50}

describe('SLAM samples and files',()=>{
  it('keeps the first binary sample, including ASCII whitespace, for LF and CRLF headers',()=>{
    for (const end of ['\n','\r\n']) for (const value of [9,10,13,32]) {
      const header=new TextEncoder().encode(['P5','2 1','255',''].join(end))
      expect([...parsePGM(new Uint8Array([...header,value,99]).buffer).gray]).toEqual([value,99])
    }
  })
  it('rejects truncated images instead of turning missing pixels into obstacles',()=>{
    for (const text of ['P5\n2 1\n255\nX','P2\n3 1\n255\n123 3'])
      expect(()=>parsePGM(new TextEncoder().encode(text).buffer)).toThrow()
  })
  it('round-trips the grayscale samples and the YAML extensions',async()=>{
    const blob=pgmBlob(raster,map)
    expect([...parsePGM(await blob.arrayBuffer()).gray]).toEqual([...raster])
    const meta=parseNav2Meta(serializeNav2Meta({...map.meta,image:'floor.pgm'}))
    expect(meta.raw.custom).toBe('keep')
    expect(meta.origin).toEqual(map.meta.origin)
  })
  it('uses the conventional trinary gray or chooses one between the actual thresholds',()=>{
    expect(cellValue({},'unknown')).toBe(205)
    const m={freeThresh:.25,occupiedThresh:.65}
    const gray=cellValue(m,'unknown')
    expect(1-gray/255).toBeGreaterThan(.25)
    expect(1-gray/255).toBeLessThan(.65)
    expect(cellValue({...m,negate:1},'unknown')).toBe(255-gray)
    expect(occupiedTest({negate:1})(255)).toBe(true)
    expect(occupiedTest({negate:1})(0)).toBe(false)
    expect(()=>cellValue({freeThresh:.6,occupiedThresh:.5},'occupied')).toThrow()
  })
  it('distinguishes raw occupancy from grayscale and scale transparency',()=>{
    const raw={mode:'raw',negate:1}
    expect(['free','occupied','unknown'].map(k=>cellValue(raw,k))).toEqual([0,100,255])
    expect(occupiedTest(raw)(99)).toBe(false)
    expect(cellValue({mode:'scale'},'unknown')).toBe(TRANSPARENT)
    expect(()=>pgmBlob(new Uint16Array([TRANSPARENT]),{width:1,height:1})).toThrow(/transparency/)
  })
})

describe('Drawing and cleanup',()=>{
  const grid={width:10,height:10,meta:{}}
  const source=new Uint16Array(100).fill(254)
  const p=(x,y)=>({x,y})
  const draw=(tool,points,opts={})=>paint(source,grid,{tool,points,value:0,...opts})
  it('joins pointer events and only paints inside the selection',()=>{
    const result=draw('brush',[p(0,5),p(9,5)],{size:3,square:true,selection:{x:4,y:3,width:2,height:4}})
    expect([...result].filter(v=>v===0)).toHaveLength(6)
    expect(source.every(v=>v===254)).toBe(true)
    expect(draw('line',[p(0,0),p(9,9)]).filter(v=>v===0)).toHaveLength(10)
  })
  it('clips square and round brushes at borders and preserves neighboring rows',()=>{
    const round=draw('brush',[p(4,4)],{size:5})
    const square=draw('brush',[p(4,4)],{size:5,square:true})
    expect(round[22]).toBe(254)
    expect(square[22]).toBe(0)
    expect(draw('brush',[p(0,0)],{size:5})[9]).toBe(254)
  })
  it('fills only connected pixels of exactly the chosen shade',()=>{
    const wall=draw('rectangle',[p(5,9),p(4,0)])
    const result=paint(wall,grid,{tool:'fill',value:205,points:[p(1,1)]})
    expect(result.filter(v=>v===205)).toHaveLength(40)
    expect(result[4]).toBe(0)
    expect(result[6]).toBe(254)
  })
  it('fills concave polygons and their edges without filling the notch',()=>{
    const result=draw('polygon',[p(1,1),p(8,1),p(8,4),p(4,4),p(4,8),p(1,8)])
    expect(result[81]).toBe(0)
    expect(result[33]).toBe(0)
    expect(result[66]).toBe(254)
  })
  it('does not cut a diagonal wall or a group crossing the selection',()=>{
    const pixels=source.slice()
    for (const i of [11,22,33,44,55,16,17,61]) pixels[i]=0
    const mask=noiseMask(pixels,grid,{x:0,y:0,width:7,height:7},2)
    expect(mask.count).toBe(1)
    expect(mask.state[61]).toBe(2)
    expect(noiseMask(pixels,grid,null,2)).toMatchObject({groups:2,count:3})
    expect(pixels[61]).toBe(0)
  })
})

describe('Frame transformations',()=>{
  it('crops without changing world coordinates, links, extensions or Zone Set',()=>{
    const before=structuredClone(map)
    const {patch,pixels}=reframe(map,raster,box)
    const result={...map,...patch}
    expect(pixels[0]).toBe(raster[405])
    expect(pos(result,result.waypoints[0])).toEqual(pos(map,map.waypoints[0]))
    expect(result.stations[0].compassStation).toEqual(map.stations[0].compassStation)
    expect(result.meta.raw.custom).toBe('keep')
    expect(result.zones[0].vertices[0].custom).toBe('keep')
    expect(buildZoneSet(result)).toEqual(buildZoneSet(map))
    expect(map).toEqual(before)
  })
  it('preserves all samples and coordinates after extension and inverse cropping',()=>{
    const frame=extendedFrame(map,{left:3,right:7,top:4,bottom:9})
    const {patch,pixels}=reframe(map,raster,frame)
    expect(pixels[0]).toBe(205)
    expect(patch.meta.origin[1]).toBeCloseTo(.1)
    const restored=reframe({...map,...patch},pixels,{x:3,y:4,width:80,height:60})
    expect(restored.pixels).toEqual(raster)
    expect(restored.patch.waypoints).toEqual(map.waypoints)
    expect(restored.patch.stations).toEqual(map.stations)
  })
  it('protects the full station footprint, zone vertices and road corridors',()=>{
    expect(()=>reframe(map,raster,{...box,width:50})).toThrow(/cut s/)
    expect(()=>reframe(map,raster,{...box,x:14})).toThrow(/cut z/)
    const m={...map,edges:[{...map.edges[0],corridor:{leftWidth:3,rightWidth:1}}]}
    expect(()=>reframe(m,raster,box)).toThrow(/cut e/)
  })
  it('rotates headings, footprints and global orientations but leaves path angles unchanged',()=>{
    const edges=[...map.edges,{orientation:.13},{orientation:.21,orientationType:'TANGENTIAL'}]
    const {patch,pixels,copyOnly}=rotateMap({...map,edges},raster,90)
    expect(copyOnly).toBe(false)
    expect(patch).toMatchObject({width:60,height:80})
    expect(pixels[0]).toBe(raster[79])
    expect(patch.waypoints[0]).toMatchObject({u:22,v:55,theta:Math.PI/2,allowedDeviationXY:{theta:Math.PI/2,ext:1}})
    expect(patch.stations[0].compassStation.angle).toBeCloseTo(120)
    expect(patch.zones[0].direction).toBeCloseTo(Math.PI/2)
    expect(patch.edges.map(e=>e.orientation)).toEqual([Math.PI/2,.13,.21])
    const back=rotateMap({...map,...patch},pixels,270)
    expect(back.pixels).toEqual(raster)
    expect(back.patch.waypoints).toEqual(map.waypoints)
  })
  it('expands angled copies without inventing intermediate gray levels',()=>{
    const {pixels,copyOnly}=rotateMap(map,new Uint16Array(raster.length).fill(27),-17)
    expect(copyOnly).toBe(true)
    expect(new Set(pixels)).toEqual(new Set([205,27]))
    expect(alignmentAngle({x:0,y:0},{x:10,y:1})).toBeCloseTo(5.71)
    expect(alignmentAngle({x:0,y:0},{x:1,y:10})).toBeCloseTo(-5.71)
  })
  it('keeps unsupported geometry intact instead of guessing its frame',()=>{
    expect(()=>rotateMap({...map,edges:[{trajectory:{}}]},raster,90)).toThrow(/custom/)
    expect(()=>reframe({...map,meta:{...map.meta,origin:[0,0,.5]}},raster,box)).toThrow(/origin/)
    expect(()=>extendedFrame(map,{left:0,right:-2,top:0,bottom:9})).toThrow()
  })
})
