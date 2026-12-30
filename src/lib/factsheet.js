export const measure = (value, unit) => Number.isFinite(value) ? value + ' ' + unit : '—'
export const percent = value => Number.isFinite(value) ? Math.round(value) + '%' : '—'
export const names = values => values == null ? '—' : values.join(', ') || 'None'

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
