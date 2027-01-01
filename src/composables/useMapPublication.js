import { ref, shallowRef } from 'vue'
import { useMessage } from 'naive-ui'
import { ApiError, getMockMode } from '../api/client'
import { getMap } from '../api/maps'
import { mapChanges } from '../lib/editor/changes'
import { matchesPublication } from '../lib/mapDrafts'
import { differentInstance } from '../lib/liveMap'
import { mapServerIssues } from '../lib/mapApplication'
import { useRiskyAction } from './useRiskyAction'

export function useMapPublication({ store, map, unfinishedSlam }) {
  const msg = useMessage()
  const risky = useRiskyAction()
  const saving = ref(false)
  const showReview = ref(false)
  const showConflict = ref(false)
  const conflictVersion = ref(null)
  const reviewedBase = shallowRef(null)
  const rejected = shallowRef(null)
  let reviewedMap

  function conflict(version) {
    conflictVersion.value = version
    showConflict.value = true
  }

  function reviewSave() {
    if (unfinishedSlam()) return msg.warning('Finish or cancel the SLAM operation before saving.')
    const base = store.saved(map.value.id)
    if (!base?.full || !matchesPublication(map.value, base, store.drafts.get(map.value.id)) || conflictVersion.value) {
      return conflict(conflictVersion.value ?? base?.version)
    }
    reviewedBase.value = base
    reviewedMap = map.value
    rejected.value = null
    showReview.value = true
  }

  // Verify again after operator confirmation, including a second confirmation with force.
  async function publish(snapshot, base, force) {
    const current = await getMap(snapshot.id)
    if (map.value !== snapshot || store.saved(snapshot.id) !== base) {
      throw new Error('Review the current changes before saving.')
    }
    if (!matchesPublication(base, current) || mapChanges(base, current).changed) {
      // Keep the draft and the new instance separate so an explicit discard can load the latter.
      if (differentInstance(base, current)) {
        if (!snapshot.dirty) store.update(snapshot.id, {})
        store.cachePublished(snapshot.id, current)
      }
      throw new ApiError(409, 'VERSION_CONFLICT', 'Map changed during review.', { currentVersion: current.version })
    }
    return store.save(snapshot.id, { force, snapshot })
  }

  async function saveToBackend() {
    if (saving.value || !showReview.value || !map.value) return
    showReview.value = false
    const snapshot = reviewedMap
    const base = reviewedBase.value
    saving.value = true
    try {
      const result = await risky(force => publish(snapshot, base, force), {
        title: 'Saving this map has consequences',
        positiveText: 'Save anyway',
      })
      if (map.value?.id !== snapshot.id) return
      if (!result) return msg.info('Not saved')
      msg.success('Saved v' + result.version + (getMockMode() ? ' (mock)' : ''))
    } catch (e) {
      if (map.value?.id !== snapshot.id) return
      if (e.code === 'VERSION_CONFLICT') conflict(e.details?.currentVersion ?? null)
      else if (e.code === 'INVALID_MAP') {
        rejected.value = { snapshot, issues: mapServerIssues(e.details?.issues) }
        msg.error('Not saved · ' + (e.details?.errors || [e.message]).join(' · '), { duration: 10000 })
      } else if (e instanceof ApiError && (!e.status || e.status >= 500)) {
        msg.warning('Save unconfirmed. Compare the published version before saving again.')
      } else msg.error('Save failed · ' + (e.code ? e.code + ' — ' : '') + e.message)
    } finally {
      saving.value = false
      reviewedBase.value = null
      reviewedMap = null
    }
  }

  return { saving, showReview, showConflict, conflictVersion, reviewedBase, rejected, reviewSave, saveToBackend }
}
