import { unitVector, segmentsIntersect } from '../geometry'
import { crossing, isPlainPoint, reserveEdgeId, connectRoadCrossings } from '../roadEdit'
import { attachPoints, junctionNetwork } from './junction'
import { changeDirection } from './network'

const EPS = 1e-6
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y)
const advance = (p,d,s) => ({ x:p.x+d.x*s, y:p.y+d.y*s })
const normal = d => ({ x:d.y, y:-d.x })
const dot = (a,b) => a.x*b.x+a.y*b.y
const between = (e,a,b) => (e.from===a && e.to===b) || (e.from===b && e.to===a)

// Treat opposing lanes as one physical segment. The first selected lane defines left/right.
export function roadChain(map, ids) {
  const selected = new Set(ids)
  const links = new Map()
  const network = junctionNetwork(map)
  const points = new Map(network.points.map(p => [p.id,p]))
  const seed = map.edges.find(e => e.id===ids[0])
  for (const e of map.edges) {
    if (!selected.has(e.id)) continue
    for (const [a,b] of [[e.from,e.to],[e.to,e.from]]) {
      if (!links.has(a)) links.set(a,new Set())
      links.get(a).add(b)
    }
  }
  const ends = [...links.keys()].filter(id => links.get(id).size===1)
  if (!seed || ends.length!==2 || [...links.values()].some(set => set.size>2))
    throw Error('Select one open chain without forks.')
  const path = []
  let current = ends[0]
  while (current != null) {
    const p = points.get(current)
    if (!p || (path.length && distance(p,path.at(-1))<EPS)) throw Error('Check the selected road points.')
    const next = [...links.get(current)].find(id => id!==path.at(-1)?.id)
    path.push(p)
    current = next
  }
  if (path.length!==links.size) throw Error('Select one continuous road.')
  if (path.findIndex(p=>p.id===seed.from)>path.findIndex(p=>p.id===seed.to)) path.reverse()
  const lanes = map.edges.filter(e => links.get(e.from)?.has(e.to))
  if (lanes.some(e => e.trajectory)) throw Error('Cannot reshape a custom trajectory.')
  return { path, lanes, network }
}

function connected(map, waypoints, added, reserve) {
  const protectedIds = new Set([...map.waypoints,...map.stations].map(p=>p.id))
  const result = connectRoadCrossings({ ...map, waypoints, edges:[...map.edges,...added] },added,reserve,protectedIds)
  if (result.error) throw Error(result.error==='crossing-trajectory'
    ? 'Cannot split a custom trajectory.' : 'Multiple points overlap at a crossing.')
  return { edges:result.edges, waypoints:result.waypoints }
}

function overlaps(a,b,roads) {
  const d = unitVector(a,b)
  if (!d) return true
  const side = p => (p.x-a.x)*d.y-(p.y-a.y)*d.x
  const along = p => (p.x-a.x)*d.x+(p.y-a.y)*d.y
  return roads.some(({a:p,b:q}) => Math.abs(side(p))<EPS && Math.abs(side(q))<EPS &&
    Math.min(along(p),along(q))<distance(a,b)-EPS && Math.max(along(p),along(q))>EPS)
}

export function offsetPath(path,offset,roads) {
  const dirs = path.slice(1).map((p,i) => unitVector(path[i],p))
  // Intersect the two parallel lines at each bend (miter join).
  const shifted = path.map((p,i) => {
    const a = normal(dirs[i-1] || dirs[i]), b = normal(dirs[i] || dirs[i-1])
    const denom = 1+dot(a,b)
    if (denom < .05) throw Error('Bend too tight. Select a shorter section.')
    return advance(p,{x:a.x+b.x,y:a.y+b.y},offset/denom)
  })
  for (let i=0;i<dirs.length;i++) {
    const a=shifted[i], b=shifted[i+1], dir=unitVector(a,b)
    if (!dir || dot(dir,dirs[i])<=0 || (roads && overlaps(a,b,roads)))
      throw Error('Offset folds back or overlaps a road. Change the distance.')
    for (let j=0;j<i-1;j++) if (segmentsIntersect(a,b,shifted[j],shifted[j+1]))
      throw Error('Offset crosses itself. Reduce the distance.')
  }
  return shifted
}

function offsetRoad(map, { path, lanes, network }, options, reserve) {
  if (!(options.distance>0 && Number.isFinite(options.distance))) throw Error('Enter a positive offset.')
  const offset = options.distance * options.side / map.meta.resolution
  const shifted = offsetPath(path,offset,network.roads)
  const ids = reserve(path.length), renamed = new Map(), waypoints = [...map.waypoints]
  const rules = new Map(map.waypoints.map(w => [w.id, w.compassNode]))
  for (const [i,p] of shifted.entries()) {
    const matches = network.points.filter(q => distance(q,p)<EPS)
    if (matches.length>1) throw Error('Ambiguous connection at the offset.')
    const id = matches[0]?.id ?? ids[i]
    renamed.set(path[i].id,id)
    if (!matches.length) {
      const rule = rules.get(path[i].id)
      waypoints.push({id,name:id,u:p.x,v:p.y, ...(rule && {compassNode:{...rule}})})
    }
  }
  // An offset is a new road. Do not duplicate equipment commands onto the new lane.
  const used = new Set(map.edges.map(e=>e.id))
  let added = lanes.map(e => {
    const from = renamed.get(e.from), to = renamed.get(e.to)
    const lane = { ...e, id:reserveEdgeId(from,to,used), from,to }
    delete lane.actions
    return lane
  })
  if (options.reverse) added = changeDirection(added,added.map(e=>e.id),'reverse')
  return connected(map,waypoints,added,reserve)
}

