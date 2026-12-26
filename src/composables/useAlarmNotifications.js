import { onBeforeUnmount, watch } from 'vue'
import { useStorage } from '@vueuse/core'
import { useMessage } from 'naive-ui'
import { useAlarmsStore } from '../stores/alarms'
import { SEVERITY, severityOf } from '../lib/alarms'

export const notificationDefaults = { popup: true, sound: false, minimum: 'ERROR' }
export const notifications = useStorage('fm.notifications', { ...notificationDefaults }, undefined, { mergeDefaults: true })

export function newAlarms(active, previous, minimum) {
  if (!previous) return []
  const known = new Set(previous.map(a => a.id))
  const rank = SEVERITY[minimum]?.rank ?? SEVERITY.ERROR.rank
  return active.filter(a => !known.has(a.id) && severityOf(a).rank >= rank)
    .sort((a, b) => severityOf(b).rank - severityOf(a).rank)
}

export function useAlarmNotifications() {
  const alarms = useAlarmsStore()
  const message = useMessage()
  let audio

  // Browsers require a user gesture to allow sound. Unlock silently.
  function unlock() {
    if (!notifications.value.sound || !window.AudioContext) return
    audio ??= new AudioContext()
    if (audio.state === 'suspended') audio.resume().catch(() => {})
  }
  document.addEventListener('click', unlock)
  document.addEventListener('keydown', unlock)
  watch(() => notifications.value.sound, enabled => {
    if (enabled) unlock()
    else release()
  })
  function release() {
    audio?.close().catch(() => {})
    audio = null
  }
  onBeforeUnmount(() => {
    document.removeEventListener('click', unlock)
    document.removeEventListener('keydown', unlock)
    release()
  })

  watch(() => alarms.snapshot?.active, (active, previous) => {
    const { minimum, popup, sound } = notifications.value
    if (!active || (!popup && !sound)) return
    const fresh = newAlarms(active, previous, minimum)
    if (!fresh.length) return
    // One notification per update, including when many robots disconnect together.
    const first = fresh[0]
    if (popup) {
      const text = [severityOf(first).label, first.robotId, first.title, fresh.length > 1 ? '+' + (fresh.length - 1) : '']
        .filter(Boolean).join(' · ')
      message.create(text, { type: ['CRITICAL', 'ERROR'].includes(first.severity) ? 'error' : 'warning', duration: 6000 })
    }
    if (!sound || audio?.state !== 'running') return
    const tone = audio.createOscillator()
    const gain = audio.createGain()
    const t = audio.currentTime
    tone.frequency.value = 740
    gain.gain.setValueAtTime(0, t)
    gain.gain.linearRampToValueAtTime(0.09, t + 0.015)
    gain.gain.linearRampToValueAtTime(0, t + 0.28)
    tone.connect(gain).connect(audio.destination)
    tone.start(t)
    tone.stop(t + 0.29)
  })
}
