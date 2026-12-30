import { defineStore } from 'pinia'
import { ref, shallowRef, computed, watch } from 'vue'
import { eventSeconds, startEventPolling } from '../composables/useEventPolling'
import { mergeById, sortAlarms, badgeOf } from '../lib/alarms'
import { alarmOwners, matchesAlarmRegistration, summarizeActiveAlarms } from '../lib/liveAlarms'
import { freshnessLimit } from '../lib/livePositions'
import { useRobotsStore } from './robots'

/**
 * Открытые тревоги (контракт 8.3): неподтверждённые и активные — для значка в шапке и вкладки Alarms.
 * Общий опрос из App.vue, пока вкладка браузера видна (9.1).
 */
export const useAlarmsStore = defineStore('alarms', () => {
  const fleet = useRobotsStore()
  const owners = shallowRef(new Map())
  const acknowledging = ref(false)
  const checkedAt = ref(null)
  const snapshot = shallowRef(null)
  const error = ref(null)
  let stop = null
  let pending = null

  const hasLoaded = computed(() => snapshot.value !== null)
  const open = computed(() => snapshot.value ? mergeById(snapshot.value.unacknowledged, snapshot.value.active) : [])
  const activeByRobot = computed(() => summarizeActiveAlarms(snapshot.value?.active || [], fleet.byId, owners.value))
  const sorted = computed(() => sortAlarms(open.value))
  const badge = computed(() => badgeOf(open.value))

  function hasCurrentRobot(alarm) {
    const owner = owners.value.get(alarm.id)
    if (!alarm.registrationId && !owner) return false
    return matchesAlarmRegistration(alarm, fleet.byId.get(alarm.robotId), owner)
  }

  function staleAt(now) {
    return !!error.value || (hasLoaded.value && now - checkedAt.value >= freshnessLimit(eventSeconds.value))
  }

  function publish(active, unacknowledged, atRequest) {
    snapshot.value = { active, unacknowledged }
    owners.value = alarmOwners(open.value, fleet.byId, owners.value, atRequest)
  }

  // Reconcile legacy alarms when the independently polled fleet catches up.
  watch(() => fleet.byId, robots => {
    if (open.value.length) owners.value = alarmOwners(open.value, robots, owners.value)
  }, { flush: 'sync' })

  async function loadPages(listAlarms, filter, request) {
    const items = []
    const cursors = new Set()
    let before
    while (request === pending) {
      const page = await listAlarms({ ...filter, limit: 200, before })
      items.push(...page.items.filter(a => filter.active ? a.active : !a.acknowledgedAt))
      if (page.nextCursor === null) break
      if (cursors.has(page.nextCursor)) throw new Error('Repeated cursor while loading alarms')
      cursors.add(page.nextCursor)
      before = page.nextCursor
    }
    return items
  }

  async function refresh() {
    if (pending || acknowledging.value || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return
    const request = Symbol()
    const atRequest = fleet.byId
    pending = request
    try {
      const api = await import('../api')   // лениво — как в сторе роботов
      if (request !== pending) return
      const [unacked, active] = await Promise.all([
        loadPages(api.alarms.listAlarms, { acknowledged: 'false' }, request),
        loadPages(api.alarms.listAlarms, { active: 'true' }, request),
      ])
      if (request !== pending) return
      publish(active, unacked, atRequest)
      checkedAt.value = Date.now()
      error.value = null
    } catch (e) {
      if (request === pending) error.value = e?.message || 'Failed to load alarms'
    } finally {
      if (request === pending) pending = null
    }
  }

  function startPolling() {
    if (!stop) stop = startEventPolling(refresh)
  }
  function stopPolling() {
    stop?.()
    stop = null
    pending = null
  }

  // Freeze the IDs at confirmation. Control accepts one POST per alarm.
  async function ackMany(ids) {
    if (acknowledging.value) throw new Error('Acknowledgement already in progress')
    acknowledging.value = true
    pending = null
    const queue = [...new Set(ids)]
    const updated = new Map()
    const failed = []
    try {
      const api = await import('../api')
      async function worker() {
        while (queue.length) {
          const id = queue.pop()
          try {
            const alarm = await api.alarms.ackAlarm(id)
            if (alarm.id !== id || !alarm.acknowledgedAt) throw new Error('Acknowledgement not confirmed')
            updated.set(id, alarm)
          } catch (error) {
            failed.push({ id, error })
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker))
      if (snapshot.value && updated.size) {
        const keep = a => !updated.has(a.id)
        publish([...snapshot.value.active.filter(keep), ...[...updated.values()].filter(a => a.active)],
          snapshot.value.unacknowledged.filter(keep))
      }
      return { updated, failed }
    } finally {
      acknowledging.value = false
    }
  }

  async function ack(id) {
    const { updated, failed } = await ackMany([id])
    if (failed.length) throw failed[0].error
    return updated.get(id)
  }

  return { snapshot, hasLoaded, open, activeByRobot, sorted, badge, error, checkedAt, staleAt, hasCurrentRobot,
    refresh, startPolling, stopPolling, acknowledging, ack, ackMany }
})
