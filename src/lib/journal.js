/**
 * Журнал (контракт 8.4): событие → строка ленты: заголовок, подробность, цвет точки.
 * События миссий — как в карточке миссии (formatEvent), только без её шагов: здесь миссии под рукой нет.
 */
import { formatEvent } from './missions'
import { AVAILABILITY } from './availability'
import { SEVERITY } from './alarms'
import { statusLabel } from './trafficLabels'

export const SOURCES = ['MISSION', 'ROBOT', 'ALARM', 'SYSTEM']

const dateTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23',
})

export function formatEventTime(iso) {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : dateTime.format(date)
}

const GRAY = '#94a3b8'
const CONNECTION = { ONLINE: '#22c55e', HIBERNATING: '#94a3b8' }   // остальное — потеря связи
const missionTrace = {
  ASSIGNMENT_DECIDED: ['Assignment evaluated', '#3b82f6'],
  WAIT_STARTED: ['Wait started', '#b58532'],
  WAIT_CHANGED: ['Wait reason changed', '#b58532'],
  WAIT_ENDED: ['Wait ended', '#269b77'],
  ORDER_SENT: ['Order sent', '#3b82f6'],
  ORDER_ACCEPTED: ['Order accepted', '#269b77'],
  ORDER_REJECTED: ['Order rejected', '#dc5454'],
  ORDER_UNKNOWN: ['Order result unknown', '#b58532'],
}
const robotCommands = {
  COMMAND_ACCEPTED: ['Command accepted', '#3b82f6'],
  COMMAND_SENT: ['Command sent', '#3b82f6'],
  COMMAND_ACKNOWLEDGED: ['Command acknowledged', '#3b82f6'],
  COMMAND_SUCCEEDED: ['Command succeeded', '#269b77'],
  COMMAND_FAILED: ['Command failed', '#dc5454'],
  COMMAND_REJECTED: ['Command rejected', '#dc5454'],
  COMMAND_UNKNOWN: ['Command result unknown', '#b58532'],
}

function commandContext(e) {
  return [
    e.commandId && 'Command ' + e.commandId,
    e.requestId && 'Request ' + e.requestId,
    e.orderId && 'Order ' + e.orderId,
    e.orderUpdateId != null && 'Update ' + e.orderUpdateId,
    e.actionId && 'Action ' + e.actionId,
  ]
}

function tracedMissionLine(e, [title, color]) {
  const reason = e.assignment?.reasonCode || e.reasonCode
  const detail = [
    e.assignment?.decision && statusLabel(e.assignment.decision),
    reason && statusLabel(reason),
    Number.isInteger(e.stepIndex) && e.stepIndex >= 0 && 'Step ' + (e.stepIndex + 1),
    e.assignmentAttemptId && 'Assignment ' + e.assignmentAttemptId,
    e.waitId && 'Wait ' + e.waitId,
    ...commandContext(e),
  ].filter(Boolean).join(' · ')
  return { title, detail, color }
}

function robotLine(e) {
  if (Object.hasOwn(robotCommands, e.type)) {
    const [title, color] = robotCommands[e.type]
    return { title, color, detail: [
      e.operation && statusLabel(e.operation), e.reason || (e.reasonCode && statusLabel(e.reasonCode)),
      ...commandContext(e),
    ].filter(Boolean).join(' · ') }
  }
  switch (e.type) {
    case 'CONNECTION':
      return { title: `Connection ${String(e.state).toLowerCase().replaceAll('_', ' ')}`, detail: '', color: CONNECTION[e.state] || '#ef4444' }
    case 'AVAILABILITY': {
      const meta = AVAILABILITY[e.state]
      return {
        title: meta ? meta.label : e.state,
        detail: (e.reasons || []).map((r) => r.message).join('; '),
        color: meta?.color || GRAY,
      }
    }
    case 'ERROR':
      return {
        title: `${e.cleared ? 'Error cleared' : 'Error'}: ${e.errorType}`,
        detail: [e.level, e.description].filter(Boolean).join(' · '),
        color: e.cleared ? '#22c55e' : (SEVERITY[{ URGENT: 'ERROR', FATAL: 'CRITICAL' }[e.level] || e.level]?.color || '#ef4444'),
      }
    case 'POSITION':
      return { title: 'Position command sent', detail: [e.nodeId, e.mapId, ...commandContext(e)].filter(Boolean).join(' · '), color: '#3b82f6' }
    case 'PAUSED':
      return { title: 'Pause command sent', detail: commandContext(e).filter(Boolean).join(' · '), color: '#3b82f6' }
    case 'RESUMED':
      return { title: 'Resume command sent', detail: commandContext(e).filter(Boolean).join(' · '), color: '#3b82f6' }
    case 'REGISTERED':
      return { title: 'Registered', detail: `${e.manufacturer} · ${e.serialNumber}`, color: '#3b82f6' }
    case 'DELETED':
      return { title: 'Deleted', detail: e.canceledMission ? `mission ${e.canceledMission} canceled` : '', color: GRAY }
    default:
      return { title: e.type, detail: '', color: GRAY }
  }
}

