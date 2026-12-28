import { defaultZoneLayers } from './zoneLayers'
import { ref, watch } from 'vue'

export const layerGroups = [
  ['Map', [['background', 'Floor plan'], ['grid', 'Metric grid'],
    ['roads', 'Roads'], ['nodeLabels', 'Node names'], ['stations', 'Stations'],
    ['storage', 'Storage locations'], ['equipment', 'Equipment'], ['interactions', 'Interaction points'], ['stationLabels', 'Station names']]],
  ['FMS routes', [['routes', 'Released route'], ['planned', 'Planned route · pending release'],
    ['goals', 'Mission goals']]],
  ['Robots', [['robotLabels', 'Robot names'], ['missions', 'Mission labels'],
    ['robotPath', 'Path planned by the robot'], ['intermediate', 'Intermediate path']]],
]
export const defaultLayers = {
  ...defaultZoneLayers, background: true, grid: true, roads: true, nodeLabels: false, stations: true, stationLabels: true,
  storage:true, equipment:true, interactions:false,
  routeMode: 'highlight', routes: true, planned: true, goals: true, robotLabels: true, missions: true, robotPath: true, intermediate: true,
}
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
