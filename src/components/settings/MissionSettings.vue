<script setup>
import { ref } from 'vue'
import { NButton, NInputNumber } from 'naive-ui'
import { defaultLimits, limitLabels } from '../../lib/missionMonitor'
import { missionLimits, saveLimits } from '../../composables/useMissionLimits'

const saved = ref(true)
function change(key, value) {
  if (value != null) saved.value = saveLimits({ ...missionLimits.value, [key]: value })
}
</script>

<template>
  <section class="setting-block">
    <h3>Duration warnings</h3>
    <p>Set each limit in minutes. Enter 0 to turn a warning off. Warnings only affect this browser.</p>
    <div v-for="(label, key) in limitLabels" :key="key" class="setting-line limit">
      <div>
        <h3 :id="'limit-' + key">{{ label }}</h3>
        <p v-if="key === 'assignment'">Since creation while unassigned, including earlier attempts.</p>
        <p v-else-if="key === 'start'">Since assignment until execution starts.</p>
        <p v-else-if="key === 'execution'">Elapsed since start, including pauses.</p>
        <p v-else>Elapsed since the current step started.</p>
      </div>
      <NInputNumber size="small" :min="0" :precision="0" :value="missionLimits[key]"
                    :input-props="{ 'aria-labelledby': 'limit-' + key }" @update:value="v => change(key, v)">
        <template #suffix>{{ missionLimits[key] ? 'min' : 'Off' }}</template>
      </NInputNumber>
    </div>
  </section>
  <div class="settings-actions">
    <p role="status">{{ saved ? 'Changes apply automatically.' : 'Browser storage unavailable. Changes apply to this tab only.' }}</p>
    <NButton size="small" @click="saved = saveLimits(defaultLimits)">Restore defaults</NButton>
  </div>
</template>

<style scoped>
.limit { padding-top: 15px; margin-top: 15px; border-top: 1px solid var(--ui-border); }
.limit .n-input-number { width: 140px; }
@media (max-width: 470px) { .limit { flex-direction: column; align-items: flex-start; } }
</style>