function branches(map, {path,network}, config, reserve) {
  const {count,spacing,length,first,speed,side,direction} = config
  if (!Number.isInteger(count) || count<1 || count>100 || ![spacing,length,speed].every(n=>Number.isFinite(n) && n>0) ||
      !Number.isFinite(first) || first<0) throw Error('Check the distances, speed and count (1–100).')
  const origin = path[0], axis = unitVector(origin,path.at(-1))
  if (!axis || path.slice(1).some((p,i)=>dot(unitVector(path[i],p),axis)<1-1e-8))
    throw Error('Select a straight road for the branch row.')
  const res = map.meta.resolution
  if (first+(count-1)*spacing>distance(origin,path.at(-1))*res+EPS)
    throw Error('Row exceeds the road length. Reduce count or spacing.')
  const used = new Set(map.edges.map(e=>e.id)), ids = reserve(2*count)
  const waypoints = [...map.waypoints], added = []
  function point(p) {
    const hits = network.points.filter(q => distance(q,p)<EPS)
    if (hits.length>1) throw Error('Multiple points overlap. Resolve them first.')
    if (hits.length) return hits[0].id
    const id = ids.shift()
    waypoints.push({id,name:id,u:p.x,v:p.y})
    return id
  }
  function add(from,to) {
    added.push({ id:reserveEdgeId(from,to,used),from,to,cost:0,maxSpeed:speed })
  }
  for (let i=0;i<count;i++) {
    const a = advance(origin,axis,(first+i*spacing)/res)
    const b = advance(a,normal(axis),side*length/res)
    if (overlaps(a,b,network.roads)) throw Error('A branch overlaps an existing road.')
    const base=point(a), tip=point(b)
    if (direction!=='in') add(base,tip)
    if (direction!=='out') add(tip,base)
  }
  return connected(map,waypoints,added,reserve)
}

// Find the first crossing seen from the chosen end, outward for Extend, inward for Trim.
function resize(map, { path, lanes, network }, mode, options, reserve) {
  const chain = options.end==='start' ? path : [...path].reverse()
  const tip = chain[0], neighbour = chain[1]
  const selected = new Set(lanes)
  const others = network.roads.filter(r => !selected.has(r.edge))
  if (others.some(r=>r.a.id===tip.id || r.b.id===tip.id))
    throw Error('This end is connected. Select a free end or a longer section.')
  const extend = mode==='extend'
  const reach = network.points.reduce((n,p) => Math.max(n,distance(p,tip)),0)+1
  const scan = extend ? [tip,advance(tip,unitVector(neighbour,tip),reach)] : chain
  let hit, index
  for (let i=1;i<scan.length && !hit;i++) {
    const a=scan[i-1], b=scan[i]
    for (const r of others) {
      const p=crossing(a,b,r.a,r.b)
      if (p && p.t>EPS && (!hit || p.t<hit.t)) hit=p
    }
    if (hit) index=i
  }
  if (!hit) throw Error('No usable intersection from this end.')
  if (!extend && distance(hit,chain.at(-1))<EPS) {
    // Removing the entire selection is safe only when it ends at a real junction.
    const last = chain.at(-1).id
    const neighbours = new Set(others.filter(r=>r.a.id===last || r.b.id===last)
      .map(r=>r.a.id===last ? r.b.id : r.a.id))
    if (neighbours.size<2) throw Error('No usable intersection from this end.')
  }
  if (extend) {
    if (overlaps(tip,hit,others)) throw Error('Extension overlaps another road.')
    const { attached,edges,waypoints,used } = attachPoints(map,[hit],reserve)
    for (const lane of lanes.filter(e=>between(e,tip.id,neighbour.id))) {
      const [from,to] = lane.from===tip.id ? [attached[0],tip.id] : [tip.id,attached[0]]
      const extra = { ...lane, id:reserveEdgeId(from,to,used), from,to,cost:0 }
      delete extra.actions
      edges.push(extra)
    }
    return {waypoints,edges}
  }

  const removed = new Set(chain.slice(0,index).map(p=>p.id))
  const boundary = chain[index]
  const atNode = distance(hit,boundary)<EPS
  const fixed = map.stations.flatMap(s=>[s.id,...s.interactionNodeIds])
  if (fixed.some(id=>removed.has(id)) || map.waypoints.some(p=>removed.has(p.id) && !isPlainPoint(p)))
    throw Error('Trim would remove a station link or a point with properties.')
  const cut = [], keep = []
  for (const e of map.edges) {
    if (!removed.has(e.from) && !removed.has(e.to)) { keep.push(e); continue }
    if (!selected.has(e) || e.actions?.length || e.trajectory)
      throw Error('Trim would remove a connection, action or custom trajectory.')
    if (!atNode && between(e,chain[index-1].id,boundary.id)) cut.push(e)
    else if (e.cost || Object.keys(e).some(key=>!['from','to','id','maxSpeed','cost','actions'].includes(key)))
      throw Error('Trim would discard a road with special properties.')
  }
  const base = { ...map, edges:keep, waypoints:map.waypoints.filter(p=>!removed.has(p.id)) }
  const { waypoints,edges,attached } = attachPoints(base,[hit],reserve)
  for (const e of cut) edges.push({ ...e, from:removed.has(e.from)?attached[0]:e.from, to:removed.has(e.to)?attached[0]:e.to })
  return { waypoints, edges }
}

export function editRoad(map, ids, mode, options, reserve) {
  const chain = roadChain(map,ids)
  if (mode==='offset') return offsetRoad(map,chain,options,reserve)
  if (mode==='branches') return branches(map,chain,options,reserve)
  return resize(map,chain,mode,options,reserve)
}
