import { crossing, reserveEdgeId } from '../roadEdit'
import { footprint, sideVectors, stationOverlaps, stationSpec, stationTypes } from '../stations'
import { attachPoints, junctionNetwork } from './junction'

const rad = degrees => degrees*Math.PI/180
const positive = n => Number.isFinite(n) && n>0
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y)
const EPS = 1e-6

export function stationOptions(s) {
  return {
    type:s?.kind || 'storage', width:1.2, length:1, angle:0, side:'bottom', clearance:.6,
    ...stationSpec(s), rows:1, columns:1, dx:1.5, dy:3, prefix:'', start:1, format:'row',
    id:s?.id || '', name:s?.name || '', approach:!s, heading:'face', fixed:0,
    connect:false, reach:3, speed:1, renumber:false, resize:false, layout:false, withApproaches:true,
  }
}

function profile(s,o) {
  const {type,width,length,angle,side,clearance} = o
  const meta = stationTypes.find(t=>t.type===type)
  if (s.compassStation !== undefined && !stationSpec(s)) throw Error('Unsupported station metadata. Original kept.')
  if (!meta || !positive(width) || !positive(length) || !Number.isFinite(angle) ||
      !Object.hasOwn(sideVectors,side) || !Number.isFinite(clearance) || clearance<0)
    throw Error('Check dimensions, angle and approach distance.')
  return { ...s, kind:meta.kind, compassStation:{ ...stationSpec(s),version:1,type,width,length,angle,side,clearance } }
}

function number(o,i) {
  if (!Number.isInteger(o.columns) || o.columns<1) throw Error('Check columns.')
  if (!Number.isSafeInteger(o.start) || o.start<0 || o.start>999999) throw Error('Check the first number.')
  let row = Math.floor(i/o.columns)+1, letters = ''
  while (row) {
    letters = String.fromCharCode(65+(row-1)%26)+letters
    row = Math.floor((row-1)/26)
  }
  return o.prefix.trim() + (o.format==='row' ? letters+String(o.start+i%o.columns).padStart(2,'0')
    : String(o.start+i).padStart(3,'0'))
}

function position(origin,o,i,resolution) {
  if (!Number.isInteger(o.columns) || o.columns<1 || !positive(o.dx) || !positive(o.dy) || !Number.isFinite(o.angle))
    throw Error('Check columns, spacing and angle.')
  const x = (i%o.columns)*o.dx/resolution, y = Math.floor(i/o.columns)*o.dy/resolution
  const c = Math.cos(rad(o.angle)), s = Math.sin(rad(o.angle))
  return { u:origin.u+x*c+y*s, v:origin.v-x*s+y*c }
}

function checkStations(map,stations,changed) {
  const taken = new Set(map.waypoints.map(p=>p.id))
  const edited = new Set(changed)
  for (const s of stations) {
    if (edited.has(s) && (!s.id || /\s/.test(s.id) || s.id in Object.prototype || s.id==='prototype'))
      throw Error('Enter a unique station ID without spaces.')
    if (taken.has(s.id)) throw Error('ID already used · '+s.id)
    taken.add(s.id)
    if (![s.u,s.v].every(Number.isFinite)) throw Error('Check station coordinates.')
  }
  const pair = stationOverlaps(stations,map.meta.resolution).find(([a,b])=>edited.has(a) || edited.has(b))
  if (pair) throw Error('Overlapping stations · '+pair[0].id+' / '+pair[1].id)
}

export function approachHeading(s,p,mode,fixed) {
  if (mode==='any') return undefined
  if (mode==='fixed' && !Number.isFinite(fixed)) throw Error('Enter a heading.')
  const a = mode==='fixed' ? rad(fixed) : Math.atan2(p.v-s.v,s.u-p.u)+(mode==='back' ? Math.PI : 0)
  return Math.atan2(Math.sin(a),Math.cos(a))
}

