import { reactive, ref, watchPostEffect } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

// Keep only display preferences in the originating history entry. Data is always fetched again.
export function useListReturn(key, fields, hasRows) {
  const { position, lists } = window.history.state || {}
  const saved = lists?.[key]
  const state = reactive(fields)
  if (saved) Object.assign(state, saved.fields)

  const list = ref(null)
  if (saved && hasRows) {
    const stop = watchPostEffect(() => {
      if (!list.value || !hasRows()) return
      list.value.scrollTo(saved.left, saved.top)
      stop()
    })
  }
  onBeforeRouteLeave(() => {
    const history = window.history
    // On browser Back/Forward the destination is already the current entry.
    if (history.state?.position !== position) return
    const snapshot = {
      fields: JSON.parse(JSON.stringify(state)),
      left: list.value?.scrollLeft || 0,
      top: list.value?.scrollTop || 0,
    }
    history.replaceState({ ...history.state, lists: { ...history.state.lists, [key]: snapshot } }, '')
  })
  return list
}
