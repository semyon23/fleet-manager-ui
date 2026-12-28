// The server may reorder JSON object keys. Array order still matters for actions and vertices.
function same(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && same(a[k], b[k]))
}

export function mapChanges(base, current) {
  const rows = []
  for (const [key, label] of Object.entries({ waypoints: 'Points', edges: 'Directed roads', stations: 'Stations', zones: 'Zones' })) {
    const before = new Map(base[key].map(item => [item.id, item]))
    const row = { label, added: 0, changed: 0, removed: 0 }
    for (const item of current[key]) {
      if (!before.has(item.id)) row.added++
      else if (!same(before.get(item.id), item)) row.changed++
      before.delete(item.id)
    }
    row.removed = before.size
    rows.push(row)
  }
  const fields = ['name', 'width', 'height', 'meta', 'assignedRobots'].filter(k => !same(base[k], current[k]))
  if (base.pgmDataUrl !== current.pgmDataUrl) fields.push('SLAM map')
  return { rows, fields, changed: !!fields.length || rows.some(r => r.added || r.changed || r.removed) }
}

export function issueCounts(errors, total) {
  const warnings = total - errors
  return `${errors} error${errors === 1 ? '' : 's'} · ${warnings} warning${warnings === 1 ? '' : 's'}`
}

// A successful HTTP status alone does not confirm that an older server kept the rules.
export function checkReturnedRules(source, result) {
  for (const [list, key] of [['waypoints','compassNode'], ['stations','compassStation']]) {
    const expected = source[list]?.filter(p => Object.hasOwn(p,key))
    if (!expected?.length) continue
    const saved = new Map(result[list].map(p => [p.id,p[key]]))
    const changed = expected.find(p => !same(p[key],saved.get(p.id)))
    if (changed) throw Error('Control returned different ' + key + ' settings for ' + changed.id +
      ' on ' + result.id + ' v' + result.version + '. Export the original JSON and review the server copy.')
  }
}
