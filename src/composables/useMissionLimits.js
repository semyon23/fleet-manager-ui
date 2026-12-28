import { shallowRef } from 'vue'
import { readLimits } from '../lib/missionMonitor'

const key = 'fm.missions.warningMinutes'
function load() {
  try { return readLimits(JSON.parse(localStorage.getItem(key))) }
  catch { return readLimits() }
}

export const missionLimits = shallowRef(load())

export function saveLimits(values) {
  missionLimits.value = readLimits(values)
  try {
    localStorage.setItem(key, JSON.stringify(missionLimits.value))
    return true
  } catch { return false }
}
