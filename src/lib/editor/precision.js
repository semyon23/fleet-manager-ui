import { crossing } from '../roadEdit'

export function exactTarget(start, length, angle, resolution, points) {
  if (!start || !Number.isFinite(length) || length <= 0 || !Number.isFinite(angle)) return null
  const rad = (angle % 360) * Math.PI / 180
  const x = start.x + Math.cos(rad) * length / resolution
  const y = start.y - Math.sin(rad) * length / resolution
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null
  const matches = points.filter(p => Math.hypot(p.x-x,p.y-y) < 1e-6)
  if (matches.length > 1) return null
  return { x, y, nodeId: matches[0]?.id, exact: true }
}

// Test only roads under the cursor for crossings. Screen tolerance is independent of zoom.
export function roadSnap(network, cursor, start, tolerance) {
  const close = [], candidates = []
  const distance = p => Math.hypot(cursor.x-p.x,cursor.y-p.y)
  function add(p, kind, priority) {
    const gap = distance(p)
    if (gap <= tolerance) candidates.push({ x:p.x, y:p.y, kind, gap, priority, onRoad:true })
  }
  for (const { a,b,dir,length } of network.roads) {
    const project = p => (p.x-a.x)*dir.x + (p.y-a.y)*dir.y
    const at = t => ({ x:a.x+dir.x*t, y:a.y+dir.y*t })
    const t = project(cursor)
    if (t <= 0 || t >= length || distance(at(t)) > tolerance) continue
    close.push({a,b})
    add(at(length/2),'Midpoint',2)
    if (start) {
      const foot = project(start)
      if (foot > 0 && foot < length && Math.hypot(start.x-at(foot).x,start.y-at(foot).y) > 1e-6)
        add(at(foot),'Perpendicular',1)
    }
    add(at(t),'Road',3)
  }
  for (let i=0; i<close.length; i++) {
    for (let j=0; j<i; j++) {
      const hit = crossing(close[i].a,close[i].b,close[j].a,close[j].b)
      if (hit) add(hit,'Intersection',0)
    }
  }
  return candidates.sort((a,b) => a.priority-b.priority || a.gap-b.gap)[0]
}
