import { availabilityOf, availabilityStateOf } from './availability'
import { displayMapId, mapMismatch } from './robotMaps'

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export function robotSearchText(r) {
  return [r.id, r.name, r.manufacturer, r.serialNumber,
    ...Object.entries(r.labels || {}).map(([key, value]) => key + '=' + value),
    ...(r.loads || []).map(load => load.loadId)].join('\n').toLowerCase()
}

export function chargingNow(robot, stale) {
  return !stale && !!robot.lastStateAt && robot.charging === true
}

function loadStatus(robot) {
  if (robot.loads?.length) return 'reported'
  if (!robot.lastStateAt) return 'unknown'
  return robot.loadsReported === false ? 'missing' : 'unreported'
}

export function matchesLiveFilter(robot, filter, stale = false) {
  switch (filter) {
    case 'loaded': return loadStatus(robot) === 'reported'
    case 'unreported': return loadStatus(robot) === 'unreported'
    case 'mission': return !!robot.mission
    case 'idle': return !!robot.lastStateAt && !robot.mission
    case 'charging': return chargingNow(robot, stale)
    case 'manual': return robot.operatingMode === 'MANUAL'
    default: return true
  }
}

// A reported location takes priority over an assignment, even during a mismatch.
export function liveMapId(robot) {
  return robot?.mapId || robot?.assignedMapId || null
}

export function liveGroups(fleet, staleStates, waiting, alarms) {
  const counts = { total: fleet.length, MOVING: 0, WAITING: 0, WITH_ALARMS: 0 }
  const groups = new Map()
  for (const robot of fleet) {
    const states = [availabilityStateOf(robot)]
    if (!staleStates.has(robot.id)) {
      if (robot.driving) states.push('MOVING')
      else if (waiting?.has(robot.id)) states.push('WAITING')
    }
    if (alarms?.has(robot.id)) states.push('WITH_ALARMS')
    for (const state of states) counts[state] = (counts[state] || 0) + 1
    groups.set(robot.id, states)
  }
  return { counts, groups }
}

export function fleetRows(robots, maps, activeByRobot) {
  const names = new Map(maps.map(m => [m.id, m.name]))
  function mapFields(robot) {
    const mapId = displayMapId(robot)
    return { mapId, map: names.get(mapId) || mapId, mismatch: mapMismatch(robot) }
  }
  return robots.map(r => ({
    id: r.id, name: r.name, state: availabilityStateOf(r), status: availabilityOf(r),
    searchText: robotSearchText(r),
    load: loadStatus(r),
    reasons: r.availability?.reasons?.map(reason => reason.message || reason.code).join('\n'),
    mode: r.operatingMode, ...mapFields(r),
    robot: r, battery: r.lastStateAt ? r.battery : null,
    node: r.lastNodeId, mission: r.mission, alarms: activeByRobot ? activeByRobot.get(r.id)?.items.length ?? 0 : null,
  }))
}

export function filterFleet(rows, { search, map, mode, states, withAlarms, load }) {
  const text = search.trim().toLowerCase()
  return rows.filter(r =>
    (!text || r.searchText.includes(text)) &&
    (!load || r.load === load) &&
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

export function registrationOf({ id, registrationId, createdAt, manufacturer, serialNumber }) {
  return { id, registrationId: registrationId ?? null, createdAt, manufacturer, serialNumber }
}

export function registrationKey(robot) {
  return JSON.stringify(registrationOf(robot))
}

export function sameRegistration(a, b) {
  return !!a && !!b && a.id === b.id && a.createdAt === b.createdAt &&
    (a.registrationId ?? null) === (b.registrationId ?? null) &&
    a.serialNumber === b.serialNumber && a.manufacturer === b.manufacturer
}

// Older journal records carry only the fleet ID and the time of the event.
export function matchesEventRegistration(event, robot) {
  if (!robot || event.robotId !== robot.id) return false
  if (event.registrationId) return event.registrationId === robot.registrationId
  return Date.parse(event.at) >= Date.parse(robot.createdAt)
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
