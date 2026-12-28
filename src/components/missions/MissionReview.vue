<script setup>
import { PRIORITIES } from '../../lib/missions'
import { formatParamValue } from '../../lib/vda5050'

defineProps({ request: Object, map: Object, destinations: Object })
</script>

<template>
  <section class="review" aria-label="Mission summary">
    <h3>{{ request.name }}</h3>
    <p v-if="request.id">{{ request.id }}</p>
    <dl>
      <dt>Map</dt><dd>{{ map?.name || request.mapId }} <span v-if="map">· {{ map.id }} · v{{ map.version }}</span></dd>
      <dt>Robot</dt><dd>{{ request.requestedRobotId || 'Automatic · FMS selects' }}</dd>
      <dt>Priority</dt><dd>{{ PRIORITIES[request.priority]?.label || request.priority }}</dd>
    </dl>
    <h4>Steps · {{ request.steps.length }}</h4>
    <ol>
      <li v-for="(step, i) in request.steps" :key="i">
        <div>{{ destinations?.nodes.get(step.nodeId)?.name || step.nodeId }}</div>
        <p v-if="step.afterDropMissionId">After drop · {{ step.afterDropMissionId }}</p>
        <p v-for="(action, j) in step.actions" :key="j">
          {{ action.actionType }} · {{ action.blockingType }}
          <span v-for="(param, k) in action.actionParameters" :key="k">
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
li::marker, summary { color: var(--ui-link); }
details { margin-top: 12px; font-size: 12px; }
summary { cursor: pointer; }
pre { margin-top: 8px; background: var(--ui-canvas); padding: 10px; overflow: auto; max-height: 28dvh; }
</style>
