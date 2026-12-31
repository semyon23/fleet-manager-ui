<script setup>
import { computed } from 'vue'
import { effectiveRequirements, requirementErrors, requirementFields } from '../../lib/stationRequirements'

const props = defineProps({ destination: Object })
const station = computed(() => props.destination?.raw)
const issues = computed(() => requirementErrors(station.value))
function describe(rules) {
  return Object.entries(requirementFields).filter(([key]) => Object.hasOwn(rules, key)).map(([key, field]) => {
    const value = rules[key]
    return field.label + ' · ' + (Array.isArray(value) ? value.join(', ') || 'No access' : value)
  })
}
const groups = computed(() => {
  const { id, approaches } = props.destination
  const direct = approaches.includes(id)
  const base = effectiveRequirements(station.value)
  const rows = [{ label: direct ? 'Direct access' : 'Station', lines: describe(base) }]
  if (!direct) {
    for (const node of approaches) {
      const local = describe(effectiveRequirements(station.value, node)).filter(line => !rows[0].lines.includes(line))
      if (local.length) rows.push({ label: 'Approach ' + node, lines: local })
    }
  }
  return rows.filter(row => row.lines.length)
})
</script>

<template>
  <details v-if="destination?.approaches" class="conditions">
    <summary>Station requirements</summary>
    <template v-if="issues.length">
      <p v-for="issue in issues" :key="issue" role="alert">{{ issue }}</p>
    </template>
    <template v-else>
      <div v-for="group in groups" :key="group.label">
        {{ group.label }}
        <p v-for="line in group.lines" :key="line">{{ line }}</p>
      </div>
      <p>Published map · FMS selects the approach. Enforcement is not confirmed.</p>
    </template>
  </details>
</template>

<style scoped>
.conditions { margin: 4px 0 8px; font-size: 12px; }
summary { color: var(--ui-link); cursor: pointer; }
div { margin: 5px 0; }
p { color: var(--ui-muted); }
</style>
