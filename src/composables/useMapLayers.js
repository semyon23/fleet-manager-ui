import { computed, ref, shallowRef, watch } from 'vue'
import { profiles, readMapProfile } from '../lib/mapProfiles'

const key = 'fm.liveMap.layers'

export function useMapLayers() {
  let saved
  try {
    saved = JSON.parse(localStorage.getItem(key))
  } catch { /* Use defaults. */ }
  const initial = readMapProfile(saved)
  const profile = ref(initial.profile)
  const custom = shallowRef(initial.custom)
  const layers = computed({
    get: () => profiles[profile.value] ?? custom.value,
    set(value) {
      custom.value = value
      profile.value = 'Custom'
    },
  })
  watch([profile, custom], ([name, preferences]) => {
    // Keep active flags at the top level for older clients.
    const data = { ...layers.value, profile: name }
    if (name !== 'Custom') data.custom = preferences
    try { localStorage.setItem(key, JSON.stringify(data)) } catch { /* Session only. */ }
  })
  return { profile, layers }
}
