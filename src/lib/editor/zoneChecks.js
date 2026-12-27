import { pointInPolygon, polygonsOverlap } from '../geometry'
import { footprint } from '../stations'
import { zoneTypeMeta } from '../vda5050'

const EPS=1e-8
const xy=p=>({x:p.u,y:p.v})

function bounds(poly) {
  const x=poly.map(p=>p.x), y=poly.map(p=>p.y)
  return {left:Math.min(...x),right:Math.max(...x),top:Math.min(...y),bottom:Math.max(...y)}
}

function regions(map) {
  return (map.zones || []).filter(z=>z.vertices.length>=3).map(zone=>{
    const poly=zone.vertices.map(xy)
    return {zone,poly,...bounds(poly)}
  })
}

// Split at all crossings, then classify each interval. A concave zone may be visited twice.
export function insideLength(a,b,region) {
  const {left,right,top,bottom,poly}=region
  if (Math.max(a.u,b.u)<left || Math.min(a.u,b.u)>right ||
      Math.max(a.v,b.v)<top || Math.min(a.v,b.v)>bottom) return 0
  const dx=b.u-a.u, dy=b.v-a.v
  const length=Math.hypot(dx,dy)
  if (length<EPS) return 0
  const cuts=[0,1], boundary=[]
  for (const [i,p] of poly.entries()) {
    const q=poly[(i+1)%poly.length]
    const x=q.x-p.x, y=q.y-p.y, u=p.x-a.u, v=p.y-a.v
    const det=dx*y-dy*x
    if (Math.abs(det)<EPS) {
      if (Math.abs(u*dy-v*dx)>EPS) continue
      const t=(u*dx+v*dy)/(length*length)
      const end=t+(x*dx+y*dy)/(length*length)
      const lo=Math.max(0,Math.min(t,end)), hi=Math.min(1,Math.max(t,end))
      if (hi>lo) { cuts.push(lo,hi); boundary.push([lo,hi]) }
      continue
    }
    const t=(u*y-v*x)/det, k=(u*dy-v*dx)/det
    if (t>0 && t<1 && k>=-EPS && k<=1+EPS) cuts.push(t)
  }
  cuts.sort((x,y)=>x-y)
  let total=0
  for (let i=1;i<cuts.length;i++) {
    const dt=cuts[i]-cuts[i-1], t=cuts[i]-dt/2
    if (dt<EPS || boundary.some(([lo,hi])=>t>=lo && t<=hi)) continue
    if (pointInPolygon({x:a.u+dx*t,y:a.v+dy*t},poly)) total+=dt*length
  }
  return total
}

function directionConflict(zone,a,b) {
  if (!Number.isFinite(zone.direction) || !['DIRECTED','BIDIRECTED'].includes(zone.type)) return false
  const angle=Math.atan2(a.v-b.v,b.u-a.u)-zone.direction
  if (zone.type==='DIRECTED' && Math.cos(angle)<=EPS) return true
  return (zone.type==='BIDIRECTED' || zone.directedLimitation==='STRICT') && Math.abs(Math.sin(angle))>EPS
}

function description(zone) {
  if (zone.type==='SPEED_LIMIT') return zone.maximumSpeed+' m/s'
  if (zone.type==='RELEASE') return 'Permission required'
  return zoneTypeMeta(zone.type).label
}

export function routeRestrictions(map,roads) {
  const areas=regions(map)
  const hits=new Map()
  for (const [index,{a,b,edge}] of roads.entries()) {
    if (edge.trajectory) continue
    for (const region of areas) {
      const length=insideLength(a,b,region)*map.meta.resolution
      if (length<=EPS) continue
      const z=region.zone
      const row=hits.get(z.id) || {id:z.id,name:z.name || z.id,rule:description(z),length:0,index,
        blocked:z.type==='BLOCKED', permission:z.type==='RELEASE', conflict:false}
      row.length+=length
      if (!row.conflict && directionConflict(z,a,b)) {
        row.conflict=true
        row.index=index
      }
      hits.set(z.id,row)
    }
  }
  return [...hits.values()]
}

function stationCorners(box) {
  const {s,w,h,axes:[a,b]}=box
  return [[-w,-h],[w,-h],[w,h],[-w,h]].map(([x,y])=>({
    x:s.u+x*a[0]+y*b[0], y:s.v+x*a[1]+y*b[1],
  }))
}

function speedOverlap(a,b) {
  if (a.right<=b.left || b.right<=a.left || a.bottom<=b.top || b.bottom<=a.top) return false
  const enters=(r,s)=>r.zone.vertices.some((p,i)=>insideLength(p,r.zone.vertices[(i+1)%r.poly.length],s)>EPS)
  if (enters(a,b) || enters(b,a)) return true
  // Coincident edges can enclose a shared area without a crossing.
  return a.poly.some((p,i)=>{
    const q=a.poly[(i+1)%a.poly.length]
    const len=Math.hypot(q.x-p.x,q.y-p.y)
    if (len<EPS) return false
    return [-1,1].some(sign=>{
      const mid={x:(p.x+q.x)/2+sign*(q.y-p.y)*EPS/len,y:(p.y+q.y)/2-sign*(q.x-p.x)*EPS/len}
      return pointInPolygon(mid,a.poly) && pointInPolygon(mid,b.poly)
    })
  })
}

export function zoneIssues(map) {
  const areas=regions(map)
  if (!areas.length) return []
  const issues=[]
  const nodes=new Map([...map.waypoints,...map.stations].map(p=>[p.id,p]))
  const roads=map.edges.map(edge=>({edge,a:nodes.get(edge.from),b:nodes.get(edge.to)}))
    .filter(r=>r.a && r.b)
  const speeds=areas.filter(r=>r.zone.type==='SPEED_LIMIT')
  for (const [i,a] of speeds.entries()) {
    for (const b of speeds.slice(i+1)) {
      if (speedOverlap(a,b)) issues.push({kind:'zone',id:a.zone.id,message:
        a.zone.id+' / '+b.zone.id+' · Overlapping speed limits · '+description(a.zone)+' / '+description(b.zone)})
    }
  }
  for (const region of areas) {
    const {zone,poly}=region
    if (!['BLOCKED','DIRECTED','BIDIRECTED'].includes(zone.type)) continue
    const blocked=zone.type==='BLOCKED'
    for (const {edge,a,b} of roads) {
      if (edge.trajectory || (!blocked && !directionConflict(zone,a,b))) continue
      if (insideLength(a,b,region)>EPS) issues.push({kind:'edge',id:edge.id,
        message:edge.id+' · '+(blocked ? 'Crosses blocked zone ' : 'Direction conflict · ')+zone.id})
    }
    if (!blocked) continue
    for (const station of map.stations) {
      const box=footprint(station,map.meta?.resolution)
      if (box && !pointInPolygon(xy(station),poly) && polygonsOverlap(stationCorners(box),poly))
        issues.push({kind:'node',id:station.id,message:station.id+' · Footprint touches blocked zone '+zone.id})
      const direct=roads.some(r=>r.a===station || r.b===station)
      if (direct) continue
      for (const id of station.interactionNodeIds || []) {
        const point=nodes.get(id)
        if (!point) continue
        if (pointInPolygon(xy(point),poly) || insideLength(station,point,region)>EPS)
          issues.push({kind:'node',id,message:station.id+' · Check approach '+id+' through '+zone.id})
      }
    }
  }
  for (const {edge} of roads) if (edge.trajectory) issues.push({kind:'edge',id:edge.id,
    message:edge.id+' · Custom trajectory · Zone crossings not checked'})
  return issues
}
