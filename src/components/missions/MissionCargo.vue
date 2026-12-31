<script setup>
import { computed } from 'vue'
import { equipmentLabel, loadFlow, loadLabel } from '../../lib/missionLoads'
import { assignmentMessages } from '../../lib/missionDiagnostics'

const props = defineProps({ mission: Object })
const equipment = computed(() => equipmentLabel(props.mission))
const visits = computed(() => loadFlow(props.mission.steps).flatMap((rows, i) => {
  const labels = rows.map(loadLabel).filter(Boolean)
  return labels.length ? [{ step: i + 1, node: props.mission.steps[i].nodeId, labels }] : []
}))
const reports = computed(() => assignmentMessages(props.mission))
</script>

<template>
  <div v-if="visits.length || equipment || reports.length" class="cargo">
    <details v-if="visits.length || equipment">
      <summary>Loads and equipment</summary>
      <p v-if="equipment">Required equipment · {{ equipment }}</p>
      <div v-for="visit in visits" :key="visit.step">
        Step {{ visit.step }} · {{ visit.node }}
        <p v-for="(label, j) in visit.labels" :key="j">{{ j + 1 }}. {{ label }}</p>
      </div>
    </details>
    <details v-if="reports.length">
      <summary>FMS assignment report · {{ reports.length }}</summary>
      <p v-for="(line, i) in reports" :key="i">{{ line }}</p>
    </details>
  </div>
</template>

<style scoped>
.cargo { font-size: 12px; }
details, details div, p { margin-top: 6px; }
summary { color: var(--ui-link); cursor: pointer; }
p { color: var(--ui-muted); overflow-wrap: anywhere; }
</style>
