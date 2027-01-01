import { defaultZoneLayers } from './zoneLayers'

export const layerGroups = [
  ['Map', [['background', 'Floor plan'], ['grid', 'Metric grid'],
    ['roads', 'Roads'], ['nodeLabels', 'Node names'], ['stations', 'Stations'],
    ['storage', 'Storage locations'], ['equipment', 'Equipment'], ['interactions', 'Interaction points'], ['stationLabels', 'Station names']]],
  ['FMS routes', [['routes', 'Released route'], ['planned', 'Planned route · pending release'],
    ['goals', 'Mission goals'], ['sharedRoutes', 'Shared routes'], ['reservations', 'Control reservations']]],
  ['Robots', [['robotLabels', 'Robot names'], ['missions', 'Mission labels'],
    ['robotPath', 'Path planned by the robot'], ['intermediate', 'Intermediate path']]],
]
export const defaultLayers = {
  ...defaultZoneLayers, background: true, grid: true, roads: true, nodeLabels: false, stations: true, stationLabels: true,
  storage:true, equipment:true, interactions:false, sharedRoutes: false, reservations: false,
  routeMode: 'highlight', routes: true, planned: true, goals: true, robotLabels: true, missions: true, robotPath: true, intermediate: true,
}
