/**
 * Маршруты роботов на Live Map (контракт 7.4): узлы маршрута → точки на картинке карты.
 * position(nodeId) → { x, y } или null (узла нет на открытой карте — карту поменяли).
 */

// Один и тот же ID сохраняет цвет при смене состояния, карты и порядка обновления флота.
const routeColors = [
  'light-dark(#226daa, #72b9ff)', 'light-dark(#3e5fb5, #9fb3ff)',
  'light-dark(#167997, #68cbe8)', 'light-dark(#265b9c, #85aff4)',
  'light-dark(#3565c5, #8cb4ff)', 'light-dark(#227298, #75c4ef)',
  'light-dark(#445ba1, #a4b9f4)', 'light-dark(#146ab4, #69b8ff)',
]
export function routeColorFor(robotId) {
  let hash = 0
  for (const char of robotId) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0
  return routeColors[hash % routeColors.length]
}

// Сплошная часть — от робота: released.nodes[0] — узел, который он уже проехал, линия от него
// тянулась бы назад. Робот стоит на узле шага (один узел) — линии нет.
export function releasedPoints(route, position, robotAt, { keepGaps = false } = {}) {
  const nodes = route?.released?.nodes || []
  if (nodes.length < 2) return []
  const ahead = nodes.slice(1).map(position)
  const start = robotAt || position(nodes[0])
  if (keepGaps) return [start, ...ahead]
  const known = ahead.filter(Boolean)
  return start && known.length ? [start, ...known] : []
}

// Пунктир — продолжение от конца сплошной части.
export function plannedPoints(route, position, { keepGaps = false } = {}) {
  const planned = route?.planned?.nodes || []
  if (!planned.length) return []
  const from = (route.released?.nodes || []).at(-1)
  // FMS повторяет граничный узел; старые снимки начинались со следующего узла.
  const nodes = from && planned[0] !== from ? [from, ...planned] : planned
  const points = nodes.map(position)
  return keepGaps ? points : points.filter(Boolean)
}

export function goalPoints(route, position) {
  // Keep the original step numbers across missing coordinates and repeated visits.
  const grouped = new Map()
  route?.goals.forEach((id, i) => {
    const point = position(id)
    if (!point) return
    if (!grouped.has(id)) grouped.set(id, { id, ...point, steps: [], current: false, final: false })
    const goal = grouped.get(id)
    goal.steps.push(route.stepIndex + i + 1)
    if (i === 0) goal.current = true
    if (i === route.goals.length - 1) goal.final = true
  })
  for (const goal of grouped.values()) {
    const steps = goal.steps
    goal.label = steps.length <= 4 ? steps.join(' · ') : steps.slice(0, 2).join(' · ') + ' +' + (steps.length - 2)
  }
  return [...grouped.values()]
}

export function remainingStops(route, mission) {
  const first = route?.stepIndex ?? mission?.currentStep
  if (!Number.isInteger(first) || first < 0) return []
  const goals = route?.goals.length ? route.goals : mission?.steps.slice(first).map(step => step.nodeId) || []
  return goals.map((id, i) => {
    const step = mission?.steps[first + i]
    return { id, number: first + i + 1, actions: step?.nodeId === id ? step.actions : null }
  })
}

export function toPolyline(points) {
  return points.map((p) => `${p.x},${p.y}`).join(' ')
}

// Нет координат узла — обрываем линию: участок за разрывом можно показать отдельно.
export function routePolylines(points) {
  const lines = []
  let run = []
  for (const point of points) {
    if (point) {
      run.push(point)
    } else {
      if (run.length > 1) lines.push(toPolyline(run))
      run = []
    }
  }
  if (run.length > 1) lines.push(toPolyline(run))
  return lines
}

// A missing source is valid on older Control versions. An explicit unknown
// source must not be interpreted as a fresh progress report.
export function lastKnownProgress(route, mission) {
  if (route && Number.isInteger(mission?.currentStep) && mission.currentStep !== route.stepIndex) return true
  const source = route?.progressSource
  return source != null && source !== 'scoped_read' && source !== 'mission_stream'
}

export function nextRoutePoint(route) {
  const released = route.released.nodes
  if (released.length > 1) return { id: released[1], pending: false }
  const plan = route.planned.nodes
  const id = plan[0] === released[0] ? plan[1] : plan[0]
  return id ? { id, pending: true } : null
}

export function releasedEnd(route) {
  const nodes = route?.released.nodes
  return nodes?.length > 1 ? nodes.at(-1) : null
}

// Prepare the graph once per route snapshot. MQTT changes only the first vertex.
export function routeGeometry(route, position) {
  const [original, ...ahead] = releasedPoints(route, position, null, { keepGaps: true })
  const gap = ahead.findIndex(point => !point)
  const tail = toPolyline(gap < 0 ? ahead : ahead.slice(0, gap))
  const rest = gap < 0 ? [] : routePolylines(ahead.slice(gap + 1))
  const next = nextRoutePoint(route)
  const point = next && position(next.id)
  const end = releasedEnd(route)
  return {
    next: point ? { ...next, ...point } : null,
    end: end && ahead.at(-1) ? { id: end, ...ahead.at(-1) } : null,
    planned: routePolylines(plannedPoints(route, position, { keepGaps: true })),
    goals: goalPoints(route, position),
    releasedFrom(start = original) {
      if (!start) return routePolylines(ahead)
      return tail ? [`${start.x},${start.y} ${tail}`, ...rest] : rest
    },
  }
}
