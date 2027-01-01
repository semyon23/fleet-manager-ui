<script setup>
import { computed } from 'vue'
import { pixelToWorld } from '../../lib/nav2meta'
import { stationSpec } from '../../lib/stations'
import StationConditions from '../missions/StationConditions.vue'
import StationActivity from './StationActivity.vue'

const props = defineProps({
  item: Object, map: Object, index: Object, hits: Array, status: String, users: Function, visits: Object, reservations: Object,
})
defineEmits(['close', 'select', 'robot'])
const road = computed(() => props.item.road)
const raw = computed(() => props.item.raw)
const requirements = computed(() => {
  const { kind, id, raw, roads } = props.item
  if (kind !== 'station' || !Object.hasOwn(raw, 'compassRequirements')) return null
  return { id, raw, approaches: roads.length ? [id] : raw.interactionNodeIds || [] }
})
const location = computed(() => pixelToWorld(props.map.meta, props.item.x, props.item.y, props.map.height))
const heading = computed(() => {
  const theta = raw.value.theta
  return Number.isFinite(theta) ? theta * 180 / Math.PI : stationSpec(raw.value)?.angle
})
const pointUsers = computed(() => props.users('nodes', props.item.id))
const lanes = computed(() => road.value?.edges.map(edge => ({ edge, users: props.users('edges', edge.id) })))
const actions = item => item.actions?.map(a => a.actionType).join(', ')
</script>

