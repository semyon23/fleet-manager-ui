import { ref, watch } from 'vue'

const key = 'fm.events.pollSeconds'
export const EVENT_INTERVALS = [1, 2, 5, 10, 30]
export const eventSeconds = ref(5)
try {
  const saved = Number(localStorage.getItem(key))
  if (EVENT_INTERVALS.includes(saved)) eventSeconds.value = saved
} catch { /* Browser storage is optional. */ }

export function setEventSeconds(seconds) {
  if (!EVENT_INTERVALS.includes(seconds)) return
  eventSeconds.value = seconds
  try { localStorage.setItem(key, String(seconds)) } catch { /* Session only. */ }
}

// Both the global alarm store and mounted journals use the same interval.
export function startEventPolling(refresh) {
  let timer
  function restart() {
    clearInterval(timer)
    if (document.visibilityState === 'hidden') return
    refresh()
    timer = setInterval(refresh, eventSeconds.value * 1000)
  }
  const stop = watch(eventSeconds, restart)
  document.addEventListener('visibilitychange', restart)
  restart()
  return () => {
    stop()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', restart)
  }
}
