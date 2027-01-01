<script setup>
import { formatEventTime } from '../../lib/journal'

defineProps({ status: String, incomplete: Boolean, capturedAt: String })
const messages = {
  loading: 'Loading station visits…',
  unavailable: 'Station visits unavailable',
  stale: 'Station visits out of date',
  map: 'Reload the published map to see visits.',
}
</script>

<template>
  <p v-if="messages[status] || incomplete" role="status">
    {{ messages[status] || 'Some visits could not be verified.' }}
    <template v-if="capturedAt"> · {{ formatEventTime(capturedAt) }}</template>
  </p>
</template>
