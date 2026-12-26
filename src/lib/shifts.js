// Start times belong to the operator's local calendar. The next start closes a shift.
export const DEFAULT_SHIFTS = ['06:00', '14:00', '22:00'].map((start, i) => ({ name: 'Shift ' + (i + 1), start }))
const key = 'fm.statistics.shifts'

export function normalizeShifts(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Add at least one shift.')
  const names = new Set()
  const times = new Set()
  return rows.map(row => {
    const name = row.name.trim()
    const start = row.start
    if (!name || names.has(name.toLowerCase())) throw new Error('Use a unique name for each shift.')
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || times.has(start)) throw new Error('Use a unique start time for each shift.')
    names.add(name.toLowerCase())
    times.add(start)
    return { name, start }
  }).sort((a, b) => a.start.localeCompare(b.start))
}

export function readShifts() {
  try {
    return normalizeShifts(JSON.parse(localStorage.getItem(key)))
  } catch {
    return DEFAULT_SHIFTS.map(s => ({ ...s }))
  }
}

export function saveShifts(rows) {
  const values = normalizeShifts(rows)
  localStorage.setItem(key, JSON.stringify(values))
  return values
}

function localTime(date, offset, time = '00:00') {
  const [hours, minutes] = time.split(':').map(Number)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset, hours, minutes).getTime()
}

export const PERIODS = {
  current: 'Current shift', previous: 'Previous shift', today: 'Today',
  yesterday: 'Yesterday', last24: 'Last 24 hours', custom: 'Custom period',
}

export function reportPeriod(kind, shifts, custom, now = Date.now()) {
  const date = new Date(now)
  let name = PERIODS[kind]
  let from
  let to = now
  if (kind === 'current' || kind === 'previous') {
    const starts = [-2, -1, 0].flatMap(day => shifts.map(s => ({ name: s.name, at: localTime(date, day, s.start) })))
      .filter(s => s.at <= now)
    const shift = starts.at(kind === 'current' ? -1 : -2)
    name = shift.name
    from = shift.at
    if (kind === 'previous') to = starts.at(-1).at
  } else if (kind === 'today') from = localTime(date, 0)
  else if (kind === 'yesterday') {
    from = localTime(date, -1)
    to = localTime(date, 0)
  } else if (kind === 'last24') from = now - 86400000
  else {
    if (!Array.isArray(custom) || custom.length !== 2 || !custom.every(Number.isFinite) || custom[0] >= Math.min(custom[1], now)) {
      throw new Error('Select a valid period starting before the current time.')
    }
    from = custom[0]
    to = Math.min(custom[1], now)
  }
  return { name, from, to }
}
