import { stationMeta, stationTypes } from './stations'

export const stationScopes = [
  ['all', 'All'], ['current', 'Current'], ['upcoming', 'Upcoming'], ['none', 'No visits'],
]

export const stationActivities = [
  ['visits', 'With visits'], ['pick', 'Pick'], ['drop', 'Drop'], ['exchange', 'Exchange'],
  ['waiting', 'Waiting for traffic'], ['paused', 'Paused'], ['failed', 'Failed'],
]

// Keep only search controls in the map session. Visits always come from a fresh snapshot.
export function stationFilters(saved) {
  return {
    tab: saved?.tab === 'stations' ? 'stations' : 'objects',
    query: typeof saved?.query === 'string' ? saved.query : '',
    type: stationTypes.some(t => t.type === saved?.type) ? saved.type : '',
    scope: stationScopes.some(([key]) => key === saved?.scope) ? saved.scope : 'all',
    activity: stationActivities.some(([key]) => key === saved?.activity) ? saved.activity : '',
  }
}

function contains(text, term) {
  return text?.toLowerCase().includes(term)
}

function matchesVisit(visit, activity, term) {
  const operation = activity === 'pick' || activity === 'drop'
  if (activity && !operation && activity !== 'visits' && !visit[activity]) return false
  const matchesIdentity = !term || [visit.robotId, visit.robotName, visit.missionId, visit.missionName]
    .some(field => contains(field, term))
  if (matchesIdentity && !operation) return true
  // A Drop of A and Pick of B must not match a search for Pick of A.
  return visit.actions.some(action => (!operation || action.kind === activity) &&
    (matchesIdentity || contains(action.loadId, term) || contains(action.loadType, term)))
}

function currentPreview(visits) {
  return visits.find(v => v.failed) || visits.find(v => v.paused) || visits.find(v => v.waiting) || visits[0]
}

// Counts are distinct stations, before the scope selector. An upcoming visit
// can belong to a station that also has a current step.
export function stationOverview(stations, byId, filters) {
  const { type, activity, scope } = filters
  const term = filters.query.trim().toLowerCase()
  const counts = { all: 0, current: 0, upcoming: 0, none: 0 }
  const rows = []
  let incomplete = false
  for (const station of stations) {
    const meta = stationMeta(station)
    if (type && meta.type !== type) continue
    const visits = byId?.get(station.id)
    if (visits?.incomplete) incomplete = true
    const named = !term || contains(station.id, term) || contains(station.name, term)
    const match = visit => matchesVisit(visit, activity, named ? '' : term)
    const filtered = !named || !!activity
    const current = (filtered ? visits?.current.filter(match) : visits?.current) || []
    const upcoming = (filtered ? visits?.upcoming.filter(match) : visits?.upcoming) || []
    if (filtered && !current.length && !upcoming.length) continue

    const none = visits && !visits.incomplete && !visits.current.length && !visits.upcoming.length
    const scopes = { all: true, current: current.length > 0, upcoming: upcoming.length > 0, none }
    for (const [key] of stationScopes) if (scopes[key]) counts[key]++
    if (!scopes[scope]) continue

    const active = scope === 'upcoming' ? undefined : currentPreview(current)
    // The server does not report service order. Never pick a "next" robot from the list.
    const planned = !active && upcoming.length === 1
    const row = {
      id: station.id, name: station.name, label: meta.label,
      current: visits?.current.length, upcoming: visits?.upcoming.length,
      incomplete: visits?.incomplete, none,
      preview: planned ? upcoming[0] : active, planned,
    }
    if (term && station.id.toLowerCase() === term) rows.unshift(row)
    else rows.push(row)
  }
  return { rows, counts, incomplete }
}
