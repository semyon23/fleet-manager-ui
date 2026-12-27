import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { isSimplePolygon } from '../lib/geometry'
import { readImage, encodeImage, exportRaster, cellValue, TRANSPARENT } from '../lib/slam/image'
import { paint, rectangle, noiseMask } from '../lib/slam/paint'
import { alignmentAngle, extendedFrame, reframe, rotateMap } from '../lib/slam/geometry'

export function useSlamEditor({ map, tool, visible, clientToLayout, commit, saveCopy, notify }) {
  const active = computed(()=>tool.value==='background' && !!map.value)
  const pixels = shallowRef(null)
  const error = ref('')
  const mode = ref('pan')
  const selection = ref(null)
  const points = ref([])
  const cursor = ref(null)
  const dragging = ref(false)
  const size = ref(5), square = ref(false)
  const kind = ref('occupied'), sample = ref(null)
  const limit = ref(3), angle = ref(90)
  const margins = reactive({ left:10, right:10, top:10, bottom:10 })
  const preview = shallowRef(null)
  const drawing = computed(()=>active.value && visible.value && !!pixels.value && mode.value!=='pan')
  const hint = computed(()=>{
    if (preview.value) return 'Check the preview · Esc to cancel'
    if (!drawing.value) return 'Drag to pan · Choose a SLAM tool'
    return ({
      polygon:'Click corners · Enter to finish · Backspace to remove',
      align:'Pick two points along a wall to align it with the nearest axis',
      pick:'Click to sample a cell', fill:'Click a connected area of equal gray value',
      select:'Drag a rectangle to limit editing or crop the map',
    })[mode.value] || 'Drag to draw · Middle button to pan · Esc to cancel'
  })

  function cancel() {
    points.value=[]
    dragging.value=false
    preview.value=null
  }
  function choose(next) {
    cancel()
    cursor.value=null
    mode.value=next
    if (next!=='pan') visible.value=true
  }
  function reset() {
    choose('pan')
    selection.value=null
    sample.value=null
    kind.value='occupied'
  }
  let cachedUrl
  watch([active,()=>map.value?.id],reset)
  watch([active,()=>map.value?.id,()=>map.value?.pgmDataUrl],async ([enabled,id,url],_,onCleanup)=>{
    error.value=''
    if (enabled && cachedUrl===url && pixels.value) return
    pixels.value=null
    if (!enabled) return
    let stale=false
    onCleanup(()=>{ stale=true })
    try {
      const loaded=await readImage(map.value)
      if (!stale) { pixels.value=loaded; cachedUrl=url }
    } catch (e) {
      if (!stale) error.value=e.message
    }
  },{ immediate:true })
  watch(map,(_,old)=>{
    cancel()
    if (old?.width!==map.value?.width || old?.height!==map.value?.height) selection.value=null
  })
  watch(visible,show=>{ if (!show) choose('pan') })
  watch([limit,angle,margins],()=>{ preview.value=null },{flush:'sync'})

  function apply(next,patch={},copyOnly=false,url) {
    const pgmDataUrl=url || encodeImage(next,map.value)
    if (copyOnly) return saveCopy({...map.value,...patch,pgmDataUrl})
    if (!patch.width && pgmDataUrl===map.value.pgmDataUrl) return
    commit({...patch,pgmDataUrl})
    pixels.value=next
    cachedUrl=pgmDataUrl
    if (patch.width) reset()
    cancel()
  }

  function draw() {
    try {
      if (mode.value==='polygon' && !isSimplePolygon(points.value))
        return notify('Choose at least three corners without intersecting sides.')
      const paintKind=mode.value==='eraser' ? 'free' : kind.value
      const value=paintKind==='sample' ? sample.value : cellValue(map.value.meta,paintKind)
      const next=paint(pixels.value,map.value,{tool:mode.value,points:points.value,value,
        size:size.value,square:square.value,selection:selection.value})
      if (next.some((v,i)=>v!==pixels.value[i])) apply(next)
      cancel()
    } catch (e) { notify(e.message) }
  }
  function location(e) {
    const p=clientToLayout(e.clientX,e.clientY)
    if (!p) return null
    const {width,height}=map.value
    if (!dragging.value && (p.x<0 || p.y<0 || p.x>=width || p.y>=height)) return null
    return { x:Math.min(width-1,Math.max(0,Math.floor(p.x))),y:Math.min(height-1,Math.max(0,Math.floor(p.y))) }
  }
  function down(e) {
    if (e.button!==0 || preview.value || dragging.value) return
    const p=location(e)
    if (!p) return
    e.currentTarget.focus({preventScroll:true})
    cursor.value=p
    if (mode.value==='pick') {
      sample.value=pixels.value[p.y*map.value.width+p.x]
      kind.value='sample'
      return choose('brush')
    }
    if (mode.value==='polygon') {
      const first=points.value[0]
      const last=points.value.at(-1)
      if (last && last.x===p.x && last.y===p.y) return
      if (points.value.length>=3 && p.x===first.x && p.y===first.y) return draw()
      points.value.push(p)
      return
    }
    if (mode.value==='align') {
      if (!points.value.length) return points.value.push(p)
      try {
        angle.value=+alignmentAngle(points.value[0],p).toFixed(5)
        choose('pan')
        showPreview('rotate')
      } catch (e) { notify(e.message) }
      return
    }
    points.value=[p]
    if (mode.value==='fill') return draw()
    dragging.value=true
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e) {
    const p=location(e)
    cursor.value=p
    if (!dragging.value || !p) return
    const last=points.value.at(-1)
    if (p.x===last.x && p.y===last.y) return
    if (mode.value==='brush' || mode.value==='eraser') points.value.push(p)
    else points.value=[points.value[0],p]
  }
  function up(e) {
    if (!dragging.value || e.button!==0) return
    move(e)
    dragging.value=false
    if (mode.value==='select') {
      selection.value=rectangle(points.value[0],points.value.at(-1))
      choose('pan')
    } else draw()
  }
  function key(e) {
    if (!active.value) return false
    if (e.key==='Escape') {
      if (preview.value || points.value.length) cancel()
      else if (mode.value!=='pan') choose('pan')
      else if (selection.value) selection.value=null
      else return false
    } else if (mode.value==='polygon' && points.value.length && e.target.tagName!=='INPUT') {
      if (e.key==='Enter') draw()
      else if (e.key==='Backspace') points.value.pop()
      else return false
    } else return false
    e.preventDefault()
    return true
  }

  function showPreview(operation) {
    choose('pan')
    visible.value=true
    const m=map.value, data=pixels.value
    if (!data) return
    try {
      if (operation==='clean') {
        const {state,count,groups}=noiseMask(data,m,selection.value,limit.value)
        if (!count) return notify('No isolated obstacles found.')
        const mask=new Uint16Array(data.length).fill(TRANSPARENT)
        for (let i=0; i<data.length; i++) if (state[i]===2) mask[i]=255
        preview.value={ operation,state,count,groups,mask:encodeImage(mask,m) }
        return
      }
      const result=operation==='rotate' ? rotateMap(m,data,angle.value)
        : reframe(m,data,operation==='crop' ? selection.value : extendedFrame(m,margins))
      preview.value={...result,operation,url:encodeImage(result.pixels,result.patch)}
    } catch (e) { notify(e.message) }
  }
  function confirm() {
    const p=preview.value
    if (!p) return
    try {
      if (p.operation==='clean') {
        const free=cellValue(map.value.meta,'free')
        apply(pixels.value.map((v,i)=>p.state[i]===2 ? free : v))
      } else apply(p.pixels,p.patch,p.copyOnly,p.url)
    } catch (e) { notify(e.message) }
  }
  async function download(format) {
    const source=map.value
    try {
      const data=pixels.value && cachedUrl===source.pgmDataUrl ? pixels.value : await readImage(source)
      exportRaster(source,data,format)
    } catch (e) { notify(e.message) }
  }
  return reactive({ active,transparent:computed(()=>pixels.value?.includes(TRANSPARENT)),ready:computed(()=>!!pixels.value),drawing,error,mode,kind,size,square,sample,
    cursor,points,selection,limit,angle,margins,preview,hint,
    choose,down,move,up,cancel,key,finish:draw,showPreview,confirm,download })
}
