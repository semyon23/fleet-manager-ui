<script setup>
defineProps({ entry: { type: Object, required: true }, dismissible: Boolean })
defineEmits(['dismiss'])
</script>

<template>
  <div class="command-status" :class="entry.phase" role="status" aria-atomic="true">
    <span>{{ entry.message }}</span>
    <button v-if="dismissible && entry.phase === 'unknown' && !entry.inFlight" type="button" @click="$emit('dismiss')">Dismiss</button>
  </div>
</template>

<style scoped>
.command-status { color: var(--ui-link); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.command-status::before { content: ''; display: inline-block; margin-right: 6px; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.waiting, .unknown { color: light-dark(#895300, #f3bf66); }
.observed { color: light-dark(#137458, #70d7b1); }
.rejected { color: light-dark(#ae363f, #ff9898); }
button { color: var(--ui-link); margin-left: 6px; padding: 2px 0; cursor: pointer; }
button:hover { text-decoration: underline; }
</style>
