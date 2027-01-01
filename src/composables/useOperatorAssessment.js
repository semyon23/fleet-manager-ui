import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { getRecoveryAssessment } from '../api/operatorCommands'
import { assessmentMatches } from '../lib/operatorCommand'

const REFRESH_MS = 5000

export function useOperatorAssessment(getRobot) {
  const result = shallowRef({ data: null, error: '' })
  const assessment = computed(() => result.value.data)
  let context
  let timer

  async function refresh() {
    const read = context
    if (!read || read.pending || document.hidden) return
    read.pending = true
    try {
      const data = await getRecoveryAssessment(read.robot.id, read.robot.registrationId)
      if (read !== context) return
      result.value = assessmentMatches(getRobot(), data)
        ? { data, error: '' } : { data: null, error: 'Robot registration changed.' }
    } catch (e) {
      if (read === context) result.value = { data: null, error: [e.code, e.message].filter(Boolean).join(' · ') }
    } finally { read.pending = false }
  }

  watch(() => {
    const r = getRobot()
    return r?.registrationId ? JSON.stringify([r.id, r.registrationId, r.track, r.assignedMapId, r.paused, r.lifecycle]) : null
  }, key => {
    context = key ? { robot: getRobot() } : null
    result.value = { data: null, error: '' }
    void refresh()
  }, { immediate: true, flush: 'sync' })

  onMounted(() => {
    timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
  })
  onScopeDispose(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', refresh)
    context = null
  })
  return { assessment, result, refresh }
}
