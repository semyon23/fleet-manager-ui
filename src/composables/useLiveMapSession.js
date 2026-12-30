import { onBeforeRouteLeave, useRoute } from 'vue-router'
import { useEventListener } from '@vueuse/core'
import { getBaseUrl, getMockMode } from '../api/client'
import { cameraSnapshot, restoreCamera, resumeView, viewSnapshot } from '../lib/liveMapSession'

function read(key) {
  try { return JSON.parse(sessionStorage.getItem(key)) }
  catch { return null }
}

function write(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)) }
  catch { /* Storage is optional in private or restricted browser sessions. */ }
}

export function useLiveMapSession(currentView) {
  const server = getMockMode() ? 'mock' : getBaseUrl()
  const prefix = 'fm.liveMap.v1.' + JSON.stringify(server)
  const cameraKey = id => prefix + '.camera.' + id
  const entry = window.history.state?.position
  const initial = resumeView(read(prefix), useRoute().query, entry)

  function rememberCamera(map, zoom, center) {
    write(cameraKey(map.id), cameraSnapshot(map, zoom, center))
  }

  function forget(id) {
    try {
      sessionStorage.removeItem(cameraKey(id))
      if (read(prefix)?.map?.id === id) sessionStorage.removeItem(prefix)
    } catch { /* The in-memory reset also works without storage. */ }
  }

  function save() {
    const view = currentView()
    if (!view?.map) return
    // The follow camera is driven by fresh positions, never by stored telemetry.
    rememberCamera(view.map, view.zoom, view.following ? null : view.center)
    write(prefix, viewSnapshot(view.map, view, entry))
  }

  onBeforeRouteLeave(save)
  useEventListener(window, 'pagehide', save)

  return { initial, rememberCamera, forget, cameraFor: map => restoreCamera(read(cameraKey(map.id)), map) }
}
