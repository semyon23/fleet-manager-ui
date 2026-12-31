<script setup>
import { computed } from 'vue'
import { PRIORITIES } from '../../lib/missions'
import { formatParamValue } from '../../lib/vda5050'
import { equipmentLabel, loadFlow, loadLabel } from '../../lib/missionLoads'
import StationConditions from './StationConditions.vue'

const props = defineProps({ request: Object, map: Object, destinations: Object })
const loads = computed(() => loadFlow(props.request.steps))
function extraParams(action, row) {
  return action.actionParameters?.filter(p => !row.kind || !['loadId', 'loadType'].includes(p.key))
}
</script>

<template>
  <section class="review" aria-label="Mission summary">
    <h3>{{ request.name }}</h3>
    <p v-if="request.id">{{ request.id }}</p>
    <dl>
      <dt>Map</dt><dd>{{ map?.name || request.mapId }} <span v-if="map">· {{ map.id }} · v{{ map.version }}</span></dd>
      <dt>Robot</dt><dd>{{ request.requestedRobotId || 'Automatic · FMS selects' }}</dd>
      <dt>Priority</dt><dd>{{ PRIORITIES[request.priority]?.label || request.priority }}</dd>
      <template v-if="equipmentLabel(request)">
        <dt>Equipment</dt><dd>{{ equipmentLabel(request) }}</dd>
      </template>
    </dl>
    <h4>Steps · {{ request.steps.length }}</h4>
    <ol>
      <li v-for="(step, i) in request.steps" :key="i">
        <div>{{ destinations?.nodes.get(step.nodeId)?.name || step.nodeId }}</div>
        <StationConditions :destination="destinations?.nodes.get(step.nodeId)" />
        <p v-if="loads[i].some(row => row.exchange)" class="exchange">One visit · Drop → Pick</p>
        <p v-if="step.afterDropMissionId">After drop · {{ step.afterDropMissionId }}</p>
        <p v-for="(action, j) in step.actions" :key="j">
          {{ j + 1 }}. {{ loadLabel(loads[i][j]) || action.actionType }} · {{ action.blockingType }}
          <span v-for="(param, k) in extraParams(action, loads[i][j])" :key="k">
            · {{ param.key }} = {{ formatParamValue(param.value) }}
          </span>
        </p>
      </li>
    </ol>
    <details>
      <summary>Advanced · Request JSON</summary>
      <pre>{{ JSON.stringify(request, null, 2) }}</pre>
    </details>
  </section>
</template>

<style scoped>
h3 { font-size: 15px; }
dl { display: grid; grid-template-columns: 90px 1fr; gap: 5px; margin: 12px 0; }
dt, span, p { color: var(--ui-muted); }
h4 { background: var(--ui-raised); padding: 6px 10px; }
ol { list-style: decimal; padding-left: 28px; }
li { padding: 9px 5px; border-bottom: 1px solid var(--ui-border); }
li::marker, summary, .exchange { color: var(--ui-link); }
details { margin-top: 12px; font-size: 12px; }
summary { cursor: pointer; }
pre { margin-top: 8px; background: var(--ui-canvas); padding: 10px; overflow: auto; max-height: 28dvh; }
</style>
