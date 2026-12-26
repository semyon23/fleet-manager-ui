<script setup>
import { nextTick, ref, watch } from 'vue'

// Keep the in-progress text independent of cursor, scale and selection redraws.
const props = defineProps({ value: [String, Number] })
const emit = defineEmits(['commit'])
const draft = ref(props.value)
watch(() => props.value, value => { draft.value = value })
function commit() {
  emit('commit', draft.value)
  nextTick(() => { draft.value = props.value })
}
</script>

<template>
  <input v-model="draft" @change="commit" @keydown.enter="$event.target.blur()"
    @keydown.esc="draft=value; $event.target.blur()">
</template>
