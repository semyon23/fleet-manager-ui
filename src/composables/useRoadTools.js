import { computed, reactive, ref, watch } from 'vue'
import { buildJunction, junctionAnchor, junctionNetwork, previewJunction } from '../lib/editor/junction'
import { smoothRoad } from '../lib/editor/smoothRoad'

export function useRoadTools({ map, tool, pointer, zoom, snapUV, pathTarget, nodeTangent, roadStepPx,
  reserveNodeIds, applyEdit, commitPath, pushHistory, clientToLayout, startPan, movePan }) {
  const config = reactive({ type:'cross', length:3, angle:0, flip:false, align:true, direction:'both', speed:1 })
  const curve = reactive({ type:'curve', start:'continue', end:'continue', startAngle:0, endAngle:90, bend:39, flip:false })
  const center = ref(null), start = ref(null), end = ref(null)
  const network = computed(() => junctionNetwork(map.value))
  function anchor(pos) {
    const { u,v } = snapUV(pos.x,pos.y)
    return junctionAnchor(network.value,pos,12/zoom.value,{x:u,y:v})
  }
  const junction = computed(() => {
    if (tool.value !== 'junction' || !map.value) return null
    const p = center.value || (pointer.value && anchor(pointer.value))
    return p && previewJunction(network.value,p,config,map.value.meta.resolution)
  })
  const preview = computed(() => {
    if (tool.value !== 'smooth' || !start.value || !map.value) return null
    const b = end.value || (pointer.value && pathTarget(pointer.value))
    if (!b) return null
    const entry = start.value.nodeId && nodeTangent(start.value.nodeId)
    const exit = b.nodeId && nodeTangent(b.nodeId)
    return smoothRoad(start.value,b,curve,roadStepPx.value,entry,exit && { x:-exit.x, y:-exit.y })
  })

  let drag = null
  function reset() {
    center.value = start.value = end.value = drag = null
  }
  watch([tool, () => map.value?.id, () => map.value?.waypoints, () => map.value?.edges], reset)

  // A curve can be drawn by dragging or by picking the two endpoints separately.
  function down(e) {
    if (tool.value !== 'smooth' || e.button !== 0 || e.target.closest('button')) return startPan(e)
    const p = clientToLayout(e.clientX,e.clientY)
    if (!p) return
    e.stopPropagation()
    e.preventDefault()
    // Return keyboard control to the drawing canvas after using the inspector.
    e.currentTarget.focus({ preventScroll:true })
    e.currentTarget.setPointerCapture(e.pointerId)
    drag = { x:e.clientX, y:e.clientY, p:pathTarget(p), handle:e.target.dataset.handle }
  }
  function move(e) {
    if (!drag) return movePan(e)
    if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) return
    const p = clientToLayout(e.clientX,e.clientY)
    if (!p) return
    drag.moved = true
    if (drag.handle && end.value) {
      const key = drag.handle, atStart = key === 'start'
      const origin = atStart ? start.value : end.value
      const dx = (p.x-origin.x)*(atStart ? 1 : -1), dy = (p.y-origin.y)*(atStart ? 1 : -1)
      const span = Math.hypot(end.value.x-start.value.x,end.value.y-start.value.y)
      curve[key] = 'custom'
      curve[key+'Angle'] = Math.round(Math.atan2(-dy,dx)*180/Math.PI)
      curve.bend = Math.min(75,Math.max(10,Math.round(100*Math.hypot(dx,dy)/span)))
      return
    }
    start.value = drag.p
    end.value = pathTarget(p)
  }
  function up(e) {
    if (!drag || e.button !== 0) return
    move(e)
    if (!drag.moved && !drag.handle) {
      if (!start.value) start.value = drag.p
      else end.value = drag.p
    }
    drag = null
  }
  function apply() {
    if (tool.value === 'junction' && center.value && !junction.value.error) {
      if (applyEdit(buildJunction(map.value,junction.value,config,reserveNodeIds)) === false) return
      reset()
    }
    if (tool.value === 'smooth' && end.value && preview.value?.points) {
      if (!commitPath(preview.value,start.value)) return
      pushHistory()
      reset()
    }
  }
  function place(pos) { center.value = anchor(pos) }
  return reactive({ config, curve, center, start, end, junction, preview, reset, down, move, up, apply, place })
}
