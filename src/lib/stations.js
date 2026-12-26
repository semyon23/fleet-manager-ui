// The server routes by kind and interactionNodeIds. Geometry is optional COMPASS metadata.
export const stationTypes = [
  ['charge','Charging','charge','#26947c','M1-6 -4 1H0L-1 6 4-1H0Z'],
  ['parking','Parking','parking','#6489b9','M-3 5V-5H1A3 3 0 0 1 1 1H-3'],
  ['loading','Loading','loading','#bd8542','M-5 3V5H5V3M0 2V-5M-3-2 0-5 3-2'],
  ['unloading','Unloading','loading','#bd8542','M-5 3V5H5V3M0-5V2M-3-1 0 2 3-1'],
  ['storage','Storage','custom','#6989ae','M-5-5H5V5H-5ZM-5 0H5M0-5V5','storage'],
  ['conveyor','Conveyor','custom','#528e98','M-4-1H4A2.5 2.5 0 0 1 4 4H-4A2.5 2.5 0 0 1-4-1ZM-2-2V-5H2V-2M-4 1.5H-3M0 1.5H1M4 1.5H4.2','equipment'],
  ['workstation','Workstation','custom','#887aac','M-5 5V-1H5V5M-3-2V-5H3V-2M-5 2H5','equipment'],
  ['waiting','Waiting','parking','#71889d','M-2-4V4M2-4V4'],
  ['custom','Custom','custom','#788aa5','M0-5 5 0 0 5-5 0Z'],
].map(([type,label,kind,color,path,layer='stations'])=>({type,label,kind,color,path,layer}))
const types = new Map(stationTypes.map(t => [t.type,t]))
export const stationSpec = s => s?.compassStation?.version === 1 && types.has(s.compassStation.type) ? s.compassStation : null
export const stationMeta = s => types.get(stationSpec(s)?.type) || types.get(s.kind) || types.get('custom')
export const stationVisible = (s,layers) => !!layers[stationMeta(s).layer]
export const sideVectors = { bottom:[0,1], top:[0,-1], left:[-1,0], right:[1,0] }

export function footprint(s, resolution) {
  const spec = stationSpec(s)
  if (!spec || ![spec.width,spec.length,resolution].every(v => Number.isFinite(v) && v>0) ||
      !Number.isFinite(spec.angle) || !Object.hasOwn(sideVectors,spec.side)) return null
  const w = spec.width/(2*resolution), h = spec.length/(2*resolution)
  const angle = -spec.angle*Math.PI/180
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const [x,y] = sideVectors[spec.side]
  return { s, w, h, angle:spec.angle, color:stationMeta(s).color, x:x*w, y:y*h,
    axes:[[cos,sin],[-sin,cos]], radius:Math.hypot(w,h) }
}

// Separating axes of the two rectangles. A shared boundary is permitted.
export function overlaps(a,b) {
  const dx = a.s.u-b.s.u, dy = a.s.v-b.s.v
  if (Math.abs(dx)>a.radius+b.radius || Math.abs(dy)>a.radius+b.radius) return false
  const extent = (box,x,y) => box.w*Math.abs(box.axes[0][0]*x + box.axes[0][1]*y)
    + box.h*Math.abs(box.axes[1][0]*x + box.axes[1][1]*y)
  return [...a.axes,...b.axes].every(([x,y]) => Math.abs(dx*x+dy*y)<extent(a,x,y)+extent(b,x,y)-1e-6)
}

export function stationOverlaps(stations,resolution) {
  const boxes = stations.map(s=>footprint(s,resolution)).filter(Boolean).sort((a,b)=>a.s.u-a.radius-(b.s.u-b.radius))
  const pairs = []
  for (const [i,a] of boxes.entries()) {
    for (let j=i+1;j<boxes.length;j++) {
      const b = boxes[j]
      if (b.s.u-b.radius>a.s.u+a.radius) break
      if (overlaps(a,b)) pairs.push([a.s,b.s])
    }
  }
  return pairs
}

export function interactionLinks(stations,waypoints) {
  const points = new Map(waypoints.map(p=>[p.id,p]))
  return stations.flatMap(s=> (s.interactionNodeIds || []).filter(id=>points.has(id)).map(id=>({s,p:points.get(id)})))
}

// Keep labels legible at overview zoom. Only compare rectangles on adjacent scan lines.
export function stationLabels(stations,unit,idsOnly=false) {
  const visible=new Set(), rows=new Map()
  const sorted=[...stations].sort((a,b)=>a.u-b.u)
  for (const s of sorted) {
    const row=Math.floor(s.v/unit/15)
    const width=(idsOnly ? s.id : s.name || s.id).length*3.7+3
    const left=s.u/unit-width
    if ([row-1,row,row+1].some(r=>rows.get(r)>left)) continue
    rows.set(row,s.u/unit+width)
    visible.add(s.id)
  }
  return visible
}
