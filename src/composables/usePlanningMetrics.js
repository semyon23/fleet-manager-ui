import { onScopeDispose, shallowRef, watch } from 'vue'
import { ApiError, getMockMode } from '../api/client'
import { getPlanningMetrics } from '../api/planningMetrics'
import { matchesMetricsContext, matchesMetricsMap, planningPeriod } from '../lib/planningMetrics'

const empty = () => ({ data: null, cycleId: null, pending: false, notice: '', error: '' })
const mapKey = map => map && JSON.stringify([map.id, map.mapInstanceId])

async function readReport(map, period, base, cycleId) {
  const data = await getPlanningMetrics(map, period, base, cycleId)
  if (!matchesMetricsMap(data, map) || !matchesMetricsContext(data, base))
    throw new ApiError(409, 'CONTEXT_CHANGED', 'Planning context changed.')
  if (cycleId && data.cycle?.cycleId !== cycleId)
    throw new ApiError(404, 'CYCLE_NOT_FOUND', 'Cycle outside available data.')
  return data
}

export function usePlanningMetrics({ getMap, range, refreshMaps }) {
  const state = shallowRef(empty())
  const mock = getMockMode()
  let generation = 0

  async function load(cycleId = null) {
    const request = ++generation
    const map = getMap()
    const period = planningPeriod(range.value)
    const base = state.value.data
    if (!map || mock) { state.value = empty(); return }
    if (!period) {
      state.value = { ...empty(), error: 'Select a start before the end of the period.' }
      return
    }

    state.value = { ...state.value, pending: true, notice: '', error: '' }
    let notice = ''
    let selectedCycle = cycleId
    try {
      let data
      try {
        data = await readReport(map, period, base, cycleId)
      } catch (error) {
        if (request !== generation) return
        if (error.status === 409) {
          notice = 'Planning context changed. Showing the latest available cycle.'
          state.value = { ...empty(), pending: true }
          await refreshMaps()
          if (request !== generation) return
        } else if (error.code === 'CYCLE_NOT_FOUND' && cycleId) {
          notice = cycleId + ' is outside the available history. Showing the latest available cycle.'
        } else throw error
        selectedCycle = null
        data = await readReport(getMap(), period, null)
      }
      if (request === generation) state.value = { ...empty(), data, cycleId: selectedCycle, notice }
    } catch (error) {
      if (request === generation) state.value = { ...state.value, pending: false, error: error.message || 'Planning metrics unavailable.' }
    }
  }

  watch([() => mapKey(getMap()), () => range.value], () => {
    state.value = empty()
    void load()
  }, { immediate: true, flush: 'sync' })
  onScopeDispose(() => { generation++ })

  return { state, mock, load }
}
