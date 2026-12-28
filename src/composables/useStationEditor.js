import { computed, reactive, ref, watch, nextTick } from 'vue'
import { pixelToWorld, worldToPixel } from '../lib/nav2meta'
import { buildStations, editStations, stationOptions } from '../lib/editor/stations'

export function useStationEditor({map,tool,selectedNodes,choose,applyEdit,reserveNodeIds,newStationId}) {
  const mode = ref('')
  const options = ref(stationOptions())
  const selected = computed(()=>{
    const ids = new Set(selectedNodes.value)
    return (map.value?.stations || []).filter(s=>ids.has(s.id))
  })
  const editing = computed(()=>mode.value==='edit')
  function cancel() { mode.value='' }
  function begin(type) {
    if (!type && !selected.value.length) return
    const first = type ? null : selected.value[0]
    const o = stationOptions(first)
    if (type) {
      o.type=type
      o.id=newStationId()
      o.x=o.y=''
    } else {
      o.columns=selected.value.length
      o.retype=false
    }
    options.value=o
    mode.value=type ? 'create' : 'edit'
  }
  function pin(u,v) {
    const {x,y}=pixelToWorld(map.value.meta,u,v,map.value.height)
    Object.assign(options.value,{x:+x.toFixed(6),y:+y.toFixed(6)})
  }
  const preview = computed(()=>{
    if (!mode.value || !map.value) return null
    const o=options.value
    try {
      if (editing.value) return editStations(map.value,selectedNodes.value,o,reserveNodeIds)
      if (![o.x,o.y].every(Number.isFinite)) return null
      const origin=worldToPixel(map.value.meta,o.x,o.y,map.value.height)
      return buildStations(map.value,origin,o,reserveNodeIds)
    } catch (error) { return {error:error.message} }
  })
  function apply() {
    const draft=preview.value
    if (!draft?.patch) return
    cancel()
    if (applyEdit(draft.patch) === false) return
    choose('select')
    nextTick(()=>{ selectedNodes.value=draft.changed.map(s=>s.id) })
  }
  watch([tool,()=>map.value?.id,()=>map.value?.stations,()=>map.value?.waypoints,()=>map.value?.edges],cancel)
  watch(()=>selectedNodes.value.slice(),()=>{ if (editing.value) cancel() })
  return reactive({mode,editing,selected,options,preview,begin,pin,cancel,apply})
}
