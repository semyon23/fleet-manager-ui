<script setup>
import { profileNames } from '../lib/mapProfiles'

const profile = defineModel({ type: String, required: true })
</script>

<template>
  <label class="profile">Display profile
    <select v-model="profile" aria-label="Display profile">
      <option v-for="name in profileNames" :key="name">{{ name }}</option>
    </select>
  </label>
</template>

<style scoped>
.profile { display: flex; align-items: center; gap: 12px; justify-content: space-between; }
select { padding: 5px 8px; border: 1px solid var(--ui-border); border-radius: 4px; background: var(--ui-surface); color: var(--ui-text); }
</style>
