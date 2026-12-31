<script setup>
import { computed } from 'vue'
import { equipmentLabel, loadDescription, loadLabel } from '../../lib/missionLoads'
import { assignmentMessages } from '../../lib/missionDiagnostics'
import { cargoJourneys } from '../../lib/cargoTracking'
import { useLoadFilter } from '../../composables/useLoadFilter'
import { useLinkedLoads } from '../../composables/useLinkedLoads'

const props = defineProps({ mission: Object, stale: Boolean })
const { loadId } = useLoadFilter()
const equipment = computed(() => equipmentLabel(props.mission))
const journeys = computed(() => cargoJourneys(props.mission))
const onBoard = useLinkedLoads(props, journeys)
const reports = computed(() => assignmentMessages(props.mission))
</script>

<template>
  <div v-if="journeys.length || equipment || reports.length" class="cargo">
    <details v-if="journeys.length || equipment" :open="!!loadId">
      <summary>Loads and equipment</summary>
      <p v-if="equipment">Required equipment · {{ equipment }}</p>
      <div v-for="(trip, i) in journeys" :key="i" class="journey" :class="{ focused: loadId && trip.id === loadId }">
        <span>Request · {{ loadDescription(trip.pick || trip.drop) }}</span>
        <p>
          <template v-if="trip.pick">Pick · {{ trip.pick.node }} (step {{ trip.pick.step + 1 }})</template>
          <template v-if="trip.via.length"> → {{ trip.via.join(' → ') }}</template>
          <template v-if="trip.pick && trip.drop"> → </template>
          <template v-if="trip.drop">Drop · {{ trip.drop.node }} (step {{ trip.drop.step + 1 }})</template>
        </p>
        <p v-if="trip.pick && trip.drop?.action.loadRequirements">{{ loadLabel(trip.drop) }}</p>
        <p v-if="onBoard.get(trip.id) === trip">
          On board · <RouterLink :to="{ name: 'robots', query: { robotId: mission.robotId, loadId: trip.id } }">{{ mission.robotId }}</RouterLink>
          · <RouterLink :to="{ name: 'live', query: { robotId: mission.robotId, loadId: trip.id } }">Map</RouterLink>
        </p>
        <RouterLink v-else-if="trip.id" :to="{ name: 'robots', query: { loadId: trip.id } }">Find in fleet</RouterLink>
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
summary, a { color: var(--ui-link); cursor: pointer; }
.journey { padding: 5px 8px; border-left: 2px solid var(--ui-border); overflow-wrap: anywhere; }
.focused { background: var(--ui-hover); border-color: var(--ui-primary); }
p { color: var(--ui-muted); overflow-wrap: anywhere; }
</style>