function approach(s,resolution) {
  const {side,width,length,angle,clearance} = stationSpec(s)
  const [x,y] = sideVectors[side]
  const c = Math.cos(rad(angle)), sin = Math.sin(rad(angle))
  const dir = { x:x*c+y*sin, y:y*c-x*sin }
  const gap = ((x ? width : length)/2+clearance)/resolution
  return { x:s.u+gap*dir.x, y:s.v+gap*dir.y, dir }
}

// Clip an access segment to the interior of a rotated station.
function crossesBox(a,b,box) {
  let start=0, end=1
  for (const [i,[x,y]] of box.axes.entries()) {
    const half=(i ? box.h : box.w)-EPS
    const at=(a.x-box.s.u)*x+(a.y-box.s.v)*y
    const delta=(b.x-a.x)*x+(b.y-a.y)*y
    if (Math.abs(delta)<EPS) {
      if (Math.abs(at)>=half) return false
      continue
    }
    const t=(-half-at)/delta, u=(half-at)/delta
    start=Math.max(start,Math.min(t,u))
    end=Math.min(end,Math.max(t,u))
    if (start>end) return false
  }
  return true
}

function roadTarget(p,network,reach) {
  const end = { x:p.x+p.dir.x*reach, y:p.y+p.dir.y*reach }
  let best
  for (const {a,b,length,dir} of network.roads) {
    const along=(p.x-a.x)*dir.x+(p.y-a.y)*dir.y
    const gap=Math.abs((p.x-a.x)*dir.y-(p.y-a.y)*dir.x)
    if (gap<EPS && along>=0 && along<=length) return p
    const hit = crossing(p,end,a,b)
    if (hit && (!best || hit.t<best.t)) best=hit
  }
  if (!best) throw Error('No road ahead. Check the approach side and search distance.')
  return best
}

// Only the road end is snapped. Never change the orientation or actions of an existing point.
function addApproaches(map,changed,o,reserve) {
  const res = map.meta.resolution
  const points = changed.map(s=>approach(s,res))
  const network = junctionNetwork(map)
  const roads = []
  const boxes = map.stations.map(s=>footprint(s,res)).filter(Boolean)
  if (o.connect && (!positive(o.reach) || !positive(o.speed))) throw Error('Check road distance and speed.')
  if (o.connect && points.length>100) throw Error('Connect up to 100 stations at once.')
  for (const [i,p] of points.entries()) {
    if (network.points.some(q=>distance(p,q)<EPS) || points.slice(0,i).some(q=>distance(p,q)<EPS))
      throw Error('Approach occupied · '+changed[i].id+'. Link existing points with Pick on map.')
    const q = o.connect ? roadTarget(p,network,o.reach/res) : p
    const obstacle = boxes.find(box=>crossesBox(p,q,box))
    if (obstacle) throw Error('Approach to '+changed[i].id+' crosses '+obstacle.s.id)
    if (!o.connect) continue
    if (map.stations.some(s=>distance(q,{x:s.u,y:s.v})<EPS)) throw Error('Cannot connect through a station.')
    if (roads.some(target=>distance(target,q)<EPS)) throw Error('Overlapping access roads. Check the station rows.')
    roads.push(q)
  }
  const ids = reserve(points.length+roads.length,map)
  const {waypoints,edges,attached,used} = attachPoints(map,roads,()=>ids.splice(0,roads.length))
  const links = []
  for (const [i,p] of points.entries()) {
    const s = changed[i], target = attached[i]
    const onRoad = target && distance(p,roads[i])<EPS
    const id = onRoad ? target : ids[i]
    if (onRoad && map.waypoints.some(w=>w.id===id)) throw Error('Select the existing point with Pick on map.')
    const point = onRoad ? waypoints.find(w=>w.id===id) : {id,name:id,u:p.x,v:p.y}
    point.compassNode ??= {version:1,usage:'waypoint'}
    const theta = approachHeading(s,point,o.heading,o.fixed)
    if (theta!==undefined) point.theta=theta
    if (!onRoad) waypoints.push(point)
    s.interactionNodeIds=[...s.interactionNodeIds,id]
    if (!target || onRoad) continue
    const end = waypoints.find(w=>w.id===target)
    links.push([point,end])
    for (const [from,to] of [[id,target],[target,id]]) {
      edges.push({id:reserveEdgeId(from,to,used),from,to,cost:0,maxSpeed:o.speed})
    }
  }
  return {waypoints,edges,links}
}

