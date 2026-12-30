import { formatJournalEvent } from './journal'
import { formatDuration, formatEvent, isFinished } from './missions'
import { lastKnownProgress } from './robotRoutes'

// A refresh only reads the newest page. Keep older pages if the two ranges overlap.
// A burst longer than a page must not hide a gap behind an old cursor.
export function mergeHistory(previous, page, missionId, older = false) {
  const rows = page.items.filter(row => row.missionId === missionId)
  const ids = new Set(rows.map(row => row.id))
  // Database events are append-only. A stationary mission needs no re-sort or re-render.
  if (!older && rows.length && previous.items.length >= rows.length) {
    const known = new Set(previous.items.map(row => row.id))
    if (rows.every(row => known.has(row.id)) && (page.nextCursor || !previous.nextCursor)) return previous
  }
  const overlap = previous.items.some(row => ids.has(row.id))
  const retain = older || overlap
  const byId = new Map()
  if (retain) for (const row of previous.items) byId.set(row.id, row)
  for (const row of rows) byId.set(row.id, row)
  return {
    items: [...byId.values()].sort((a,b) => Date.parse(a.at) - Date.parse(b.at) || a.id - b.id),
    nextCursor: !older && overlap && page.nextCursor ? previous.nextCursor : page.nextCursor,
  }
}

export function timelineEntry(event, mission, nodes) {
  const step = Number.isInteger(event.stepIndex) && event.stepIndex >= 0 ? event.stepIndex : null
  let line
  if (event.source !== 'MISSION' || !['STATE','STEP','ACTION'].includes(event.type)) {
    line = formatJournalEvent(event)
  } else if (event.type === 'STATE') {
    line = formatEvent({ ...event, robotId:null }, mission)
    if (event.state === 'QUEUED' && event.robotId) line.title = 'Returned to queue'
  } else {
    const status = event.type === 'ACTION' ? event.status : event.state
    const node = mission.steps[step]?.nodeId
    const target = step === null ? '' : ['Step ' + (step + 1), node, nodes?.get(node)?.name].filter(Boolean).join(' · ')
    const action = event.type === 'ACTION'
    line = {
      title: [action ? event.actionType || 'Action' : target || 'Step', status].filter(Boolean).join(' · '),
      detail: [action && target, event.actionId, event.reason, event.error?.code, event.error?.message].filter(Boolean).join(' · '),
      color: status === 'FAILED' ? '#dc5454' : ['FINISHED','COMPLETED'].includes(status) ? '#269b77' : 'var(--ui-link)',
    }
  }
  return { ...event, ...line }
}

export function executionSteps(mission, now) {
  return mission.steps.map((step, index) => {
    const report = mission.stepStates[index]
    const current = mission.currentStep === index && !isFinished(mission)
    const end = report?.finishedAt ? Date.parse(report.finishedAt) : current ? now : null
    const duration = report?.startedAt && end != null ? formatDuration(end - Date.parse(report.startedAt)) : '—'
    // The map can add its own actions. Never pair duplicate types by array index.
    const reported = report?.actions || []
    const matched = new Set()
    const actions = step.actions.map(action => {
      const sameType = item => item.actionType === action.actionType
      const candidates = reported.filter(sameType)
      const result = action.actionId
        ? candidates.find(item => item.actionId === action.actionId)
        : candidates.length === 1 && step.actions.filter(sameType).length === 1 ? candidates[0] : null
      if (result) matched.add(result)
      return { ...action, result }
    })
    return { ...step, actions, current, report, duration, state: report?.state || 'PENDING',
      additional: reported.filter(item => !matched.has(item)) }
  })
}

export function nextMission(routes, mission, missions) {
  if (!mission?.robotId || !['RUNNING', 'PAUSED'].includes(mission.state) ||
      !Number.isInteger(mission.currentStep) || mission.currentStep < 0) return null
  const route = routes.find(r => r.missionId === mission.id && r.mapId === mission.mapId &&
    r.robotId === mission.robotId && !lastKnownProgress(r, mission))
  const id = route?.nextMissionId
  if (!id || id === mission.id) return null
  const next = missions?.get(id)
  if (missions && (!next || next.state !== 'ASSIGNED' || next.startedAt ||
      next.robotId !== mission.robotId || next.mapId !== mission.mapId)) return null
  return id
}
