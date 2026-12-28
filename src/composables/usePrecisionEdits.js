import { computed, reactive, ref, watch } from 'vue'
import { placeSelection } from '../lib/editor/placement'
import { editRoad } from '../lib/editor/roadOperations'

export const editLabels = {
  move:'Move', copy:'Copy by distance', mirror:'Mirror', offset:'Offset',
  extend:'Extend', trim:'Trim', branches:'Branch row',
}

function changes(map, patch) {
  const index = m => new Map([...m.waypoints,...m.stations].map(p=>[p.id,p]))
  const old = index(map), next = index({ ...map, ...patch })
  const changed = (p,q) => !q || p.u!==q.u || p.v!==q.v
  if ([...next.values()].some(p => !Number.isFinite(p.u) || !Number.isFinite(p.v)))
    throw Error('Coordinates are out of range.')
  const points = [...next.values()].filter(p=>changed(p,old.get(p.id)))
  const removed = [...old.values()].filter(p=>!next.has(p.id))
  const moved = new Set(points.map(p=>p.id))
  const before = new Map(map.edges.map(e=>[e.id,e]))
  const after = new Map(patch.edges.map(e=>[e.id,e]))
  const lines = (edges,other,nodes) => edges.filter(e=>other.get(e.id)!==e || moved.has(e.from) || moved.has(e.to))
    .map(e=>[nodes.get(e.from),nodes.get(e.to)]).filter(([a,b])=>a && b)
  const movedStations = (patch.stations || []).filter(s=>moved.has(s.id) || s.compassStation!==old.get(s.id)?.compassStation)
  return { patch, points, removed, movedStations, lines:lines(patch.edges,before,next), oldLines:lines(map.edges,after,old) }
}

export function usePrecisionEdits({ map, tool, selectedNodes, selectedEdges, chosenEdges, reserveNodeIds, applyEdit, clearSelection }) {
  const mode = ref('')
  const options = reactive({ withApproaches:false, dx:1, dy:0, axis:'vertical', copy:false, distance:1.5, side:1, reverse:false,
    first:1, spacing:2, count:3, length:2, direction:'both', speed:1, end:'end' })
  const edges = computed(() => selectedEdges.value.length ? selectedEdges.value : chosenEdges.value.map(e=>e.id))
  const points = computed(() => [...new Set([...selectedNodes.value,...chosenEdges.value.flatMap(e=>[e.from,e.to])])])
  const hasApproaches = computed(()=>map.value?.stations.some(s=>points.value.includes(s.id) && s.interactionNodeIds.length))
  const preview = computed(() => {
    if (!map.value || !mode.value) return null
    try {
      const patch = ['move','copy','mirror'].includes(mode.value)
        ? placeSelection(map.value,points.value,mode.value,options)
        : editRoad(map.value,edges.value,mode.value,options,reserveNodeIds)
      return changes(map.value,patch)
    } catch (error) { return { error:error.message } }
  })
  function cancel() { mode.value = '' }
  function begin(next) {
    if (['move','copy','mirror'].includes(next)) {
      options.dx = next==='mirror' ? 0 : 1
      options.dy = 0
      options.copy = false
      options.withApproaches = false
    }
    mode.value = next
  }
  function apply() {
    const patch = preview.value?.patch
    if (!patch) return
    cancel()
    if (applyEdit(patch) === false) return
    clearSelection()
  }
  watch([tool, () => map.value?.id, () => map.value?.edges, () => map.value?.waypoints,
    () => map.value?.stations, () => selectedNodes.value.slice(), () => selectedEdges.value.slice()],cancel)
  return reactive({ mode, options, hasApproaches, preview, begin, cancel, apply })
}
