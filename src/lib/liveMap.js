export const ZOOM_MIN = 0.25
export const ZOOM_MAX = 5

// Keep only the reference frame. The graph and the floor image belong to the published map.
export function mapFrame({ id, version, mapInstanceId, createdAt, width, height, meta }) {
  return { id, version, mapInstanceId, createdAt, width, height,
    meta: { resolution: meta.resolution, origin: [...meta.origin] } }
}

export function sameMapFrame(a, b) {
  return a.id === b.id && a.width === b.width && a.height === b.height &&
    a.meta.resolution === b.meta.resolution &&
    [0, 1, 2].every(i => (a.meta.origin[i] ?? 0) === (b.meta.origin[i] ?? 0))
}

// Legacy maps may have no immutable ID. Missing evidence is not a confirmed match.
export function compareMapInstance(a, b) {
  if (!a || !b) return 'unknown'
  if (a.id !== b.id) return 'different'
  if (a.mapInstanceId && b.mapInstanceId) return a.mapInstanceId === b.mapInstanceId ? 'same' : 'different'
  const first = Date.parse(a.createdAt)
  const second = Date.parse(b.createdAt)
  if (!Number.isFinite(first) || !Number.isFinite(second)) return 'unknown'
  return first === second ? 'same' : 'different'
}

export function differentInstance(a, b) {
  return compareMapInstance(a, b) === 'different'
}

// Older route and mission responses identify the map by ID alone.
export function matchesMapPublication(record, map) {
  return record.mapId === map.id &&
    (record.mapVersion == null || record.mapVersion === map.version) &&
    (!record.mapInstanceId || !map.mapInstanceId || record.mapInstanceId === map.mapInstanceId)
}

// Normalize pixel, line and page deltas. A typical 100 px wheel tick zooms by 12%.
export function wheelFactor(deltaY, deltaMode) {
  const scale = deltaMode === 1 ? 32 : deltaMode === 2 ? 200 : 1
  const pixels = Math.max(-240, Math.min(240, deltaY * scale))
  return 1.12 ** (-pixels / 100)
}

// SVG uses map pixels. grid.metres is the side of a major square at the current zoom.
export function metricGrid(resolution, pixelsPerScreenPx) {
  const metresPerPx = resolution * pixelsPerScreenPx
  if (!(metresPerPx > 0) || !Number.isFinite(metresPerPx)) return null
  const target = 64 * metresPerPx
  const decade = 10 ** Math.floor(Math.log10(target))
  const step = [1, 2, 5, 10].find(n => n * decade >= target)
  const metres = Number((step * decade).toPrecision(8))
  return { metres, size: metres / resolution, screen: metres / metresPerPx }
}

// Keep the direction continuous when the reported heading crosses ±180°.
export function nearestHeading(previous, next) {
  const delta = (next - previous) % 360
  return previous + (delta > 180 ? delta - 360 : delta < -180 ? delta + 360 : delta)
}

export function mapRoads({ waypoints = [], stations = [], edges = [] }, padding) {
  const nodes = new Map([...waypoints, ...stations].map(node => [node.id, node]))
  const pairs = new Map()
  for (const edge of edges) {
    const a = nodes.get(edge.from)
    const b = nodes.get(edge.to)
    if (!a || !b || (a.u === b.u && a.v === b.v)) continue
    const id = JSON.stringify([edge.from, edge.to].sort())
    const road = pairs.get(id)
    if (road) {
      road.edges.push(edge)
      if (road.from !== edge.from) road.twoWay = true
      continue
    }
    const dx = b.u - a.u
    const dy = b.v - a.v
    const x = padding + a.u
    const y = padding + a.v
    pairs.set(id, {
      id, from: edge.from, to: edge.to, twoWay: false, edges: [edge], x, y,
      d: `M${x} ${y}l${dx} ${dy}`,
      length: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) * 180 / Math.PI,
    })
  }
  return [...pairs.values()]
}

// Reserve chassis and stations first, then names, then optional mission labels.
// Index by horizontal strips so a moving fleet needs no pairwise DOM measurements.
export function labelLayout(markers, stations, unit, length, layers) {
  const strips = new Map()
  function occupy(x, y, w, h, required = false) {
    const top = Math.floor((y - h) / 32)
    const bottom = Math.floor((y + h) / 32)
    for (let i = top; !required && i <= bottom; i++) {
      if (strips.get(i)?.some(b => Math.abs(b.x - x) < w + b.w && Math.abs(b.y - y) < h + b.h)) return false
    }
    for (let i = top; i <= bottom; i++) {
      if (!strips.has(i)) strips.set(i, [])
      strips.get(i).push({ x, y, w, h })
    }
    return true
  }
  const radius = length / unit * .6
  const rows = new Map()
  for (const { id, px, py, robot, flag } of markers) {
    const x = px / unit
    const y = py / unit
    occupy(x, y, radius, radius, true)
    rows.set(id, { x, y, flag, mission: robot.mission })
  }
  for (const p of stations) occupy(p.x / unit, p.y / unit + 8, 24, 19, true)

  function place(row, w, h, above) {
    const dy = radius + h + 1
    const dx = radius + w + 2
    const top = [above ? 18 : 0, -dy]
    const bottom = [0, dy]
    const sides = [[dx, 0], [-dx, 0]]
    const options = above ? [top, ...sides, bottom] : [bottom, top, ...sides]
    for (const [x, y] of options) {
      if (occupy(row.x + x, row.y + y, w, h)) return `translate(${x} ${y})`
    }
    return ''
  }

  for (const [id, row] of rows) {
    if (layers.robotLabels || row.flag) {
      const w = Math.max(row.flag ? 37 : 0, layers.robotLabels ? 11 + id.length * 3.65 : 0)
      row.nameAt = place(row, w, row.flag && layers.robotLabels ? 20 : 10, false)
    }
  }
  if (layers.missions) {
    for (const row of rows.values()) {
      if (row.mission) row.missionAt = place(row, 10 + Math.min(row.mission.length, 15) * 3.35, 11, true)
    }
  }
  return rows
}
