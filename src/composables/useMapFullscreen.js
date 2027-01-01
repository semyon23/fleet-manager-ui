import { inject, onBeforeUnmount } from 'vue'
import { useEventListener } from '@vueuse/core'

export function useMapFullscreen() {
  const fullscreen = inject('mapFullscreen')
  const root = document.documentElement
  let requested = false

  function exitFullscreen() {
    fullscreen.value = false
    if (requested && document.fullscreenElement === root) document.exitFullscreen().catch(() => {})
    requested = false
  }

  async function toggleFullscreen() {
    if (fullscreen.value) return exitFullscreen()
    fullscreen.value = true
    // Keep the same monitoring layout inside the tab if the browser blocks fullscreen.
    if (document.fullscreenElement || !root.requestFullscreen) return
    requested = true
    try {
      await root.requestFullscreen()
      if (!requested && document.fullscreenElement === root) await document.exitFullscreen()
    } catch { requested = false }
  }

  useEventListener(document, 'fullscreenchange', () => {
    if (requested && document.fullscreenElement !== root) exitFullscreen()
  })
  useEventListener(window, 'keydown', event => {
    if (!fullscreen.value || event.key !== 'Escape') return
    event.stopImmediatePropagation()
    exitFullscreen()
  }, { capture: true })
  onBeforeUnmount(exitFullscreen)
  return { fullscreen, toggleFullscreen, exitFullscreen }
}
