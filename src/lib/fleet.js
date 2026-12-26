import { availabilityOf, availabilityStateOf } from './availability'

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export function fleetRows(robots, maps, alarms) {
  const names = new Map(maps.map(m => [m.id, m.name]))
  const counts = new Map()
  for (const alarm of alarms || []) {
    if (alarm.active && alarm.robotId) counts.set(alarm.robotId, (counts.get(alarm.robotId) || 0) + 1)
  }
  return robots.map(r => ({
    id: r.id, name: r.name, state: availabilityStateOf(r), status: availabilityOf(r),
    reasons: r.availability?.reasons?.map(reason => reason.message || reason.code).join('\n'),
    mode: r.operatingMode, mapId: r.mapId, map: names.get(r.mapId) || r.mapId,
    battery: r.lastStateAt ? r.battery : null, charging: r.charging,
    node: r.lastNodeId, mission: r.mission, alarms: alarms ? counts.get(r.id) || 0 : null,
  }))
}

export function filterFleet(rows, { search, map, mode, states, withAlarms }) {
  const text = search.trim().toLowerCase()
  return rows.filter(r =>
    (!text || r.id.toLowerCase().includes(text) || r.name.toLowerCase().includes(text)) &&
    (map === null || (r.mapId || '') === map) &&
    (mode === null || (r.mode || '') === mode) &&
    (!states.length || states.includes(r.state)) &&
    (!withAlarms || r.alarms > 0))
}

export function sortFleet(rows, key, direction) {
  return [...rows].sort((a, b) => {
    const x = a[key], y = b[key]
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    const result = typeof x === 'number' ? x - y : collator.compare(x, y)
    return direction * result || collator.compare(a.id, b.id)
  })
}

export function hasPosition(r) {
  return !!r?.mapId && r.positionInitialized && Number.isFinite(r.x) && Number.isFinite(r.y)
}

export function isLastReported(robot, pollError) {
  return robot.connection !== 'ONLINE' || robot.availability?.state === 'OFFLINE' || !!pollError
}

export function connectionErrorText(e) {
  if (e?.code === 'NETWORK') return 'No connection to the server'
  if (e?.code === 'TIMEOUT') return 'The server is not responding'
  if (e?.code === 'UNAVAILABLE') return 'The fleet service is temporarily unavailable, try again'
  return null
}
