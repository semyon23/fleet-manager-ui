import { occupiedTest } from './image'

export function rectangle(a,b) {
  return { x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), width:Math.abs(a.x-b.x)+1, height:Math.abs(a.y-b.y)+1 }
}

export function contains(r,p) {
  return p.x >= r.x && p.x < r.x+r.width && p.y >= r.y && p.y < r.y+r.height
}

function stamp(write,p,size,square) {
  const offset = (size-1)/2
  for (let y=0; y<size; y++) {
    for (let x=0; x<size; x++) {
      if (square || (x-offset)**2 + (y-offset)**2 <= size*size/4)
        write(p.x+x-Math.floor(offset),p.y+y-Math.floor(offset))
    }
  }
}

function stroke(points,write,size,square) {
  let prev = points[0]
  stamp(write,prev,size,square)
  for (const p of points.slice(1)) {
    const dx=p.x-prev.x, dy=p.y-prev.y
    const n=Math.max(Math.abs(dx),Math.abs(dy))
    for (let i=1; i<=n; i++)
      stamp(write,{x:Math.round(prev.x+dx*i/n),y:Math.round(prev.y+dy*i/n)},size,square)
    prev=p
  }
}

function polygon(points,write) {
  const ys=points.map(p=>p.y)
  const bottom=Math.max(...ys)
  for (let y=Math.min(...ys); y<bottom; y++) {
    const cuts=[]
    points.forEach((a,i)=>{
      const b=points[(i+1)%points.length]
      if ((a.y>y) !== (b.y>y)) cuts.push(a.x+(b.x-a.x)*(y-a.y)/(b.y-a.y))
    })
    cuts.sort((a,b)=>a-b)
    for (let i=0; i<cuts.length; i+=2)
      for (let x=Math.ceil(cuts[i]); x<cuts[i+1]; x++) write(x,y)
  }
  stroke([...points,points[0]],write,1,true)
}

function fill(pixels,width,area,p,value) {
  if (!contains(area,p)) return
  const original=pixels[p.y*width+p.x]
  if (original===value) return
  const queue=new Int32Array(area.width*area.height)
  let end=0
  function visit(x,y) {
    const i=y*width+x
    if (pixels[i]!==original || !contains(area,{x,y})) return
    pixels[i]=value
    queue[end++]=i
  }
  visit(p.x,p.y)
  for (let k=0; k<end; k++) {
    const x=queue[k]%width, y=Math.floor(queue[k]/width)
    visit(x-1,y)
    visit(x+1,y)
    visit(x,y-1)
    visit(x,y+1)
  }
}

export function paint(source,map,{tool,points,value,size=1,square=false,selection}) {
  const area=selection || { x:0,y:0,width:map.width,height:map.height }
  if (!Number.isInteger(size) || size<1 || size>100) throw Error('Use a brush size of 1–100 px.')
  const pixels=source.slice()
  const write=(x,y)=>{ if (contains(area,{x,y})) pixels[y*map.width+x]=value }
  if (tool==='fill') fill(pixels,map.width,area,points[0],value)
  else if (tool==='polygon') polygon(points,write)
  else if (tool==='rectangle') {
    const r=rectangle(points[0],points.at(-1))
    for (let y=r.y; y<r.y+r.height; y++)
      for (let x=r.x; x<r.x+r.width; x++) write(x,y)
  } else stroke(points,write,size,square)
  return pixels
}

// Use eight neighbours so a diagonal wall stays connected. Never clip a component at the selection.
export function noiseMask(pixels,{width,height,meta},selection,limit) {
  if (!Number.isInteger(limit) || limit<1 || limit>10000) throw Error('Choose a limit of 1–10000 pixels.')
  const occupied=occupiedTest(meta)
  const state=new Uint8Array(pixels.length)
  const queue=new Int32Array(pixels.length)
  let count=0, groups=0
  for (let seed=0; seed<pixels.length; seed++) {
    if (state[seed] || !occupied(pixels[seed])) continue
    let end=1, inside=true
    state[seed]=1
    queue[0]=seed
    for (let k=0; k<end; k++) {
      const x=queue[k]%width, y=Math.floor(queue[k]/width)
      if (selection && !contains(selection,{x,y})) inside=false
      for (let v=Math.max(0,y-1); v<=Math.min(height-1,y+1); v++) {
        for (let u=Math.max(0,x-1); u<=Math.min(width-1,x+1); u++) {
          const i=v*width+u
          if (!state[i] && occupied(pixels[i])) {
            state[i]=1
            queue[end++]=i
          }
        }
      }
    }
    if (!inside || end>limit) continue
    for (let k=0; k<end; k++) state[queue[k]]=2
    count+=end
    groups++
  }
  return { state,count,groups }
}
