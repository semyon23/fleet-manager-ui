<script setup>
import { ref } from 'vue'
import { NButton, NInput, useMessage } from 'naive-ui'
import { readShifts, saveShifts } from '../../lib/shifts'

const shifts = ref(readShifts())
const error = ref('')
const msg = useMessage()
function nextStart(start) {
  const times = shifts.value.map(s => s.start).filter(Boolean).sort()
  return times.find(t => t > start) || times[0]
}
function save() {
  try {
    shifts.value = saveShifts(shifts.value)
    error.value = ''
    msg.success('Work shifts saved')
  } catch (e) {
    error.value = e.message || 'Could not save work shifts.'
  }
}
</script>

<template>
  <section class="rounded border border-(--ui-border) p-4" aria-label="Work shifts">
    <h3 class="text-sm font-medium">Work shifts</h3>
    <p>Local time. Each shift ends when the next one starts. Changes apply to reports in this browser.</p>
    <div class="shift"><span>Name</span><span>Start</span><span>End</span></div>
    <div v-for="(s,i) in shifts" :key="i" class="shift">
      <NInput v-model:value="s.name" :input-props="{ 'aria-label': 'Shift name ' + (i+1) }" size="small" maxlength="40" />
      <input v-model="s.start" type="time" :aria-label="'Start time ' + (i+1)" />
      <span>{{ nextStart(s.start) || '—' }}</span>
      <NButton size="tiny" :aria-label="'Remove shift ' + (i+1)" :disabled="shifts.length === 1" @click="shifts.splice(i,1)">×</NButton>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <div class="actions">
      <NButton size="small" @click="shifts.push({ name: '', start: '' })">+ Add shift</NButton>
      <NButton size="small" type="primary" @click="save">Save shifts</NButton>
    </div>
  </section>
</template>

<style scoped>
.shift { display: grid; grid-template-columns: minmax(0,1fr) 106px 40px 24px; align-items: center; gap: 6px; margin-top: 8px; }
p, span { font-size: 12px; color: var(--ui-muted); }
input { font: inherit; border: 1px solid var(--ui-border); border-radius: 4px; padding: 3px; width: 100%; }
.actions { display: flex; justify-content: space-between; margin-top: 12px; }
[role=alert] { margin-top: 8px; color: color-mix(in srgb, #f05147 72%, var(--ui-text)); }
</style>
