import { defineStore } from 'pinia'
import { onScopeDispose, reactive, watch } from 'vue'
import { getBaseUrl, getMockMode } from '../api/client'
import { getRecoveryAssessment, getRobotCommand, sendRobotCommand } from '../api/operatorCommands'
import { isLastReported, sameRegistration } from '../lib/fleet'
import { stateIsFresh } from '../lib/livePositions'
import { localizationReport } from '../lib/robotPlacement'
import { assessmentIssue, commandMatches, commandPayload, finalCommandStatuses, operationLabels } from '../lib/operatorCommand'
import { commandRequestId, commandScope, forgetCommand, saveCommand, savedCommand } from '../storage/robotCommands'
import { useRobotsStore } from './robots'

const POLL_MS = 2000
const RECONCILE_MS = 60_000
const REFRESH_CONTEXT = new Set(['REGISTRATION_CHANGED', 'ASSESSMENT_CHANGED', 'INVALID_STATE', 'REQUEST_CONFLICT'])
const busy = entry => ['checking', 'sending', 'waiting'].includes(entry.phase)

function viewLabel(kind, command) {
  return kind === 'position' && command ? 'Position ' + command.mapId + ' / ' + command.nodeId : operationLabels[kind]
}

function observe(entry, robot, interval) {
  if (!entry.sentAt || !stateIsFresh(robot, Date.now(), interval) || Date.parse(robot.lastStateAt) <= entry.sentAt) return
  if (entry.kind === 'position') {
    if (entry.expected) entry.observation = localizationReport(robot, entry)
  } else {
    entry.observation = robot.paused ? 'Robot reports paused' : 'Robot reports pause cleared'
  }
}