function alarmLine(e) {
  const color = SEVERITY[e.severity]?.color || GRAY
  if (e.type === 'RAISED') return { title: `Alarm: ${e.title}`, detail: e.code, color }
  if (e.type === 'CLEARED') return { title: `Alarm cleared: ${e.title}`, detail: e.reason || '', color: '#22c55e' }
  if (e.type === 'ACKED') return { title: `Alarm acknowledged: ${e.title}`, detail: e.by ? `by ${e.by}` : '', color: GRAY }
  return { title: `Alarm ${e.type}`, detail: e.title || '', color }
}

function systemLine(e) {
  if (e.type === 'MAP_SAVED') {
    return { title: 'Map saved', detail: `${e.mapId} v${e.version}${e.forced ? ' · consequences accepted' : ''}`, color: '#3b82f6' }
  }
  if (e.type === 'MAP_DELETED') return { title: 'Map deleted', detail: e.mapId, color: GRAY }
  return { title: e.type, detail: '', color: GRAY }
}

// → { title, detail, color }; кто (робот, миссия) — в отдельных полях события, их показывает лента
export function formatJournalEvent(e) {
  if (e.source === 'MISSION') {
    if (Object.hasOwn(missionTrace, e.type)) return tracedMissionLine(e, missionTrace[e.type])
    if (!['STATE', 'STEP', 'ACTION'].includes(e.type)) return { title: e.type, detail: '', color: GRAY }
    const line = formatEvent(e, null)
    return { ...line, title: `Mission ${line.title.toLowerCase()}` }
  }
  if (e.source === 'ROBOT') return robotLine(e)
  if (e.source === 'ALARM') return alarmLine(e)
  return systemLine(e)
}

export const EVENT_TYPES = [
  'STATE', 'STEP', 'ACTION', 'CONNECTION', 'AVAILABILITY', 'ERROR', 'POSITION',
  'PAUSED', 'RESUMED', 'REGISTERED', 'DELETED', 'RAISED', 'CLEARED', 'ACKED', 'MAP_SAVED', 'MAP_DELETED',
  ...Object.keys(missionTrace), ...Object.keys(robotCommands),
]

export function journalMatches(line, query) {
  const text = query.trim().toLowerCase()
  return !text || [line.title, line.detail, line.source, line.type, line.code, line.robotId, line.missionId, line.alarmId]
    .join(' ').toLowerCase().includes(text)
}

export function eventFields(line) {
  return [formatEventTime(line.at), line.title, line.source, line.robotId, line.missionId, line.detail, line.type, line.alarmId]
}

export function journalCsv(lines) {
  const header = ['Date & time', 'Event', 'Source', 'Robot', 'Mission', 'Details', 'Type', 'Alarm ID']
  return csvTable(header, lines.map(eventFields))
}

export function csvTable(header, rows) {
  // Keep robot-reported strings literal when opened in spreadsheet software.
  function cell(value) {
    const text = String(value ?? '')
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n')
}
