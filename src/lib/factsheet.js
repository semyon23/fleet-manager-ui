export function reportedText(value) {
  if (value === undefined) return 'Not reported'
  return typeof value === 'string' ? value : 'Invalid value'
}

export const measure = (value, unit) => Number.isFinite(value) ? value + ' ' + unit : reportedText(value)
export const percent = value => Number.isFinite(value) ? Math.round(value) + '%' : '—'
export const names = values => values == null ? reportedText(values) : values.join(', ') || 'None'

export function pair(first, second, unit) {
  if (first === undefined && second === undefined) return 'Not reported'
  return `${measure(first, unit)} / ${measure(second, unit)}`
}

export function range(low, high, unit) {
  if (low === null || high === null || low > high) return 'Invalid range'
  if (low === undefined && high === undefined) return 'Not reported'
  if (low === undefined) return 'Max ' + measure(high, unit)
  if (high === undefined) return 'Min ' + measure(low, unit)
  if (low === high) return measure(low, unit)
  return `${low} – ${high} ${unit}`
}

export function positionSummary(specification) {
  if (specification == null) return reportedText(specification)
  const positions = specification.loadPositions
  if (positions === null) return 'Invalid value'
  return positions?.length ? `${positions.length} · ${names(positions)}` : 'No handling device'
}

// An empty set restriction applies to all installed devices, even when there are none.
export function loadPositions(positions, all = []) {
  if (positions === null || all === null) return 'Invalid value'
  if (!positions?.length) return all.length ? 'All · ' + names(all) : 'None'
  if (positions.some(slot => !all.includes(slot))) return 'Invalid position · ' + names(positions)
  return names(positions)
}

export function duplicateSetNames(sets) {
  const seen = new Set()
  const duplicates = new Set()
  for (const set of sets ?? []) {
    if (!set?.setName) continue
    if (seen.has(set.setName)) duplicates.add(set.setName)
    seen.add(set.setName)
  }
  return duplicates
}

export function loadSize(size) {
  if (size == null) return reportedText(size)
  const { length, width, height } = size
  if ([length, width, height].includes(null)) return 'Invalid dimensions'
  if (length === undefined || width === undefined) return 'Incomplete dimensions'
  return height === undefined ? `${length} × ${width} m · H not reported` : `${length} × ${width} × ${height} m`
}

export function loadReference(reference) {
  if (reference == null) return reportedText(reference)
  const { x, y, z } = reference
  if ([x, y, z].includes(null)) return 'Invalid reference'
  if ([x, y, z].includes(undefined)) return 'Incomplete reference'
  return `${x} / ${y} / ${z} m`
}

const motionLabels = {
  'order.edges.maximumSpeed': 'Edge speed limit',
  'order.edges.maximumRotationSpeed': 'Rotation speed limit',
  'order.nodes.nodePosition': 'Node coordinates',
  'order.nodes.nodePosition.theta': 'Node heading',
  'order.nodes.nodePosition.allowedDeviationXY': 'Position tolerance',
  'order.nodes.nodePosition.allowedDeviationTheta': 'Heading tolerance',
}

export function motionParameters(parameters) {
  if (parameters == null) return parameters
  return parameters
    .filter(({ parameter }) => parameter?.startsWith('order.edges.') || parameter?.startsWith('order.nodes.'))
    .map(({ parameter, support, description }) => ({
      parameter, description, label: motionLabels[parameter] ?? parameter,
      support: support === 'REQUIRED' ? 'Required' : support === 'SUPPORTED' ? 'Supported' : reportedText(support),
    }))
}

// These thresholds describe the battery, not FMS availability or permission to move.
export function batteryBand(level, limits) {
  if (!limits || !Number.isFinite(level)) return 'neutral'
  const { criticalLowChargingLevel: critical, minimumDesiredChargingLevel: min, maximumDesiredChargingLevel: max } = limits
  const levels = [critical, min, max].filter(Number.isFinite)
  if (levels.some((value, i) => i > 0 && value < levels[i - 1])) return 'neutral'
  if (critical != null && level < critical) return 'critical'
  if (min != null && level < min) return 'low'
  return 'neutral'
}

// Use the coordinates reported by the robot. Safety fields may be offset from the chassis.
export function outlines(data) {
  const valid = (data.mobileRobotGeometry.envelopes2d || []).filter(({ vertices }) => {
    if (!vertices || vertices.length < 3) return false
    const area = vertices.reduce((sum, p, i) => {
      const next = vertices[(i + 1) % vertices.length]
      return sum + p.x * next.y - p.y * next.x
    }, 0)
    return Number.isFinite(area) && area !== 0
  })
  if (valid.length) return valid.sort((a, b) => Number(b.envelope2dId === 'mechanical') - Number(a.envelope2dId === 'mechanical'))
  const { length, width } = data.physicalParameters
  if (!(length > 0 && width > 0)) return []
  const x = length / 2, y = width / 2
  return [{ schematic: true, vertices: [{ x, y }, { x, y: -y }, { x: -x, y: -y }, { x: -x, y }] }]
}

// Fit the outline AND the robot origin. SVG Y goes down, robot Y goes left (up in this view).
export function drawing(vertices) {
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity
  for (const { x, y } of vertices) {
    left = Math.min(left, x)
    right = Math.max(right, x)
    bottom = Math.min(bottom, y)
    top = Math.max(top, y)
  }
  const x0 = Math.min(left, 0), x1 = Math.max(right, 0)
  const y0 = Math.min(bottom, 0), y1 = Math.max(top, 0)
  const scale = Math.min(208 / (x1 - x0), 116 / (y1 - y0))
  const ox = 148 - (x1 + x0) * scale / 2
  const oy = 90 + (y1 + y0) * scale / 2
  return {
    ox, oy, points: vertices.map(p => (ox + p.x * scale) + ',' + (oy - p.y * scale)).join(' '),
    left: ox + left * scale, right: ox + right * scale, top: oy - top * scale, bottom: oy - bottom * scale,
    length: +(right - left).toFixed(4), width: +(top - bottom).toFixed(4),
  }
}
