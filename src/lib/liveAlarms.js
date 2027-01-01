import { mergeById, severityOf } from './alarms'
import { matchesEventRegistration, registrationOf, sameRegistration } from './fleet'

// Events prioritises acknowledgement. On the map the most severe active condition wins.
function priority(a, b) {
  return severityOf(b).rank - severityOf(a).rank ||
    Number(!!a.acknowledgedAt) - Number(!!b.acknowledgedAt) ||
    Date.parse(b.createdAt) - Date.parse(a.createdAt)
}

// The alarm poll may see a new registration's first alarm before the fleet poll sees the robot.
function legacyOwner(alarm, original, current) {
  if (!original) return current
  if (!current || sameRegistration(original, current)) return original
  const registeredAt = Date.parse(current.createdAt)
  if (registeredAt > Date.parse(original.createdAt) && Date.parse(alarm.createdAt) > registeredAt) return current
  return original
}

export function alarmOwners(open, robots, previous, atRequest = robots) {
  const owners = new Map()
  for (const alarm of open) {
    if (!alarm.robotId) continue
    const known = previous.get(alarm.id)
    if (alarm.registrationId) {
      owners.set(alarm.id, { id: alarm.robotId, explicit: alarm.registrationId })
      continue
    }
    if (known?.explicit) {
      owners.set(alarm.id, known)
      continue
    }
    const owner = legacyOwner(alarm, known ?? atRequest.get(alarm.robotId), robots.get(alarm.robotId))
    if (owner) owners.set(alarm.id, owner === known ? known : registrationOf(owner))
  }
  return owners
}

export function matchesAlarmRegistration(alarm, robot, owner) {
  const { robotId, createdAt: at } = alarm
  if (owner && owner.id !== robotId) return false
  const registrationId = alarm.registrationId || owner?.explicit
  if (!registrationId && owner && !sameRegistration(owner, robot)) return false
  return matchesEventRegistration({ robotId, registrationId, at }, robot)
}

export function summarizeActiveAlarms(active, robots, owners = new Map()) {
  const summaries = new Map()
  for (const alarm of mergeById(active)) {
    const id = alarm.robotId
    if (!alarm.active || !matchesAlarmRegistration(alarm, robots.get(id), owners.get(alarm.id))) continue
    if (!summaries.has(id)) summaries.set(id, { items: [], unacknowledged: 0 })
    const summary = summaries.get(id)
    summary.items.push(alarm)
    if (!alarm.acknowledgedAt) summary.unacknowledged++
  }
  for (const summary of summaries.values()) {
    summary.items.sort((a, b) => priority(a, b) || a.id.localeCompare(b.id))
    summary.primary = summary.items[0]
  }
  return summaries
}

export function sortByAlarmPriority(robots, summaries) {
  return [...robots].sort((a, b) =>
    priority(summaries.get(a.id).primary, summaries.get(b.id).primary) || a.id.localeCompare(b.id))
}

export function monitoringAlarms(mapId, fleet, summaries, open) {
  const items = open.filter(a => a.active && !a.robotId && (!a.mapId || a.mapId === mapId))
  for (const robot of fleet) {
    const summary = summaries.get(robot.id)
    if (summary) items.push(...summary.items.filter(a => !a.mapId || a.mapId === mapId))
  }
  return items.sort((a, b) => priority(a, b) || a.id.localeCompare(b.id))
}

export function alarmSummaryText({ primary, items, unacknowledged }) {
  const status = primary.acknowledgedAt ? 'Acknowledged' : 'Not acknowledged'
  const counts = items.length > 1 && `${items.length} active, ${unacknowledged} unacknowledged`
  return [severityOf(primary).label, primary.title, primary.code, status, counts].filter(Boolean).join(' · ')
}