export function buildStations(map,origin,o,reserve) {
  const count = o.rows*o.columns
  if (![o.rows,o.columns].every(n=>Number.isInteger(n) && n>0) || count>500)
    throw Error('Use whole rows and columns, up to 500 stations.')
  const changed = Array.from({length:count},(_,i)=>{
    const id = count===1 && o.id.trim() ? o.id.trim() : number(o,i)
    return profile({ id,name:count===1 && o.name.trim() || id,interactionNodeIds:[], ...position(origin,o,i,map.meta.resolution) },o)
  })
  const stations = [...map.stations,...changed]
  checkStations(map,stations,changed)
  const {links=[],...network} = o.approach ? addApproaches({...map,stations},changed,o,reserve) : {}
  return {patch:{stations,...network},changed,links}
}

// Stable map order makes row numbering independent of the order of selection.
export function editStations(map,ids,o,reserve) {
  const selected = new Set(ids)
  const group = map.stations.filter(s=>selected.has(s.id))
  const single = group.length===1
  if (!group.length) throw Error('Select stations.')
  if (!single && !o.layout && !o.renumber && !o.resize && !o.retype) throw Error('Select a change.')
  const rename = new Map(), shifts = new Map()
  const changed = group.map((s,i)=>{
    const id = single ? o.id.trim() : o.renumber ? number(o,i) : s.id
    if (s.id!==id) rename.set(s.id,id)
    let out = {...s,id}
    if (single && o.name!== (s.name || '')) out.name=o.name
    else if (s.name===s.id) out.name=id
    if (single || o.resize || o.retype) {
      const current = stationOptions(s)
      out = profile(out,{...((single || o.resize) ? o : current),type:(single || o.retype) ? o.type : current.type})
    }
    if (o.layout) {
      Object.assign(out,position(group[0],o,i,map.meta.resolution))
      if (o.withApproaches) for (const key of s.interactionNodeIds) {
        if (map.stations.some(other=>other!==s && other.interactionNodeIds.includes(key))) throw Error('Shared approach · '+key)
        shifts.set(key,{du:out.u-s.u,dv:out.v-s.v})
      }
    }
    return out
  })
  const index = new Map(group.map((s,i)=>[s.id,i]))
  const remap = id=>rename.get(id) || id
  const stations = map.stations.map(s=>{
    const i=index.get(s.id)
    const out=changed[i] || s
    if (!out.interactionNodeIds.some(id=>rename.has(id))) return out
    const updated={...out,interactionNodeIds:out.interactionNodeIds.map(remap)}
    if (i!==undefined) changed[i]=updated
    return updated
  })
  const waypoints = map.waypoints.map(p=>{
    const shift=shifts.get(p.id)
    return shift ? {...p,u:p.u+shift.du,v:p.v+shift.dv} : p
  })
  const edges = map.edges.map(e=>{
    if (o.layout && e.trajectory && [e.from,e.to].some(key=>selected.has(key)||shifts.has(key)))
      throw Error('Cannot move a point on a custom trajectory.')
    return rename.has(e.from)||rename.has(e.to) ? {...e,from:remap(e.from),to:remap(e.to)} : e
  })
  if (shifts.size) {
    const fixed=[...waypoints.filter(p=>!shifts.has(p.id)),...stations]
    for (const p of waypoints) {
      if (!shifts.has(p.id)) continue
      if (fixed.some(q=>Math.hypot(q.u-p.u,q.v-p.v)<EPS)) throw Error('Approach occupied · '+p.id)
      fixed.push(p)
    }
  }
  checkStations(map,stations,changed)
  const patch = {stations,edges,waypoints}
  const {links=[],...network} = single && o.approach ? addApproaches({...map,...patch},changed,o,reserve) : {}
  return {patch:{...patch,...network},changed,links,renamed:rename.size}
}
