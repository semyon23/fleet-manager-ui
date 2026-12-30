import { FINISHED_STATES } from './missions'
import { csvTable, formatEventTime } from './journal'
import { matchesEventRegistration } from './fleet'

const HOUR = 3600000
const pad = n => String(n).padStart(2, '0')
const hourLabel = date => pad(date.getHours()) + ':00'
const dayLabel = date => pad(date.getDate()) + '/' + pad(date.getMonth() + 1)

// Count by the time of the reported outcome, even if the mission started on a previous shift.
export async function loadStatistics(list, period, robotId, stopped = () => false) {
  const { from, to } = period
  const filter = { source: 'MISSION,ALARM', type: 'STATE,RAISED', robotId,
    from: new Date(from).toISOString(), to: new Date(to).toISOString(), limit: 200 }
  const events = new Map()
  const cursors = new Set()
  let before
  if (from < to) {
    do {
      const page = await list({ ...filter, before })
      if (stopped()) return null
      for (const e of page.items) {
        const at = Date.parse(e.at)
        if (at >= from && at < to && (!robotId || e.robotId === robotId)) events.set(e.id, e)
      }
      before = page.nextCursor
      if (before !== null && (!before || cursors.has(before))) throw new Error('Invalid event cursor. Report incomplete.')
      cursors.add(before)
    } while (before !== null)
  }
  return summarize([...events.values()], period, robotId)
}

export function summarize(events, period, robotId = null) {
  const starts = new Map()
  const outcomes = new Map()
  const raised = new Map()
  for (const e of events.slice().sort((a, b) => a.id - b.id)) {
    if (e.source === 'ALARM' && e.type === 'RAISED' && e.alarmId) raised.set(e.alarmId, e)
    if (e.source !== 'MISSION' || e.type !== 'STATE' || !e.missionId) continue
    const id = e.missionId
    if (e.state === 'QUEUED' || e.state === 'ASSIGNED') starts.delete(id)
    // A resume after a pause that began before the report is not a recorded start.
    if (e.state === 'PAUSED' && !starts.has(id)) starts.set(id, null)
    if (e.state === 'RUNNING' && !starts.has(id)) starts.set(id, e)
    if (!FINISHED_STATES.includes(e.state)) continue
    const start = starts.get(id)
    const sameRobot = start && start.robotId === e.robotId && (start.registrationId ?? null) === (e.registrationId ?? null)
    const duration = sameRobot ? Date.parse(e.at) - Date.parse(start.at) : null
    outcomes.set(id, { ...e, duration: duration < 0 ? null : duration,
      explanation: [e.error?.code, e.error?.message || e.reason].filter(Boolean).join(' · ') })
  }
  const latest = (a, b) => Date.parse(b.at) - Date.parse(a.at) || b.id - a.id
  const missions = [...outcomes.values()].sort(latest)
  const alarms = [...raised.values()].sort(latest)
  const byRobot = new Map()
  function robot(event) {
    const id = event.robotId
    if (!byRobot.has(id)) byRobot.set(id, {
      id, COMPLETED: 0, FAILED: 0, CANCELED: 0, alarms: 0, elapsed: 0, timed: 0,
      registrations: new Set(), oldestLegacy: null,
    })
    const row = byRobot.get(id)
    if (event.registrationId) row.registrations.add(event.registrationId)
    else if (!row.oldestLegacy || Date.parse(event.at) < Date.parse(row.oldestLegacy.at)) row.oldestLegacy = event
    return row
  }
  const counts = { COMPLETED: 0, FAILED: 0, CANCELED: 0 }
  for (const m of missions) {
    counts[m.state]++
    const row = robot(m)
    row[m.state]++
    if (m.state === 'COMPLETED' && m.duration != null) {
      row.elapsed += m.duration
      row.timed++
    }
  }
  for (const a of alarms) robot(a).alarms++
  const resolved = counts.COMPLETED + counts.FAILED
  const hours = (period.to - period.from) / HOUR
  return { period, robotId, missions, alarms, counts, byRobot,
    rate: hours > 0 ? Number((counts.COMPLETED / hours).toFixed(2)) : null,
    success: resolved ? Number((100 * counts.COMPLETED / resolved).toFixed(1)) : null }
}

