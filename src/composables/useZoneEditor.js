import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { dragZone, drawZone, roadZone, validZone, zoneFrame } from '../lib/editor/zoneGeometry'
import { validateZones } from '../lib/vdaLayout'
import { zoneDefaults, zoneTypeMeta } from '../lib/vda5050'
import { defaultZoneLayers, zoneLayer, zoneVisible } from '../lib/zoneLayers'
import { pointInPolygon, signedArea } from '../lib/geometry'

const kinds={'zone':'poly','zone-rect':'rect','zone-circle':'circle','zone-rotated':'rotated'}
const distance=(a,b)=>Math.hypot(a.u-b.u,a.v-b.v)

export function useZoneEditor({map,tool,zoom,clientToLayout,snapUV,nearestNode,commit,notify}) {
  const layers=ref({...defaultZoneLayers})
  const ids=ref([])
  const selectedId=computed({get:()=>ids.value[0] || null,set:id=>{ids.value=id ? [id] : []}})
  const selected=computed(()=>ids.value.length===1 ? map.value?.zones.find(z=>z.id===selectedId.value) : null)
  const type=ref('BLOCKED'), draft=ref(null), cursor=ref(null)
  const drawing=computed(()=>kinds[tool.value])
  const vertices=ref(false), dragged=ref(null), preview=ref([])
  const roadIds=ref(null), width=ref(2.5), speed=ref(.4)
  const roadParams=ref({})
  const rendered=computed(()=>map.value.zones.map(z=>z.id===dragged.value?.id ? dragged.value : z))
  const handles=computed(()=>selected.value && !preview.value.length && zoneVisible(selected.value,layers.value)
    ? dragged.value || selected.value : null)
  let drag=null, lastDrag=0

  function pick(id,append=false) {
    if (!append || !id) { selectedId.value=id; return }
    ids.value=ids.value.includes(id) ? ids.value.filter(key=>key!==id) : [...ids.value,id]
  }
  function at(u,v) {
    let best=null, area=Infinity
    for (const z of map.value.zones) {
      if (!zoneVisible(z,layers.value)) continue
      const poly=z.vertices.map(p=>({x:p.u,y:p.v}))
      if (!pointInPolygon({x:u,y:v},poly)) continue
      const size=Math.abs(signedArea(poly))
      if (size<area) { area=size; best=z.id }
    }
    return best
  }
  function reveal(z) {
    layers.value={...layers.value,zones:true,[zoneLayer(z.type)]:true}
  }
  function snap(x,y) {
    const near=nearestNode(x,y,8/zoom.value)
    return near ? {u:near.x,v:near.y} : snapUV(x,y)
  }
  function newId() {
    const existing=new Set(map.value.zones.map(z=>z.id))
    let i=1
    while (existing.has('z'+String(i).padStart(3,'0'))) i++
    return 'z'+String(i).padStart(3,'0')
  }
  function add(shape) {
    const z={...shape,id:newId()}
    if (!validZone(z.vertices)) return notify('Check for overlapping corners or intersecting sides.')
    commit([...map.value.zones,z])
    cancel()
    tool.value='select'
    reveal(z)
    selectedId.value=z.id
  }
  function place(u,v) {
    const kind=drawing.value
    const points=draft.value?.points || []
    const p={u,v}
    if (kind==='poly' && points.length>=3 && distance(points[0],p)<10/zoom.value) return finish()
    if (points.length && distance(points.at(-1),p)<1e-5) return
    draft.value={kind,points:[...points,p]}
    if (kind!=='poly' && draft.value.points.length===(kind==='rotated'?3:2)) finish()
  }
  function finish() {
    const d=draft.value
    if (!d) return
    if (d.points.length<(['rect','circle'].includes(d.kind)?2:3)) return notify('Add another corner.')
    const polygon=drawZone(d.kind,d.points)
    if (!validZone(polygon)) {
      if (d.kind!=='poly') draft.value={...d,points:d.points.slice(0,-1)}
      return notify('Check the shape. Sides must not overlap or intersect.')
    }
    add({type:type.value,name:'',vertices:polygon,...zoneDefaults(type.value)})
  }
  function doubleClick() {
    const d=draft.value
    if (d?.kind!=='poly' || d.points.length<3) return
    if (d.points.length>3 && distance(d.points.at(-1),d.points.at(-2))<4/zoom.value)
      draft.value={...d,points:d.points.slice(0,-1)}
    finish()
  }
  const shape=computed(()=>{
    if (!draft.value) return null
    const {points,kind}=draft.value
    const poly=drawZone(kind,cursor.value ? [...points,cursor.value] : points)
    if (kind!=='poly' && poly.length>2) poly.push(poly[0])
    return {color:zoneTypeMeta(type.value).color,polyline:poly.map(p=>[p.u,p.v].join(',')).join(' '),points}
  })
  const hint=computed(()=>{
    const n=draft.value?.points.length || 0
    switch (drawing.value) {
      case 'circle': return n ? 'Click to set radius' : 'Click the center'
      case 'rotated': return ['Click the first corner','Set the first side','Click to set depth'][n]
      case 'rect': return n ? 'Click the opposite corner' : 'Click the first corner'
      case 'poly': return n ? n+' corners · Enter to finish · Backspace to remove' : 'Click the first corner'
      default: return ''
    }
  })

  function alongRoad(edges) {
    roadParams.value={}
    roadIds.value=edges.map(e=>e.id)
    type.value='SPEED_LIMIT'
  }
  const road=computed(()=>{
    if (!roadIds.value) return null
    try {
      const z={id:'preview',type:type.value,name:'',...zoneDefaults(type.value),
        vertices:roadZone(map.value,roadIds.value,width.value)}
      if (z.type==='SPEED_LIMIT') {
        if (!Number.isFinite(speed.value) || speed.value<=0) throw Error('Enter a positive speed.')
        z.maximumSpeed=speed.value
      }
      if (z.direction!=null) z.direction=zoneFrame(z.vertices).angle
      Object.assign(z,roadParams.value)
      const {errors}=validateZones({...map.value,zones:[z],waypoints:[],stations:[]})
      return {zone:z,error:errors[0]}
    } catch (error) { return {error:error.message} }
  })

  function update(z) {
    if (z.vertices!==selected.value?.vertices && !validZone(z.vertices)) return notify('Check the zone outline.')
    commit(map.value.zones.map(current=>current.id===z.id ? z : current))
    reveal(z)
  }
  function insert(index) {
    const z=selected.value
    const points=[...z.vertices], a=points[index], b=points[(index+1)%points.length]
    points.splice(index+1,0,{u:(a.u+b.u)/2,v:(a.v+b.v)/2})
    update({...z,vertices:points})
    lastDrag=Date.now()
  }
  function start(event,mode,index) {
    if (event.button!==0 || !selected.value) return
    const p=clientToLayout(event.clientX,event.clientY)
    if (!p) return
    const zone=selected.value
    drag={zone,mode,index,start:{u:p.x,v:p.y},frame:zoneFrame(zone.vertices)}
    window.addEventListener('pointermove',move)
    window.addEventListener('pointerup',end)
    window.addEventListener('pointercancel',stop)
    window.addEventListener('blur',stop)
  }
  function move(event) {
    const p=clientToLayout(event.clientX,event.clientY)
    if (!drag || !p) return
    let target={u:p.x,v:p.y}
    if (drag.mode==='move') {
      const {u,v}=drag.zone.vertices[0]
      const pos=snapUV(u+p.x-drag.start.u,v+p.y-drag.start.v)
      target={u:drag.start.u+pos.u-u,v:drag.start.v+pos.v-v}
    } else if (drag.mode!=='rotate') target=snap(p.x,p.y)
    dragged.value=dragZone(drag.zone,drag,target)
  }
  function end() {
    const z=dragged.value
    const changed=z && z.vertices.some((p,i)=>distance(p,drag.zone.vertices[i])>1e-6)
    stop()
    if (changed) update(z)
  }
  function stop() {
    if (!drag) return
    window.removeEventListener('pointermove',move)
    window.removeEventListener('pointerup',end)
    window.removeEventListener('pointercancel',stop)
    window.removeEventListener('blur',stop)
    lastDrag=Date.now()
    drag=null
    dragged.value=null
  }
  function cancel() {
    stop()
    draft.value=cursor.value=roadIds.value=null
    preview.value=[]
  }
  watch(type,()=>{ roadParams.value={} })
  watch(tool,()=>{ cancel(); lastDrag=0 })
  watch(layers,()=>{
    if (!ids.value.length) return
    const visible=ids.value.filter(id=>{
      const zone=map.value?.zones.find(z=>z.id===id)
      return zone && zoneVisible(zone,layers.value)
    })
    if (visible.length!==ids.value.length) ids.value=visible
  },{deep:true})
  watch(ids,()=>{ stop(); vertices.value=false; preview.value=[] })
  watch(()=>map.value?.zones,()=>{ stop(); roadIds.value=null })
  onBeforeUnmount(stop)
  return {layers,ids,selectedId,selected,type,draft,cursor,drawing,vertices,preview,rendered,handles,shape,hint,
    road,roadIds,roadParams,width,speed,alongRoad,add,at,pick,reveal,snap,place,finish,doubleClick,update,insert,start,cancel,
    dragging:()=>!!drag,justDragged:()=>Date.now()-lastDrag<250}
}
