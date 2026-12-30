import { defineStore } from 'pinia'
import { reactive, watchEffect } from 'vue'
import { pauseRobot, resumeRobot, setPosition } from '../api/robots'
import { usePositionStatus } from '../composables/usePositionStatus'
import { isLastReported, sameRegistration } from '../lib/fleet'
import { stateIsFresh } from '../lib/livePositions'
import { assignmentLocked } from '../lib/robotMaps'
import { atTarget, localizationReport } from '../lib/robotPlacement'
import { useRobotsStore } from './robots'
import { useMapsStore } from './maps'

const labels = { pause: 'Pause', resume: 'Resume', position: 'Place on node' }
const pending = entry => entry.phase === 'sending' || entry.phase === 'waiting'

function finish(entry, phase, message) {
  entry.phase = phase
  entry.message = message
  entry.finishedAt = Date.now()
}

function unknown(entry, reason) {
  finish(entry, 'unknown', entry.label + ' · Result unknown. ' + reason)
}

// A matching State is an observation, not an acknowledgement of this particular POST.
function observe(entry, robot, now, pollSeconds) {
  const at = Date.parse(robot.lastStateAt)
  if (!stateIsFresh(robot, now, pollSeconds) || at < entry.sentAt || at <= entry.previousAt) return
  entry.previousAt = at
  if (entry.kind === 'position') {
    const report = localizationReport(robot, entry)
    if (!report) return
    if (!atTarget(robot, entry.command)) {
      entry.message = report + ' Waiting for the selected position…'
      return
    }
    finish(entry, 'observed', report)
  } else if (robot.paused === (entry.kind === 'pause')) {
    finish(entry, 'observed', robot.paused ? 'Robot paused' : 'Robot reports pause cleared')
  }
}

export const useRobotCommands = defineStore('robotCommands', () => {
  const fleet = useRobotsStore()
  const maps = useMapsStore()
  const { now } = usePositionStatus()
  const entries = reactive(new Map())

  function blocked(robot, kind) {
    const entry = entries.get(robot.id)
    if (!entry || (!pending(entry) && entry.phase !== 'unknown')) return false
    // Keep Pause available if the robot can move, even after an uncertain Resume.
    return kind !== 'pause' || entry.kind === 'pause' || (entry.kind === 'position' && pending(entry))
  }

  function dismiss(id) {
    const entry = entries.get(id)
    if (entry && !entry.inFlight && !pending(entry)) entries.delete(id)
  }

  async function submit(entry) {
    const { id, kind } = entry
    try {
      if (kind === 'position') await setPosition(id, entry.command)
      else if (kind === 'pause') await pauseRobot(id)
      else await resumeRobot(id)
      if (entries.get(id) !== entry || entry.phase !== 'sending') return
      entry.phase = 'waiting'
      entry.message = entry.label + ' sent. Waiting for a new robot state…'
    } catch (error) {
      if (entries.get(id) !== entry || entry.phase !== 'sending') return
      if (error.status >= 400 && error.status < 500 && error.status !== 408) {
        const reason = error.details ? Object.values(error.details).join(' · ') : error.message
        finish(entry, 'rejected', 'Command rejected · ' + (reason || error.code))
      } else {
        unknown(entry, 'No reliable response. Check the robot state.')
      }
    } finally {
      entry.inFlight = false
    }
  }

  function send(robot, kind, target) {
    const current = fleet.byId.get(robot.id)
    const sentAt = Date.now()
    if (!Object.hasOwn(labels, kind) || !sameRegistration(current, robot) || blocked(current, kind) ||
        current.lifecycle !== 'ACTIVE' || isLastReported(current, fleet.lastPollError) ||
        current.assignedMapId !== robot.assignedMapId || current.mapId !== robot.mapId) return null
    if (kind !== 'pause' && (!stateIsFresh(current, sentAt, fleet.pollSeconds) ||
        !stateIsFresh(robot, sentAt, fleet.pollSeconds))) return null
    if (kind === 'position') {
      if (!target || assignmentLocked(current) || assignmentLocked(robot) ||
          (current.assignedMapId && current.assignedMapId !== target.command.mapId)) return null
    } else if (current.paused !== (kind === 'resume')) return null

    const { id, registrationId, manufacturer, serialNumber, createdAt, assignedMapId, mapId } = current
    const label = kind === 'position' ? 'Position ' + target.command.mapId + ' / ' + target.command.nodeId : labels[kind]
    const entry = reactive({
      id, registrationId, manufacturer, serialNumber, createdAt, assignedMapId, mapId, kind, ...target,
      label, phase: 'sending', inFlight: true, message: 'Sending ' + label + '…',
      previousState: robot.lastStateAt,
      sentAt, afterPoll: fleet.pollStarted,
      previousAt: Math.max(Date.parse(current.lastStateAt) || 0, Date.parse(robot.lastStateAt) || 0),
      deadline: sentAt + Math.max(15000, fleet.pollSeconds * 2000),
    })
    entries.set(id, entry)
    submit(entry)
    return entry
  }

  function reconcile(entry, robot, time) {
    if (!sameRegistration(entry, robot) || robot.lifecycle !== 'ACTIVE') {
      entries.delete(entry.id)
      return
    }
    if (entry.phase === 'unknown') return
    const target = entry.command?.mapId
    const mapChanged = entry.assignedMapId !== robot.assignedMapId ||
      (robot.mapId !== entry.mapId && robot.mapId !== target) ||
      (target && maps.saved(target)?.version > entry.mapVersion)
    const disconnected = isLastReported(robot, fleet.lastPollError)
    if (!pending(entry)) {
      const changed = entry.kind === 'position' ? robot.driving || !atTarget(robot, entry.command) : robot.paused !== (entry.kind === 'pause')
      if (time - entry.finishedAt >= 8000 || mapChanged || disconnected || (entry.phase === 'observed' && changed)) {
        entries.delete(entry.id)
      }
      return
    }
    if (mapChanged) unknown(entry, 'Map changed. Check the robot location.')
    else if (disconnected) unknown(entry, 'Connection lost. Check the robot state.')
    else if (target && robot.driving) unknown(entry, 'Robot started moving. Check the robot location.')
    else if (time >= entry.deadline) unknown(entry, 'No matching state before timeout.')
    else if (entry.phase === 'waiting' && fleet.pollApplied > entry.afterPoll) {
      observe(entry, robot, time, fleet.pollSeconds)
    }
  }

  // Only watch robots with a command. Reuse the fleet poll and the shared UI clock.
  watchEffect(() => {
    for (const [id, entry] of entries) {
      reconcile(entry, fleet.byId.get(id), Math.max(now.value.getTime(), Date.now()))
    }
  })

  return { entries, blocked, send, dismiss }
})
