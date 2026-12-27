import { corridorPolygonPx } from '../geometry'
import { footprint } from '../stations'
import { checkSize, cellValue } from './image'

const EPS=1e-8
function wrap(angle) {
  const turn=2*Math.PI
  const a=angle%turn
  if (a>Math.PI) return a-turn
  return a< -Math.PI ? a+turn : a
}

function checkFrame(map) {
  if (map.meta.origin[2]) throw Error('A rotated map origin requires a frame conversion. Original kept.')
}

function checkCrop(map,r) {
  const res=map.meta.resolution
  const nodes=new Map([...map.waypoints,...map.stations].map(p=>[p.id,{x:p.u,y:p.v}]))
  function check(id,x,y,dx=0,dy=0) {
    if (x-dx<r.x-EPS || x+dx>r.x+r.width+EPS || y-dy<r.y-EPS || y+dy>r.y+r.height+EPS)
      throw Error('Crop would cut '+id+'. Enlarge the selection.')
  }
  for (const [id,p] of nodes) check(id,p.x,p.y)
  for (const z of map.zones) for (const p of z.vertices) check(z.id,p.u,p.v)
  for (const s of map.stations) {
    const f=footprint(s,res)
    if (!f && s.compassStation) throw Error('Cannot verify the footprint of '+s.id+'.')
    if (!f) continue
    const extent=i=>Math.abs(f.axes[0][i])*f.w+Math.abs(f.axes[1][i])*f.h
    check(s.id,s.u,s.v,extent(0),extent(1))
  }
  for (const e of map.edges) {
    if (e.trajectory) throw Error('Cannot crop a map with custom trajectories.')
    const a=nodes.get(e.from), b=nodes.get(e.to), c=e.corridor
    if (!c || !a || !b) continue
    for (const p of corridorPolygonPx(a,b,c.leftWidth/res,c.rightWidth/res)) check(e.id,p.x,p.y)
  }
}

function frameMeta(meta,x,y) {
  const origin=[x,y,...meta.origin.slice(2)]
  const out={...meta,origin}
  if (meta.raw) out.raw={...meta.raw,origin}
  return out
}

function transformGraph(map,transform) {
  return {
    waypoints:map.waypoints.map(transform),
    stations:map.stations.map(transform),
    zones:map.zones.map(z=>({...z,vertices:z.vertices.map(transform)})),
  }
}

// The frame is in old image coordinates. Its lower-left corner becomes the new origin.
export function reframe(map,pixels,r) {
  checkFrame(map)
  const {x,y,width,height}=r
  checkSize(width,height)
  if (![x,y].every(Number.isInteger)) throw Error('Use whole pixels for the frame.')
  const crop=x>=0 && y>=0 && x+width<=map.width && y+height<=map.height
  const extend=x<=0 && y<=0 && x+width>=map.width && y+height>=map.height
  if (crop && extend) throw Error('The image already has this size.')
  if (!crop && !extend) throw Error('Choose a frame inside or around the whole image.')
  if (crop) checkCrop(map,r)
  const out=new Uint16Array(width*height)
  if (extend) out.fill(cellValue(map.meta,'unknown'))
  const left=Math.max(0,x), right=Math.min(map.width,x+width)
  for (let v=Math.max(0,y); v<Math.min(map.height,y+height); v++) {
    const row=v*map.width
    out.set(pixels.subarray(row+left,row+right),(v-y)*width+left-x)
  }
  const {origin,resolution}=map.meta
  const meta=frameMeta(map.meta,origin[0]+x*resolution,origin[1]+(map.height-y-height)*resolution)
  const graph=transformGraph(map,p=>({...p,u:p.u-x,v:p.v-y}))
  return {pixels:out,patch:{...graph,width,height,meta}}
}

export function extendedFrame(map,{left,right,top,bottom}) {
  if (![left,right,top,bottom].every(v=>Number.isInteger(v) && v>=0))
    throw Error('Use non-negative whole pixels for each side.')
  return {x:-left,y:-top,width:map.width+left+right,height:map.height+top+bottom}
}

export function alignmentAngle(a,b) {
  if (Math.hypot(a.x-b.x,a.y-b.y)<2) throw Error('Choose two different points along the wall.')
  const angle=Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI
  return angle-Math.round(angle/90)*90
}

// Rotate around the map centre. Sample pixel centres without interpolating obstacle classes.
export function rotateMap(map,pixels,degrees) {
  checkFrame(map)
  if (!Number.isFinite(degrees) || degrees%360===0) throw Error('Choose a non-zero angle.')
  if (map.edges.some(e=>e.trajectory)) throw Error('Cannot rotate a map with custom trajectories.')
  degrees%=360
  const angle=degrees*Math.PI/180
  const cos=degrees%90 ? Math.cos(angle) : Math.round(Math.cos(angle))
  const sin=degrees%90 ? Math.sin(angle) : Math.round(Math.sin(angle))
  const w=map.width, h=map.height
  const width=Math.ceil(Math.abs(w*cos)+Math.abs(h*sin)-EPS)
  const height=Math.ceil(Math.abs(w*sin)+Math.abs(h*cos)-EPS)
  checkSize(width,height)
  const out=new Uint16Array(width*height)
  if (degrees%90) out.fill(cellValue(map.meta,'unknown'))
  for (let v=0; v<height; v++) {
    const y=v+.5-height/2
    for (let u=0; u<width; u++) {
      const x=u+.5-width/2
      const col=Math.floor(w/2+x*cos-y*sin), row=Math.floor(h/2+x*sin+y*cos)
      if (col>=0 && row>=0 && col<w && row<h) out[v*width+u]=pixels[row*w+col]
    }
  }
  function position(p) {
    const x=p.u-w/2, y=p.v-h/2
    return {...p,u:width/2+x*cos+y*sin,v:height/2-x*sin+y*cos}
  }
  const graph=transformGraph(map,position)
  for (const p of [...graph.waypoints,...graph.stations]) {
    if (Number.isFinite(p.theta)) p.theta=wrap(p.theta+angle)
    const ellipse=p.allowedDeviationXY
    if (ellipse) p.allowedDeviationXY={...ellipse,theta:wrap(ellipse.theta+angle)}
    if (p.compassStation) {
      if (!footprint(p,map.meta.resolution)) throw Error('Cannot rotate the footprint of '+p.id+'.')
      p.compassStation={...p.compassStation,angle:wrap((p.compassStation.angle+degrees)*Math.PI/180)*180/Math.PI}
    }
  }
  for (const z of graph.zones) {
    if (Number.isFinite(z.direction)) z.direction=wrap(z.direction+angle)
  }
  graph.edges=map.edges.map(e=>Number.isFinite(e.orientation) && e.orientationType==='GLOBAL'
    ? {...e,orientation:wrap(e.orientation+angle)} : e)
  const {origin,resolution}=map.meta
  const meta=frameMeta(map.meta,origin[0]+(w-width)*resolution/2,origin[1]+(h-height)*resolution/2)
  return {pixels:out,patch:{...graph,width,height,meta},copyOnly:!!(degrees%90)}
}
