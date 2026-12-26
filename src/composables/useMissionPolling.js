import { ref, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'

const key = 'fm.missions.pollSeconds'
export const MISSION_INTERVALS = [1, 2, 3, 5, 10, 30]
export const missionSeconds = ref(3)
try {
  const saved = Number(localStorage.getItem(key))
  if (MISSION_INTERVALS.includes(saved)) missionSeconds.value = saved
} catch { /* Use the default when browser storage is disabled. */ }

export function setMissionSeconds(seconds) {
  if (!MISSION_INTERVALS.includes(seconds)) return
  missionSeconds.value = seconds
  try { localStorage.setItem(key, String(seconds)) } catch { /* Current session only. */ }
}

// Wait for the full response before scheduling the next request. Discard old selections.
export function useMissionPolling(enabled, load) {
  const visible = useDocumentVisibility()
  const revision = ref(0)
  watch([enabled, visible, missionSeconds, revision], ([on, visibility], _, cleanup) => {
    if (!on || visibility === 'hidden') return
    let stopped = false
    let timer
    cleanup(() => { stopped = true; clearTimeout(timer) })
    async function refresh() {
      const again = await load(() => stopped)
      if (!stopped && again !== false) timer = setTimeout(refresh, missionSeconds.value * 1000)
    }
    refresh()
  }, { immediate: true })
  return () => { revision.value++ }
}
