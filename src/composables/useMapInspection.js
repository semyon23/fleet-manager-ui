import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { inspectionIndex, objectsAt } from '../lib/mapInspection'

export function useMapInspection(map, plane, padding, unit, focus) {
  const inspecting = ref(false)
  const item = shallowRef(null)
  const hits = shallowRef([])
  const flash = shallowRef(null)
  const index = computed(() => map.value && inspectionIndex(map.value))
  const highlight = computed(() => item.value || flash.value)
  let timer

  function mode(enabled) {
    inspecting.value = enabled
    item.value = null
    hits.value = []
    flash.value = null
    clearTimeout(timer)
  }
  function locate(target) {
    mode(false)
    flash.value = target
    focus(target)
    timer = setTimeout(() => { flash.value = null }, 2200)
  }
  function pick(target, move = true) {
    if (!target) return
    inspecting.value = true
    item.value = target
    if (move) hits.value = []
    focus(target)
  }
  function restoreStation(id) {
    const target = index.value?.nodes.get(id)
    if (target?.kind !== 'station') return
    // Keep the restored camera, including a manual pan after selecting the station.
    mode(true)
    item.value = target
  }
  function inspectAt(event, layers) {
    const matrix = plane.value?.getScreenCTM()
    if (!matrix || !index.value) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    hits.value = objectsAt(index.value, { x: point.x - padding, y: point.y - padding }, unit.value, layers)
    item.value = hits.value[0] || null
    if (item.value) focus(item.value)
  }
  watch(map, () => mode(false), { flush: 'sync' })
  useEventListener('keydown', event => {
    if (event.key === 'Escape' && inspecting.value) mode(false)
  })
  onBeforeUnmount(() => clearTimeout(timer))
  return { inspecting, item, hits, highlight, index, mode, locate, pick, inspectAt, restoreStation }
}
