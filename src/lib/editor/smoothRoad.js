import { sampleArc, unitVector } from '../geometry'

// Tangents point along the direction of travel. Headings are in degrees, Y up.
function tangent(mode, angle, axis, chord, continuation) {
  if (mode === 'continue' && continuation) return continuation
  if (mode === 'custom') return { x:Math.cos(angle*Math.PI/180), y:-Math.sin(angle*Math.PI/180) }
  const horizontal = mode === 'continue' ? axis : mode === 'horizontal'
  return horizontal ? { x: Math.sign(chord.x) || 1, y:0 } : { x:0, y: Math.sign(chord.y) || 1 }
}

export function smoothRoad(a, b, config, step, entry, exit) {
  const chord = unitVector(a,b)
  if (!chord || !(step > 0)) return { error: 'Pick two different points.' }
  const span = Math.hypot(b.x-a.x,b.y-a.y)
  const controls = []
  let points
  if (config.type === 'uturn') {
    const arc = { cx:(a.x+b.x)/2, cy:(a.y+b.y)/2, r:span/2, a0:Math.atan2(-chord.y,-chord.x),
      sweep: config.flip ? -Math.PI : Math.PI }
    if (arc.r*Math.PI/step > 2000) return { error: 'Increase point spacing.' }
    points = sampleArc(arc,step,Math.PI/24)
  } else {
    if (['start','end'].some(key => config[key]==='custom' && !Number.isFinite(config[key+'Angle']))) {
      return { error: 'Enter the tangent angle.' }
    }
    const dirA = tangent(config.start,config.startAngle,Math.abs(chord.x)>1e-6,chord,entry)
    const dirB = tangent(config.end,config.endAngle,Math.abs(chord.y)<1e-6,chord,exit)
    const arm = span * config.bend/100
    const c = { x:a.x+arm*dirA.x, y:a.y+arm*dirA.y }
    const d = { x:b.x-arm*dirB.x, y:b.y-arm*dirB.y }
    controls.push(c,d)
    // Bound the step using the cubic derivative. Keep small turns smooth at coarse spacing.
    const n = Math.max(12, Math.ceil(3*Math.max(arm,Math.hypot(d.x-c.x,d.y-c.y))/step))
    if (n>2000) return { error: 'Increase point spacing.' }
    points = Array.from({length:n+1}, (_,i) => {
      const t=i/n, s=1-t
      const at = k => s**3*a[k]+3*s*s*t*c[k]+3*s*t*t*d[k]+t**3*b[k]
      return { x:at('x'), y:at('y') }
    })
  }
  points[0] = a
  points[points.length-1] = b
  let length = 0
  for (let i=1;i<points.length;i++) {
    const dx=points[i].x-points[i-1].x, dy=points[i].y-points[i-1].y
    if (dx*chord.x+dy*chord.y < -1e-6 || Math.hypot(dx,dy)<1e-6) {
      return { controls, end:b, error:'Curve folds back. Change the headings or reduce the bend.' }
    }
    length += Math.hypot(dx,dy)
  }
  return { points, controls, length, end:b, radius: config.type==='uturn' ? span/2 : null }
}
