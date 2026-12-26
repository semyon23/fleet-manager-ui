import { onBeforeUnmount } from 'vue'

// Animate only while the wheel moves. The point under the cursor stays fixed.
export function useEditorCamera(graph, zoom, clientToLayout) {
  let frame = 0, distance = 0, anchor, pan
  function stopZoom() {
    cancelAnimationFrame(frame)
    frame = distance = 0
  }
  function step() {
    if (!graph.value || !anchor) return stopZoom()
    const delta = Math.abs(distance) < 0.008 ? distance : distance * 0.36
    distance -= delta
    const scale = Math.min(200, Math.max(0.1, zoom.value * Math.exp(delta)))
    const k = zoom.value / scale
    const v = graph.value.getViewBox()
    const x = n => anchor.x + (n - anchor.x) * k
    const y = n => anchor.y + (n - anchor.y) * k
    graph.value.setViewBox({ left: x(v.left), right: x(v.right), top: y(v.top), bottom: y(v.bottom) })
    frame = distance ? requestAnimationFrame(step) : 0
  }
  function wheel(e) {
    if (e.ctrlKey || !graph.value) return
    e.preventDefault()
    anchor = clientToLayout(e.clientX, e.clientY)
    distance -= Math.min(0.35, Math.max(-0.35, e.deltaY * (e.deltaMode ? 0.04 : 0.0015)))
    if (!frame) frame = requestAnimationFrame(step)
  }
  function startPan(e) {
    if (e.button !== 1) return
    e.stopPropagation()
    e.preventDefault()
    stopZoom()
    pan = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function movePan(e) {
    if (!pan) return
    if (!(e.buttons & 4)) { pan = null; return }
    e.stopPropagation()
    graph.value?.panBy({ x: e.clientX - pan.x, y: e.clientY - pan.y })
    pan = { x: e.clientX, y: e.clientY }
  }
  onBeforeUnmount(stopZoom)
  return { wheel, startPan, movePan, stopZoom }
}