<template>
  <aside class="inspector" aria-label="Map object" @keydown.esc.stop="$emit('close')">
    <header>
      <h2>
        {{ item.label }} · {{ road ? road.edges.map(edge => edge.id).join(' / ') : item.id }}
        <template v-if="visits && raw.name && raw.name !== item.id"> · {{ raw.name }}</template>
      </h2>
      <button aria-label="Close inspection" @click="$emit('close')">×</button>
    </header>
    <section v-if="hits.length > 1">
      <h3>Objects here</h3>
      <button v-for="(hit,i) in hits" :key="i" :aria-pressed="hit === item"
              @click="$emit('select', hit, false)">{{ hit.label }} · {{ hit.id }}</button>
    </section>
    <StationActivity v-if="visits" :key="item.id" :visits="visits" />
    <section v-if="road">
      <dl>
        <dt>Direction</dt><dd>{{ road.twoWay ? 'Two-way' : 'One-way' }}</dd>
        <dt>Length</dt><dd>{{ (road.length * map.meta.resolution).toFixed(2) }} m</dd>
      </dl>
      <p>Current step routes · all robots</p>
      <p v-if="!reservations">Reservations are not reported.</p>
    </section>
    <section v-else>
      <h3 v-if="raw.name && !visits">{{ raw.name }}</h3>
      <dl>
        <dt>{{ item.poly ? 'Centre' : 'X, Y' }}</dt><dd>{{ location.x.toFixed(2) }}, {{ location.y.toFixed(2) }} m</dd>
        <template v-if="!item.poly">
          <dt>Heading</dt><dd>{{ Number.isFinite(heading) ? heading.toFixed(1) + '°' : '—' }}</dd>
        </template>
        <template v-if="Number.isFinite(raw.maximumSpeed)"><dt>Speed limit</dt><dd>{{ raw.maximumSpeed }} m/s</dd></template>
        <template v-if="actions(raw)"><dt>Actions</dt><dd>{{ actions(raw) }}</dd></template>
      </dl>
      <p v-if="raw.description">{{ raw.description }}</p>
      <StationConditions v-if="requirements" :key="item.id" :destination="requirements" />
      <template v-if="item.roads?.length">
        <h3>Connected roads</h3>
        <button v-for="id in item.roads" :key="id" @click="$emit('select', index.roads.get(id))">{{ id }}</button>
      </template>
      <template v-if="raw.interactionNodeIds?.length || item.stations?.length">
        <h3>{{ item.stations.length ? 'Serves stations' : 'Interaction points' }}</h3>
        <button v-for="id in (item.stations.length ? item.stations : raw.interactionNodeIds)" :key="id"
                :disabled="!index.nodes.has(id)" @click="$emit('select', index.nodes.get(id))">{{ id }}</button>
      </template>
    </section>
    <section v-if="reservations" aria-label="Control reservations">
      <h3>Control reservations</h3>
      <p v-if="reservations.status === 'stale'">Last known reservations</p>
      <p v-if="reservations.status === 'ready' && !reservations.rows.length">No recorded reservations for this object</p>
      <p v-else-if="!reservations.rows.length && reservations.status !== 'ready'">Reservation data unavailable</p>
      <p v-for="row in reservations.rows" :key="row.id" class="reservation-row">
        {{ row.label }} · {{ row.resource }}
        <span v-if="row.direction"> · {{ row.direction.toLowerCase() }}</span>
        <button v-if="row.owner.robotId" type="button" @click="$emit('robot', row.owner.robotId)">{{ row.owner.text }}</button>
        <span v-else> · {{ row.owner.text }}</span>
      </p>
    </section>
    <p v-if="!item.poly && status !== 'ready'" role="status" class="notice">
      {{ status === 'stale' ? 'Last known routes' : status === 'loading' ? 'Loading routes…' : 'Routes unavailable' }}
    </p>
    <template v-if="!item.poly">
      <section v-for="{edge, users: rows} in lanes || [{users:pointUsers}]" :key="edge?.id || item.id">
        <template v-if="edge">
          <h3>{{ edge.id }} · {{ edge.from }} → {{ edge.to }}</h3>
          <dl>
            <dt title="Maps without a speed limit use the default of 1 m/s">Map speed limit</dt>
            <dd>{{ edge.maxSpeed != null ? edge.maxSpeed + ' m/s' : '—' }}</dd>
            <template v-if="actions(edge)"><dt>Actions</dt><dd>{{ actions(edge) }}</dd></template>
          </dl>
        </template>
        <h3 v-else>Route references · all robots</h3>
        <p v-if="status === 'ready' && !rows.length">No reported routes</p>
        <button v-for="row in rows" :key="row.id" class="robot" @click="$emit('robot', row.id)">
          <span>{{ row.id }}</span><span>{{ row.stale ? 'Last known · ' : '' }}{{ row.roles }}</span>
          <small v-if="row.name && row.name !== row.id">{{ row.name }}</small>
          <small v-if="row.missionId">Mission · {{ row.missionId }}</small>
        </button>
      </section>
    </template>
  </aside>
</template>

<style scoped>
.inspector { overflow: auto; overflow-wrap: anywhere; background: var(--ui-surface); border-left: 1px solid var(--ui-border); }
header {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  position: sticky; top: 0; background: var(--ui-surface); padding: 6px 9px 6px 14px; border-bottom: 1px solid var(--ui-border);
}
h2 { font-size: 15px; font-weight: 500; }
h3 { margin: 6px 0; font-weight: 500; }
header button { font-size: 19px; line-height: 1; }
section, .notice { padding: 9px 14px; border-bottom: 1px solid var(--ui-border); }
dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px; margin-bottom: 6px; }
dd, .robot span + span { text-align: right; font-variant-numeric: tabular-nums; }
dt, p, .robot span + span { color: var(--ui-muted); font-size: 12px; }
button { padding: 5px 7px; color: var(--ui-link); border-radius: 3px; cursor: pointer; }
button:hover, button[aria-pressed=true] { background: var(--ui-hover); }
button:disabled { color: var(--ui-muted); cursor: default; }
.robot {
  display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 6px;
  width: 100%; text-align: left; border-top: 1px solid var(--ui-border); padding: 8px 0;
}
.robot small { grid-column: 1 / -1; color: var(--ui-muted); font-size: 12px; }
.reservation-row { margin-top: 5px; }
</style>
