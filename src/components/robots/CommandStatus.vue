<script setup>
import { computed } from 'vue'

const props = defineProps({ entry: { type: Object, required: true }, dismissible: Boolean })
defineEmits(['dismiss', 'recheck'])

const labels = {
  ACCEPTED: 'Accepted by FMS', SENT: 'Sent to Dispatch', ACKNOWLEDGED: 'Acknowledged by robot',
  SUCCEEDED: 'Succeeded', FAILED: 'Failed', REJECTED: 'Rejected', UNKNOWN: 'Result unknown',
}
const status = computed(() => {
  const { phase, receipt } = props.entry
  if (phase === 'checking') return 'Checking recovery assessment…'
  if (phase === 'sending') return 'Sending request…'
  if (phase === 'unknown') return labels.UNKNOWN
  return labels[receipt?.commandStatus] || labels.REJECTED
})
</script>

<template>
  <div class="command-status" :class="entry.phase" role="status" aria-atomic="true">
    <span>{{ entry.label }} · {{ status }}</span>
    <p v-if="entry.message">{{ entry.message }}</p>
    <p v-if="entry.observation" class="observation">Observed State · {{ entry.observation }}</p>
    <details v-if="entry.requestId">
      <summary>Command identifiers</summary>
      <p>Request · {{ entry.requestId }}</p>
      <p v-if="entry.commandId">Command · {{ entry.commandId }}</p>
      <p>Registration · {{ entry.registrationId }}</p>
      <p v-if="entry.receipt?.actionId">Action · {{ entry.receipt.actionId }}</p>
    </details>
    <button v-if="entry.phase === 'unknown' && entry.requestId && entry.nextRead == null && !entry.reading"
            type="button" @click="$emit('recheck')">Check command</button>
    <button v-if="dismissible && ['succeeded', 'failed', 'rejected'].includes(entry.phase)"
            type="button" @click="$emit('dismiss')">Dismiss</button>
  </div>
</template>

<style scoped>
.command-status { color: var(--ui-link); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.command-status::before { content: ''; display: inline-block; margin-right: 6px; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.waiting, .unknown { color: light-dark(#895300, #f3bf66); }
.succeeded { color: light-dark(#137458, #70d7b1); }
.failed, .rejected { color: light-dark(#ae363f, #ff9898); }
.observation, details { color: var(--ui-muted); }
button { color: var(--ui-link); margin-left: 6px; padding: 2px 0; cursor: pointer; }
button:hover { text-decoration: underline; }
</style>
