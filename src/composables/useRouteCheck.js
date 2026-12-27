import { routeRestrictions } from '../lib/editor/zoneChecks'
import { computed, reactive, ref, watch } from 'vue'
import { checkRoute, routeNetwork } from '../lib/editor/routeCheck'

export function useRouteCheck(map, tool) {
  const ids = ref([null, null])
  const pickIndex = ref(0)
  const mode = ref('fastest')
  const compare = ref(false)
  const returning = ref(false)
  const highlight = ref(null)
  const graph = computed(() => routeNetwork(map.value))
  const forward = computed(() => checkRoute(graph.value, ids.value, mode.value))
  const reverse = computed(() => compare.value ? checkRoute(graph.value, [...ids.value].reverse(), mode.value) : null)
  const result = computed(() => returning.value ? reverse.value : forward.value)
  const restrictions = computed(()=>result.value?.ok ? routeRestrictions(map.value,result.value.roads) : [])
  const markers = computed(() => ids.value.map((id, i) => ({
    node: graph.value.nodes.get(id), label: i === 0 ? 'A' : i === ids.value.length - 1 ? 'B' : String(i),
  })).filter(item => item.node))

  function pick(id, index = pickIndex.value) {
    if (index == null) return
    ids.value[index] = id
    const next = ids.value.indexOf(null)
    pickIndex.value = next < 0 ? null : next
  }
  function swap() {
    ids.value.reverse()
    pickIndex.value = ids.value.includes(null) ? ids.value.indexOf(null) : null
  }
  function via(index) {
    if (index == null) {
      pickIndex.value = ids.value.length - 1
      ids.value.splice(pickIndex.value, 0, null)
    } else {
      ids.value.splice(index, 1)
      pickIndex.value = ids.value.includes(null) ? ids.value.indexOf(null) : null
    }
  }
  function clear() {
    ids.value = [null, null]
    pickIndex.value = 0
    compare.value = returning.value = false
    highlight.value = null
  }
  watch([() => ids.value.slice(), mode, compare], () => { returning.value = false })
  watch([() => ids.value.slice(), mode, returning, () => map.value?.version], () => { highlight.value = null })
  watch([tool, () => map.value?.id], clear)
  return reactive({ ids, pickIndex, mode, graph, compare, returning, highlight, forward, reverse, result, restrictions, markers,
    pick, swap, via, clear })
}
