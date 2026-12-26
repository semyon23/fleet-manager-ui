import { copyPoints, pastePoints } from './selection'

const wrap = a => Math.atan2(Math.sin(a),Math.cos(a))

// Mirror in the selection's bounding box. Map Y points up, image V points down.
export function placeSelection(map, ids, mode, options) {
  const clip = copyPoints(map,ids)
  const points = [...clip.waypoints,...clip.stations]
  if (!points.length) throw Error('Select points or a road.')
  const selected = new Set(ids)
  const copy = mode === 'copy' || (mode === 'mirror' && options.copy)
  const mirror = mode === 'mirror'
  const vertical = options.axis === 'vertical'
  const { dx, dy } = options
  if (![dx,dy].every(Number.isFinite)) throw Error('Enter X and Y distances.')
  if (!mirror && !dx && !dy) throw Error('Enter a non-zero distance.')
  if (!copy && map.edges.some(e => e.trajectory && (selected.has(e.from) || selected.has(e.to))))
    throw Error('Cannot move a point on a custom trajectory.')

  const source = copy ? pastePoints(map,clip,0) : clip
  const axis = vertical ? 'u' : 'v'
  const coords = points.map(p => p[axis])
  const sum = Math.min(...coords) + Math.max(...coords)
  const reflect = a => wrap((vertical ? Math.PI : 0)-a)
  function move(p) {
    const out = { ...p }
    if (mirror) {
      out[axis] = sum-p[axis]
      if (p.theta != null) out.theta = reflect(p.theta)
      if (p.allowedDeviationXY) out.allowedDeviationXY = { ...p.allowedDeviationXY, theta:reflect(p.allowedDeviationXY.theta) }
    }
    out.u += dx/map.meta.resolution
    out.v -= dy/map.meta.resolution
    return out
  }
  function orient(e) {
    if (!mirror) return e
    const out = { ...e }
    if (e.orientation != null) out.orientation = e.orientationType === 'TANGENTIAL' ? -e.orientation : reflect(e.orientation)
    if (e.corridor) out.corridor = { ...e.corridor, leftWidth:e.corridor.rightWidth, rightWidth:e.corridor.leftWidth }
    return out
  }
  const moved = new Map([...source.waypoints,...source.stations].map(p => [p.id,move(p)]))
  const occupied = [...map.waypoints,...map.stations].filter(p => !moved.has(p.id))
  for (const p of moved.values()) {
    if (occupied.some(q => Math.hypot(q.u-p.u,q.v-p.v)<1e-6)) throw Error('A point already exists at the target. Change the offset.')
  }
  const update = key => copy ? [...map[key],...source[key].map(p => moved.get(p.id))]
    : map[key].map(p => moved.get(p.id) || p)
  const edges = copy ? [...map.edges,...source.edges.map(orient)]
    : map.edges.map(e => selected.has(e.from) && selected.has(e.to) ? orient(e) : e)
  return { waypoints:update('waypoints'), stations:update('stations'), edges }
}
