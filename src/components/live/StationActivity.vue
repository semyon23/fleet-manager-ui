<script setup>
import { computed, ref } from 'vue'

const props = defineProps({ visits: { type: Object, required: true } })
const limit = ref(3)
const messages = {
  loading: 'Loading station visits…',
  unavailable: 'Station visits unavailable',
  stale: 'Station visits out of date',
  map: 'Reload the published map to see visits.',
}
const groups = computed(() => [
  { title: 'Current step', rows: props.visits.current },
  { title: 'Upcoming visits', rows: props.visits.upcoming.slice(0, limit.value), total: props.visits.upcoming.length },
].filter(group => group.rows.length))
</script>

<template>
  <section class="activity" aria-label="Station visits">
    <p v-if="visits.status" role="status">{{ messages[visits.status] }}</p>
    <template v-else>
      <p v-if="visits.incomplete" role="status">Some visits could not be verified.</p>
      <p v-else-if="!groups.length">No assigned visits reported</p>
      <div v-for="group in groups" :key="group.title" class="group">
        <h3>{{ group.title }}<template v-if="group.total"> · {{ group.total }}</template></h3>
        <p v-if="group.total > 1">Service order not reported</p>
        <article v-for="row in group.rows" :key="row.missionId + ':' + row.step">
          <div class="identity">
            <RouterLink title="Open robot" :to="{ name: 'robots', query: { robotId: row.robotId } }">{{ row.robotId }}</RouterLink>
            <RouterLink title="Open mission" :to="{ name: 'missions', query: { missionId: row.missionId } }">{{ row.missionId }}</RouterLink>
            <span>Step {{ row.step }}</span>
          </div>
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
.identity span, p, .muted, .unknown { color: var(--ui-muted); }
p { margin-top: 3px; }
a, button { color: var(--ui-link); }
a:hover, button:hover { text-decoration: underline; }
button { cursor: pointer; margin-top: 6px; }
.done { color: light-dark(#187552, #69cda6); }
.failed { color: light-dark(#b43a36, #f88d89); }
.active { background: var(--ui-primary); color: light-dark(white, #112539); border-radius: 3px; padding: 1px 5px; }
</style>
