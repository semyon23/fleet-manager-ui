import { ref, watch } from 'vue'
import { defaultLayers } from '../lib/mapLayers'

const key = 'fm.liveMap.layers'

export function useMapLayers() {
  const layers = ref({ ...defaultLayers })
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '{}')
    layers.value = { ...defaultLayers, intermediate: saved.robotPath ?? true, ...saved }
  } catch { /* Use defaults. */ }
  watch(layers, value => {
    try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* Session only. */ }
  }, { deep: true })
  return layers
}
