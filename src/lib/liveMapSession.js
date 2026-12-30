import { AVAILABILITY } from './availability'
import { liveMapId, sameRegistration } from './fleet'
import { differentInstance, sameMapFrame, ZOOM_MIN, ZOOM_MAX } from './liveMap'

const groups = new Set(['ALL', 'MOVING', 'WAITING', 'WITH_ALARMS', 'UNKNOWN', ...Object.keys(AVAILABILITY)])
const activities = new Set(['all', 'loaded', 'unreported', 'mission', 'idle', 'charging', 'manual'])

// Store only the reference frame. The graph and the floor image belong to the published map.
function frame({ id, version, mapInstanceId, createdAt, width, height, meta }) {
  return { id, version, mapInstanceId, createdAt, width, height,
    meta: { resolution: meta.resolution, origin: [...meta.origin] } }
}

export function compatibleFrame(saved, map) {
  const origin = saved?.meta?.origin
  return !!map && Array.isArray(origin) && [2, 3].includes(origin.length) && origin.every(Number.isFinite) &&
    Number.isInteger(saved.version) && saved.version > 0 && saved.version <= map.version &&
    !differentInstance(saved, map) && sameMapFrame(saved, map)
}

export function cameraSnapshot(map, zoom, center) {
  return { map: frame(map), zoom, center: center && { x: center.x, y: center.y } }
}

export function restoreCamera(saved, map) {
  if (!compatibleFrame(saved?.map, map)) return null
  const { zoom, center } = saved
  if (!Number.isFinite(zoom) || zoom < ZOOM_MIN || zoom > ZOOM_MAX) return null
  if (center !== null && (!Number.isFinite(center?.x) || !Number.isFinite(center?.y))) return null
  return { zoom, center: center && { x: center.x, y: center.y } }
}

function registration(robot) {
  if (!robot) return null
  const { id, registrationId, createdAt, manufacturer, serialNumber } = robot
  return { id, registrationId, createdAt, manufacturer, serialNumber, mapId: liveMapId(robot) }
}

export function sameViewRobot(saved, robot) {
  return sameRegistration(saved, robot) && saved.mapId === liveMapId(robot)
}

export function viewSnapshot(map, view, entry) {
  return {
    entry, map: frame(map), robot: registration(view.robot), following: view.following,
    listOpen: view.listOpen, detailsOpen: view.detailsOpen,
    group: view.group, activity: view.activity, query: view.query,
  }
}

export function resumeView(saved, link, entry) {
  if (!saved?.map?.id || typeof saved.map.id !== 'string' || link.nodeId || link.mapId) return null
  // Reload / Back can carry our own robotId. A new Show on map link always wins.
  if (link.robotId && (entry == null || saved.entry !== entry || saved.robot?.id !== link.robotId)) return null
  return {
    map: saved.map,
    robot: typeof saved.robot?.id === 'string' ? saved.robot : null,
    following: saved.following === true,
    listOpen: saved.listOpen === true,
    detailsOpen: saved.detailsOpen === true,
    group: groups.has(saved.group) ? saved.group : 'ALL',
    activity: activities.has(saved.activity) ? saved.activity : 'all',
    query: typeof saved.query === 'string' ? saved.query : '',
  }
}
