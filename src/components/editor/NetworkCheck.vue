<script setup>
import { computed, ref } from 'vue'
import { reachable } from '../../lib/editor/checks'
const props = defineProps({ map: Object, issues: Array })
defineEmits(['locate','route'])
const start = ref(''), end = ref('')
const points = computed(() => [...props.map.waypoints, ...props.map.stations])
const result = computed(() => start.value && end.value ? reachable(props.map, start.value, end.value) : null)
</script>

<template>
  <div class="studio-form">
    <h3>Network check</h3>
    <div class="studio-pair">
      <label>From<select v-model="start"><option value="">Select</option><option v-for="n in points" :key="n.id">{{ n.id }}</option></select></label>
      <label>To<select v-model="end"><option value="">Select</option><option v-for="n in points" :key="n.id">{{ n.id }}</option></select></label>
    </div>
    <p v-if="result !== null">{{ result ? 'Directed path available' : 'No directed path' }} · topology only</p>
    <button v-if="result !== null" @click="$emit('route', start, end)">Show on map</button>
    <p v-if="!issues.length">No issues found.</p>
    <button v-for="(issue, i) of issues" :key="i" class="studio-issue" :disabled="!issue.id" @click="$emit('locate', issue)">
      <span :class="issue.error ? 'text-red-500' : 'text-amber-600'">{{ issue.error ? 'Error' : 'Warning' }}</span>
      {{ issue.message }}
    </button>
  </div>
</template>
