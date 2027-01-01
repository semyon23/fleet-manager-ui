<script setup>
import { computed, ref } from 'vue'
import StationVisitNotice from './StationVisitNotice.vue'
import { statusLabel } from '../../lib/trafficLabels'

const props = defineProps({ visits: { type: Object, required: true } })
const limit = ref(3)
const groups = computed(() => {
  const { current = [], upcoming = [], stale } = props.visits
  return [
    { title: stale ? 'Last known current steps' : 'Current step', rows: current },
    { title: 'Upcoming visits', rows: upcoming.slice(0, limit.value), total: upcoming.length },
  ].filter(group => group.rows.length)
})
const queueLabels = { EMPTY: 'Empty', UNDETERMINED: 'Order not reported', UNKNOWN: 'Unknown' }
</script>

<template>
  <section class="activity" aria-label="Station visits">
    <StationVisitNotice :status="visits.stale ? 'stale' : visits.status" :incomplete="visits.incomplete" :captured-at="visits.capturedAt" />
    <dl v-if="visits.source === 'control'" class="station-state">
      <dt>Queue</dt><dd>{{ queueLabels[visits.queue] }}</dd>
      <dt>Occupancy</dt><dd>{{ statusLabel(visits.occupancy) }}</dd>
      <dt>Station reservation</dt><dd>{{ statusLabel(visits.reservation) }}</dd>
      <dt>Equipment</dt><dd>{{ statusLabel(visits.equipment) }}</dd>
    </dl>
    <template v-if="!visits.status">
      <p v-if="!visits.incomplete && !groups.length">No assigned visits reported</p>
      <div v-for="group in groups" :key="group.title" class="group">
        <h3>{{ group.title }}<template v-if="group.total"> · {{ group.total }}</template></h3>
        <p v-if="group.total > 1">Service order not reported</p>
        <article v-for="row in group.rows" :key="row.visitId || row.missionId + ':' + row.step">
          <div class="identity">
            <RouterLink title="Open robot" :to="{ name: 'robots', query: { robotId: row.robotId } }">{{ row.robotId }}</RouterLink>
            <RouterLink title="Open mission" :to="{ name: 'missions', query: { missionId: row.missionId } }">{{ row.missionId }}</RouterLink>
            <span>Step {{ row.step }}</span>
          </div>
          <p v-if="row.arrivalNodeId">Approach · {{ row.arrivalNodeId }}</p>
          <p v-if="row.failureNote" class="failed">Step or action failed</p>
          <p v-if="row.paused">Mission paused</p>
          <p v-else-if="row.waiting">Waiting for traffic clearance</p>
          <p v-if="row.exchange">Exchange · Drop → Pick</p>
          <div v-for="(action, i) in row.actions" :key="i" class="operation">
            <span>{{ action.label }}</span>
            <span>
              <RouterLink v-if="action.loadId" title="Show load in mission"
                          :to="{ name: 'missions', query: { missionId: row.missionId, loadId: action.loadId } }">
                {{ action.loadId }}
              </RouterLink>
              <span v-else class="unknown">ID not reported</span>
              <span v-if="action.loadType" class="muted"> · {{ action.loadType }}</span>
            </span>
            <span :class="action.state.tone">{{ action.state.label }}</span>
          </div>
        </article>
        <button v-if="group.total > limit" @click="limit += 5">Show more visits</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.activity { padding: 10px 14px; border-bottom: 1px solid var(--ui-border); font-size: 12px; }
.group + .group { margin-top: 12px; }
h3 { font-weight: 500; font-size: 13px; }
article { margin-top: 6px; padding: 6px 8px; background: var(--ui-canvas); border-radius: 4px; }
.identity, .operation { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; gap: 7px; align-items: baseline; }
.operation { grid-template-columns: 2.5em minmax(0, 1fr) minmax(0, auto); margin-top: 4px; }
.operation > :last-child { text-align: right; }
.station-state { display: grid; grid-template-columns: auto 1fr; gap: 3px 8px; margin-block: 6px; }
.station-state dt { color: var(--ui-muted); }
.station-state dd { text-align: right; }
.identity span, p, .muted, .unknown { color: var(--ui-muted); }
p { margin-top: 3px; }
a, button { color: var(--ui-link); }
a:hover, button:hover { text-decoration: underline; }
button { cursor: pointer; margin-top: 6px; }
.done { color: light-dark(#187552, #69cda6); }
.failed { color: light-dark(#b43a36, #f88d89); }
.active { background: var(--ui-primary); color: light-dark(white, #112539); border-radius: 3px; padding: 1px 5px; }
</style>