export function timeSeries(items, { from, to }) {
  const hourly = to - from <= 48 * HOUR
  const monthly = to - from > 100 * 24 * HOUR
  const start = new Date(from)
  if (hourly) start.setMinutes(0, 0, 0)
  else start.setHours(0, 0, 0, 0)
  if (monthly) start.setDate(1)
  const buckets = []
  for (let t = start.getTime(); t < to;) {
    const d = new Date(t)
    const label = hourly ? hourLabel(d) : monthly ? pad(d.getMonth() + 1) + '/' + d.getFullYear() : dayLabel(d)
    const end = hourly ? t + HOUR : monthly ? d.setMonth(d.getMonth() + 1) : d.setDate(d.getDate() + 1)
    buckets.push({ label, from: Math.max(t, from), to: Math.min(end, to), count: 0 })
    t = end
  }
  // Input rows are ordered newest first.
  let index = 0
  for (let i = items.length - 1; i >= 0; i--) {
    const time = Date.parse(items[i].at)
    while (index < buckets.length && time >= buckets[index].to) index++
    if (index < buckets.length && time >= buckets[index].from) buckets[index].count++
  }
  return { unit: hourly ? 'hour' : monthly ? 'month' : 'day', buckets }
}

export function breakdown(items, label) {
  const counts = new Map()
  for (const item of items) {
    const key = label(item) || 'Unknown'
    counts.set(key, (counts.get(key) || 0) + 1)
  }
  return [...counts].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count)
}

export function batteryOf(robot) {
  const value = robot?.battery
  return robot?.lastStateAt && Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : null
}

export function batterySummary(robots) {
  const labels = ['0–19%', '20–39%', '40–59%', '60–79%', '80–100%', 'Unknown']
  const rows = labels.map(label => ({ label, count: 0 }))
  let sum = 0, known = 0
  for (const robot of robots) {
    const charge = batteryOf(robot)
    if (charge == null) rows[5].count++
    else {
      rows[Math.min(4, Math.floor(charge / 20))].count++
      sum += charge
      known++
    }
  }
  return { rows, average: known ? Math.round(sum / known) : null }
}

export function robotPerformance(report, robots) {
  const fleet = new Map(robots.map(r => [r.id, r]))
  const ids = new Set([...fleet.keys(), ...report.byRobot.keys()])
  if (report.robotId) return ids.has(report.robotId) ? [rowFor(report.robotId)] : []
  return Array.from(ids, rowFor)

  function rowFor(id) {
    const row = report.byRobot.get(id)
    // Keep totals by fleet ID. Only attach present-day data if the whole row belongs to this registration.
    const current = fleet.get(id)
    const mixed = row && (row.registrations.size > 1 ||
      (row.registrations.size === 1 && !row.registrations.has(current?.registrationId)) ||
      (row.oldestLegacy && !matchesEventRegistration(row.oldestLegacy, current)))
    const robot = mixed ? null : current
    return { id, name: robot?.name || '', current: !!robot, battery: batteryOf(robot),
      completed: row?.COMPLETED || 0, failed: row?.FAILED || 0, canceled: row?.CANCELED || 0,
      alarms: row?.alarms || 0, average: row?.timed ? row.elapsed / row.timed : null, timed: row?.timed || 0 }
  }
}

export function statisticsCsv(tab, report, rows) {
  const { period, robotId, counts, rate, success, alarms } = report
  function table(fields, data) {
    const prefix = [new Date(period.from).toISOString(), new Date(period.to).toISOString(), robotId || 'All robots']
    return csvTable(['From UTC', 'To UTC (exclusive)', 'Robot filter', ...fields], data.map(row => [...prefix, ...row]))
  }
  if (tab === 'Robots') return table(['Robot', 'Name', 'Completed', 'Failed', 'Canceled', 'Alarms', 'Avg run time (s)', 'Timed completions', 'Last battery (%)'],
    rows.map(r => [r.id || 'Unassigned', r.name, r.completed, r.failed, r.canceled, r.alarms, r.average == null ? '' : r.average / 1000, r.timed, r.battery]))
  if (tab === 'Missions') return table(['Local time', 'Mission', 'Robot', 'Result', 'Elapsed (s)', 'Reason'],
    rows.map(m => [formatEventTime(m.at), m.missionId, m.robotId, m.state, m.duration == null ? '' : m.duration / 1000, m.explanation]))
  if (tab === 'Alarms') return table(['Local time', 'Alarm', 'Code', 'Title', 'Severity', 'Robot', 'Mission'],
    rows.map(a => [formatEventTime(a.at), a.alarmId, a.code, a.title, a.severity, a.robotId, a.missionId]))
  return table(['Metric', 'Value'], [
    ['Completed', counts.COMPLETED], ['Failed', counts.FAILED], ['Canceled', counts.CANCELED],
    ['Completed per hour', rate], ['Success (%)', success], ['Alarms raised', alarms.length],
    ...rows.map(b => ['Completed from ' + formatEventTime(b.from), b.count]),
  ])
}
