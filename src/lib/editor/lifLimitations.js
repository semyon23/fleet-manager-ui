import { hasRequirements } from '../stationRequirements'

// Do not present interchange as an archive. Other readers need not support COMPASS extensions.
export function lifLimitations(maps) {
  const notes = []
  if (maps.some(hasRequirements)) {
    notes.push('LIF omits station and approach requirements. Use COMPASS JSON to keep them.')
  }
  if (maps.some(map => map.waypoints.some(p => Object.hasOwn(p, 'compassNode')) ||
      map.stations.some(s => Object.hasOwn(s, 'compassStation')))) {
    notes.push('Traffic rules, station geometry and the Waiting/Parking distinction are omitted.')
  }
  if (maps.some(map => map.zones.length)) notes.push('Zones are separate. Export the Zone Set as well.')
  if (maps.some(map => map.edges.some(e => e.cost || e.trajectory))) {
    notes.push('Other systems may ignore COMPASS road costs and vehicle-specific trajectories.')
  }
  if (maps.some(map => map.pgmDataUrl || map.assignedRobots?.length)) {
    notes.push('SLAM images and robot assignments are omitted.')
  }
  notes.push('Coordinates are rounded. Custom fields may be lost.')
  return notes
}
