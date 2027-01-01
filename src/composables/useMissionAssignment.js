import { computed, ref, shallowRef, watch } from 'vue'
import { getMockMode } from '../api/client'
import { getMissionAssignment } from '../api/missions'

function matches(mission, data) {
  return mission.id === data.missionId && mission.mapId === data.mapId &&
    mission.missionRevision === data.missionRevision &&
    ['mapInstanceId', 'mapVersion', 'robotId', 'requestedRobotId', 'registrationId', 'assignmentAttemptId']
      .every(key => (mission[key] ?? null) === (data[key] ?? null))
}

export function useMissionAssignment(mission, rereadMission) {
  const state = shallowRef({ status: 'idle' })
  const refresh = ref(0)
  const key = computed(() => {
    const m = mission.value
    return !m || !Number.isInteger(m.missionRevision) || getMockMode() ? null : JSON.stringify([m.id, m.missionRevision])
  })

  watch([key, refresh], async ([revision], _, cleanup) => {
    if (!revision) { state.value = { status: 'idle' }; return }
    let active = true
    cleanup(() => { active = false })
    const { id } = mission.value
    state.value = { status: 'loading' }
    try {
      let data = await getMissionAssignment(id)
      if (!active || key.value !== revision) return
      if (!matches(mission.value, data)) {
        await rereadMission(() => !active)
        if (!active || key.value !== revision) return
        data = await getMissionAssignment(id)
      }
      if (active && key.value === revision) {
        state.value = matches(mission.value, data)
          ? { status: 'ready', data } : { status: 'changed' }
      }
    } catch (error) {
      if (active && key.value === revision) {
        state.value = { status: [404, 405, 501].includes(error.status) ? 'unavailable' : 'error' }
      }
    }
  }, { immediate: true })

  const data = computed(() => state.value.data && mission.value && matches(mission.value, state.value.data)
    ? state.value.data : null)
  return { state, data, refresh: () => { refresh.value++ } }
}
