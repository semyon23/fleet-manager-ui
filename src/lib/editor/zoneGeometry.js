import { isSimplePolygon } from '../geometry'
import { roadChain, offsetPath } from './roadOperations'

const EPS = 1e-6
const xy = p => ({ x:p.u, y:p.v })
const distance = (a,b) => Math.hypot(a.u-b.u,a.v-b.v)
const wrap = a => Math.atan2(Math.sin(a),Math.cos(a))

export function validZone(vertices) {
  return vertices.every((p,i) => Number.isFinite(p.u) && Number.isFinite(p.v) &&
    distance(p,vertices[(i+1)%vertices.length])>EPS) && isSimplePolygon(vertices.map(xy))
}

export function drawZone(kind,points) {
  const [a,b,c] = points
  if (kind==='poly' || !b) return points
  if (kind==='rect') {
    const u=Math.min(a.u,b.u), v=Math.min(a.v,b.v)
    const right=Math.max(a.u,b.u), bottom=Math.max(a.v,b.v)
    return [{u,v},{u:right,v},{u:right,v:bottom},{u,v:bottom}]
  }
  const length=distance(a,b)
  if (kind==='circle') {
    return Array.from({length:48},(_,i)=>{
      const t=i*Math.PI/24
      return {u:a.u+length*Math.cos(t),v:a.v+length*Math.sin(t)}
    })
  }
  if (!c || length<EPS) return [a,b]
  const x=(a.v-b.v)/length, y=(b.u-a.u)/length
  const depth=(c.u-a.u)*x+(c.v-a.v)*y
  const far=p=>({u:p.u+depth*x,v:p.v+depth*y})
  return [a,b,far(b),far(a)]
}

export function roadZone(map,ids,width) {
  if (!Number.isFinite(width) || width<=0) throw Error('Enter a positive width.')
  const {path}=roadChain(map,ids)
  const half=width/(2*map.meta.resolution)
  const contour=[...offsetPath(path,half),...offsetPath(path,-half).reverse()]
  if (!isSimplePolygon(contour)) throw Error('Zone folds over itself. Reduce the width.')
  return contour.map(p=>({u:p.x,v:p.y}))
}

// Recover the local axes from the stored polygon, without adding shape metadata.
export function zoneFrame(vertices) {
  const [a,b]=vertices
  if (!b) return null
  const angle=Math.atan2(a.v-b.v,b.u-a.u)
  const cos=Math.cos(angle), sin=Math.sin(angle)
  const local=vertices.map(p=>({x:p.u*cos-p.v*sin,y:p.u*sin+p.v*cos}))
  const xs=local.map(p=>p.x), ys=local.map(p=>p.y)
  const left=Math.min(...xs), top=Math.min(...ys)
  const width=Math.max(...xs)-left, height=Math.max(...ys)-top
  const x=left+width/2, y=top+height/2
  const center={u:x*cos+y*sin,v:y*cos-x*sin}
  const radius=distance(center,a)
  const circle=vertices.length>=12 && vertices.every(p=>Math.abs(distance(p,center)-radius)<EPS)
  return { ...center, width, height, angle, radius:circle ? radius : null }
}

export function framePoint(frame,x,y) {
  const c=Math.cos(frame.angle), s=Math.sin(frame.angle)
  return {u:frame.u+x*c+y*s,v:frame.v-x*s+y*c}
}

export function transformZone(zone,frame,patch) {
  const next={...frame,...patch}
  const sx=next.width/frame.width, sy=next.height/frame.height
  const c=Math.cos(frame.angle), s=Math.sin(frame.angle)
  const vertices=zone.vertices.map(p=>{
    const du=p.u-frame.u, dv=p.v-frame.v
    return {...p,...framePoint(next,(du*c-dv*s)*sx,(du*s+dv*c)*sy)}
  })
  const out={...zone,vertices}
  if (patch.angle!=null && Number.isFinite(zone.direction))
    out.direction=wrap(zone.direction+patch.angle-frame.angle)
  return out
}

export function dragZone(zone,drag,target) {
  const {mode,frame,start,index}=drag
  if (mode==='vertex') return {...zone,vertices:zone.vertices.map((p,i)=>i===index ? {...p,...target} : p)}
  if (mode==='move') {
    const du=target.u-start.u, dv=target.v-start.v
    return {...zone,vertices:zone.vertices.map(p=>({...p,u:p.u+du,v:p.v+dv}))}
  }
  if (mode==='rotate') {
    const bearing=p=>Math.atan2(frame.v-p.v,p.u-frame.u)
    return transformZone(zone,frame,{angle:frame.angle+bearing(target)-bearing(start)})
  }
  if (frame.radius) {
    const factor=Math.max(EPS,distance(frame,target))/frame.radius
    return transformZone(zone,frame,{width:frame.width*factor,height:frame.height*factor})
  }
  const [x,y]=index
  const du=target.u-frame.u, dv=target.v-frame.v
  const c=Math.cos(frame.angle), s=Math.sin(frame.angle)
  const width=x ? Math.max(EPS,x*(du*c-dv*s)+frame.width/2) : frame.width
  const height=y ? Math.max(EPS,y*(du*s+dv*c)+frame.height/2) : frame.height
  const center=framePoint(frame,x*(width-frame.width)/2,y*(height-frame.height)/2)
  return transformZone(zone,frame,{...center,width,height})
}

export function zoneGroup(zones,ids,options,resolution) {
  const {mode,dx,dy,speed,prefix,axis}=options
  const selected=new Set(ids)
  const group=zones.filter(z=>selected.has(z.id))
  if (!group.length) throw Error('Select zones.')
  if (mode==='speed' && (!Number.isFinite(speed) || speed<=0 || group.some(z=>z.type!=='SPEED_LIMIT')))
    throw Error('Select speed zones and enter a positive speed.')
  if (mode==='rename' && !prefix.trim()) throw Error('Enter a name prefix.')
  if (['copy','move','mirror'].includes(mode) && ![dx,dy].every(Number.isFinite)) throw Error('Check the offset.')
  if (['copy','move'].includes(mode) && !dx && !dy) throw Error('Enter a non-zero offset.')
  const key=axis==='vertical' ? 'u' : 'v'
  const coords=group.flatMap(z=>z.vertices.map(p=>p[key]))
  const sum=Math.min(...coords)+Math.max(...coords)
  const used=new Set(zones.map(z=>z.id))
  let n=1
  const changed=group.map((z,i)=>{
    if (mode==='speed') return {...z,maximumSpeed:speed}
    const serial=String(i+1).padStart(2,'0')
    if (mode==='rename') return {...z,name:prefix.trim()+serial}
    const out={...z}
    if (mode==='copy') {
      do { out.id='z'+String(n++).padStart(3,'0') } while (used.has(out.id))
      used.add(out.id)
      if (z.name) out.name=z.name+' copy'
    }
    out.vertices=z.vertices.map(p=>{
      const q={...p}
      if (mode==='mirror') q[key]=sum-p[key]
      q.u+=dx/resolution
      q.v-=dy/resolution
      return q
    })
    if (mode==='mirror' && Number.isFinite(z.direction))
      out.direction=wrap((key==='u' ? Math.PI : 0)-z.direction)
    return out
  })
  const byId=new Map(changed.map(z=>[z.id,z]))
  const result=mode==='copy' ? [...zones,...changed] : zones.map(z=>byId.get(z.id) || z)
  return {zones:result,changed}
}
