import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

// Keep the exact ID in the URL, independent of the list's free-text search.
export function useLoadFilter() {
  const route = useRoute()
  const router = useRouter()
  const loadId = computed(() => typeof route.query.loadId === 'string' ? route.query.loadId : '')
  function clearLoad() {
    if (loadId.value) router.replace({ query: { ...route.query, loadId: undefined } })
  }
  return { loadId, clearLoad }
}