export const useRobotCommands = defineStore('robotCommands', () => {
  const fleet = useRobotsStore()
  const entries = reactive(new Map())
  let restored = new Map()
  const server = commandScope(getBaseUrl(), getMockMode())
  let timer = null
  let polling = false
  let disposed = false

  const active = entry => !disposed && entries.get(entry.id) === entry
  const matchingRobot = entry => fleet.byId.get(entry.id)?.registrationId === entry.registrationId

  function blocked(robot, kind) {
    if (!robot?.registrationId) return true
    const entry = entries.get(robot.id)
    if (!entry || !sameRegistration(entry, robot)) return false
    if (busy(entry)) return true
    return entry.phase === 'unknown' && (kind !== 'pause' || entry.kind === 'pause')
  }

  function dismiss(id) {
    const entry = entries.get(id)
    if (!entry || busy(entry) || entry.phase === 'unknown') return
    try { forgetCommand(server, entry) } catch { /* The saved result can be read again after reload. */ }
    entries.delete(id)
  }

  function stopTimer() {
    clearTimeout(timer)
    timer = null
  }

  function scheduleRead() {
    if (disposed || document.hidden || polling) return
    stopTimer()
    const due = Math.min(...[...entries.values()].map(entry => entry.nextRead ?? Infinity))
    if (Number.isFinite(due)) timer = setTimeout(readDue, Math.max(0, due - performance.now()))
  }

  function rememberReceipt(entry, receipt) {
    if (!commandMatches(entry, receipt)) return false
    const newCommandId = entry.commandId !== receipt.commandId
    entry.commandId = receipt.commandId
    entry.receipt = receipt
    if (finalCommandStatuses.has(receipt.commandStatus)) {
      entry.phase = receipt.commandStatus.toLowerCase()
      entry.nextRead = null
    } else {
      entry.phase = receipt.commandStatus === 'UNKNOWN' ? 'unknown' : 'waiting'
    }
    entry.message = receipt.reason || receipt.reasonCode || ''
    try {
      if (newCommandId && savedCommand(server, entry)?.requestId === entry.requestId) saveCommand(server, entry)
    } catch { /* The original request ID still allows lookup. */ }
    return true
  }

  function markUnknown(entry, message) {
    entry.phase = 'unknown'
    entry.message = message
  }

  async function lookup(entry) {
    entry.nextRead = null
    entry.reading = true
    try {
      const result = await getRobotCommand(entry)
      if (!active(entry) || !matchingRobot(entry)) return
      if (!rememberReceipt(entry, result)) markUnknown(entry, 'FMS returned a different command.')
    } catch (error) {
      if (!active(entry) || !matchingRobot(entry)) return
      if (error.status !== 404) markUnknown(entry, 'Command status unavailable. Checking again…')
    } finally { entry.reading = false }
    if (!active(entry) || !matchingRobot(entry) || finalCommandStatuses.has(entry.receipt?.commandStatus)) return
    if (performance.now() >= entry.checkUntil) markUnknown(entry, 'No confirmed result. Read the command again.')
    else entry.nextRead = performance.now() + POLL_MS
  }

  async function readDue() {
    timer = null
    if (disposed || document.hidden) return
    polling = true
    try {
      const due = [...entries.values()].filter(entry => entry.nextRead != null && entry.nextRead <= performance.now())
      await Promise.all(due.slice(0, 4).map(lookup))
    } finally {
      polling = false
      scheduleRead()
    }
  }

  function readAgain(id) {
    const entry = entries.get(id)
    if (!entry?.requestId || entry.phase !== 'unknown' || entry.nextRead != null || entry.reading) return
    entry.nextRead = performance.now()
    entry.checkUntil = entry.nextRead + RECONCILE_MS
    scheduleRead()
  }

  function verifyContext(entry, current, reviewed) {
    if (!sameRegistration(entry, current) || current.lifecycle !== 'ACTIVE' || isLastReported(current, fleet.lastPollError) ||
        current.mapId !== entry.mapId || current.assignedMapId !== entry.assignedMapId ||
        (entry.kind !== 'pause' && !stateIsFresh(current, Date.now(), fleet.pollSeconds))) {
      return 'Robot state or map changed. Review the current robot.'
    }
    return assessmentIssue(current, entry.kind, reviewed, entry)
  }

  async function submit(entry, reviewed) {
    try {
      const assessment = await getRecoveryAssessment(entry.id, entry.registrationId)
      if (!active(entry)) return
      const issue = verifyContext(entry, fleet.byId.get(entry.id), assessment)
      if (issue || assessment.assessmentId !== reviewed.assessmentId) {
        entry.phase = 'rejected'
        entry.message = issue || 'The recovery assessment changed. Review it again.'
        void fleet.pollOnce()
        return
      }
      entry.sentAt = Date.now()
      entry.afterPoll = fleet.pollStarted
      entry.checkUntil = performance.now() + RECONCILE_MS
      entry.requestId = commandRequestId()
      try { saveCommand(server, entry) }
      catch {
        entry.requestId = null
        entry.phase = 'rejected'
        entry.message = 'Browser storage is unavailable. The command could not be saved for recovery.'
        return
      }
      entry.phase = 'sending'
      entry.message = ''
      const result = await sendRobotCommand(entry.id, entry.kind, commandPayload(entry, assessment), entry.requestId)
      if (!active(entry) || !matchingRobot(entry)) return
      if (!rememberReceipt(entry, result)) markUnknown(entry, 'Command reply unverified. Looking up the request.')
    } catch (error) {
      if (!active(entry) || !matchingRobot(entry)) return
      if (rememberReceipt(entry, error.result)) {
        entry.message ||= error.message
      } else {
        const refused = error.status >= 400 && error.status < 500 && error.status !== 408
        if (!entry.requestId || refused) {
          entry.phase = 'rejected'
          entry.message = [error.code, error.message].filter(Boolean).join(' · ')
          try { if (entry.requestId) forgetCommand(server, entry) } catch { /* Keep request ID for read-only lookup. */ }
        } else markUnknown(entry, 'No confirmed response. Looking up the request.')
      }
      if (REFRESH_CONTEXT.has(error.code)) void fleet.pollOnce()
    } finally {
      if (active(entry) && entry.requestId && (entry.phase === 'waiting' || entry.phase === 'unknown')) {
        entry.nextRead = performance.now() + (entry.receipt ? POLL_MS : 0)
        scheduleRead()
      }
    }
  }

  function send(robot, kind, target, assessment) {
    const current = fleet.byId.get(robot.id)
    const issue = assessmentIssue(current, kind, assessment, target)
    if (!Object.hasOwn(operationLabels, kind) || !sameRegistration(robot, current) || blocked(current, kind) || issue ||
        robot.mapId !== current.mapId || robot.assignedMapId !== current.assignedMapId ||
        (kind === 'position' && !target)) return null
    const { id, registrationId, createdAt, manufacturer, serialNumber, assignedMapId, mapId } = current
    const entry = reactive({
      id, registrationId, createdAt, manufacturer, serialNumber, assignedMapId, mapId, kind, ...target,
      label: viewLabel(kind, target?.command), phase: 'checking', message: '', previousState: current.lastStateAt,
    })
    if (verifyContext(entry, current, assessment)) return null
    entries.set(id, entry)
    void submit(entry, assessment)
    return entry
  }

  function reconcileFleet() {
    for (const [id, entry] of entries) {
      const robot = fleet.byId.get(id)
      if (!sameRegistration(entry, robot)) entries.delete(id)
      else if (fleet.pollApplied > (entry.afterPoll ?? 0)) observe(entry, robot, fleet.pollSeconds)
    }
    const now = performance.now()
    const checked = new Map()
    for (const robot of fleet.byId.values()) {
      if (!robot.registrationId) continue
      checked.set(robot.id, robot.registrationId)
      if (entries.has(robot.id) || restored.get(robot.id) === robot.registrationId) continue
      const record = savedCommand(server, robot)
      if (!record) continue
      const { createdAt, manufacturer, serialNumber } = robot
      entries.set(robot.id, {
        ...record, createdAt, manufacturer, serialNumber, label: viewLabel(record.kind, record.command),
        phase: 'unknown', message: 'Restoring saved command…', nextRead: now, checkUntil: now + RECONCILE_MS,
      })
    }
    restored = checked
    scheduleRead()
  }

  function onVisibility() {
    if (document.hidden) stopTimer()
    else scheduleRead()
  }

  watch(() => fleet.byId, reconcileFleet, { immediate: true })
  document.addEventListener('visibilitychange', onVisibility)
  onScopeDispose(() => {
    disposed = true
    stopTimer()
    document.removeEventListener('visibilitychange', onVisibility)
  })

  return { entries, blocked, send, dismiss, readAgain }
})
