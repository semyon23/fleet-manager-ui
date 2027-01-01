import { defaultLayers } from './mapLayers'

export const profiles = {
  Operator: defaultLayers,
  Traffic: {
    ...defaultLayers, grid: false, routeMode: 'all', sharedRoutes: true,
    reservations: true,
    robotPath: false, intermediate: false, missions: false, stationLabels: false,
  },
  Stations: {
    ...defaultLayers, grid: false, interactions: true, zones: false, missions: false,
    routes: false, planned: false, goals: false, robotPath: false, intermediate: false,
  },
  Monitoring: {
    ...defaultLayers, grid: false, stationLabels: false, missions: false, zoneNames: false,
    routeMode: 'all', planned: false, goals: false, robotPath: false, intermediate: false,
  },
}
export const profileNames = [...Object.keys(profiles), 'Custom']

function customLayers(saved) {
  const layers = { ...defaultLayers }
  for (const key of Object.keys(layers)) {
    if (typeof layers[key] === 'boolean' && typeof saved[key] === 'boolean') layers[key] = saved[key]
  }
  // Older clients had a single toggle for both robot paths.
  if (typeof saved.intermediate !== 'boolean') layers.intermediate = layers.robotPath
  if (['all', 'selected', 'highlight'].includes(saved.routeMode)) layers.routeMode = saved.routeMode
  if (Number.isFinite(saved.zoneOpacity)) layers.zoneOpacity = Math.max(0, Math.min(60, saved.zoneOpacity))
  return layers
}

export function readMapProfile(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    return { profile: 'Operator', custom: { ...defaultLayers } }
  }
  const profile = profileNames.includes(saved.profile) ? saved.profile : 'Custom'
  return { profile, custom: customLayers(profile === 'Custom' ? saved : saved.custom ?? saved) }
}
