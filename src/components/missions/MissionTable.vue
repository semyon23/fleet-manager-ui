<script setup>
import { useListReturn } from '../../composables/useListReturn'
import { computed, ref } from 'vue'
import { formatEventTime } from '../../lib/journal'
import { PRIORITIES, stateOf, sortMissions, progressOf, destination, timingOf, formatDuration, waitingForTraffic } from '../../lib/missions'
import FleetStatusTag from '../FleetStatusTag.vue'

const props = defineProps({ items: Array, selected: String, history: Boolean, now: Number, busy: Boolean })
defineEmits(['select'])
const columns = props.history
  ? { id: 'Mission', state: 'Result', robot: 'Robot', mapId: 'Map', createdAt: 'Created', finishedAt: 'Finished', waited: 'Waited', ran: 'Execution' }
  : { id: 'Mission', priority: 'Priority', state: 'State', robot: 'Robot', destination: 'Destination', progress: 'Progress', total: 'Duration' }
const key = ref('createdAt')
const direction = ref(-1)
const list = useListReturn(props.history ? 'historyTable' : 'missionTable', { key, direction }, () => props.items.length)
const sorted = computed(() => sortMissions(props.items, key.value, direction.value, props.now || Date.now()))
const rows = computed(() => sorted.value.map(m => ({
  m, state: stateOf(m), progress: progressOf(m), timing: timingOf(m, props.now),
})))
function sort(field) {
  direction.value = key.value === field ? -direction.value : field === 'priority' ? -1 : 1
  key.value = field
}
</script>

<template>
  <div ref="list" class="scroll">
    <table :class="{history}" :aria-label="history ? 'Mission history' : 'Active missions'">
      <thead>
        <tr>
          <th v-for="(label, field) in columns" :key="field" :aria-sort="field !== key ? 'none' : direction > 0 ? 'ascending' : 'descending'">
            <button type="button" @click="sort(field)">{{ label }} <span v-if="key === field" aria-hidden="true">{{ direction > 0 ? '↑' : '↓' }}</span></button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr tabindex="-1" v-for="{ m, state, progress, timing } in rows" :key="m.id" :class="{selected: selected === m.id}" @click="$emit('select', m.id)">
          <td>
            <button type="button" :title="m.id" :aria-pressed="selected === m.id">{{ m.id }}</button>
            <small :title="m.name">{{ m.name }}</small>
          </td>
          <td v-if="!history">
            <i v-if="['HIGH','CRITICAL'].includes(m.priority)" :style="{background: PRIORITIES[m.priority].color}" />
            {{ PRIORITIES[m.priority].label }}
          </td>
          <td>
            <FleetStatusTag :color="state.color" size="small">{{ state.label }}</FleetStatusTag>
            <small v-if="m.error" :title="m.error.message">{{ m.error.code }}</small>
            <small v-else-if="waitingForTraffic(m)">Waiting for traffic</small>
          </td>
          <td :title="m.robotId || m.requestedRobotId">
            {{ m.robotId || m.requestedRobotId || (history ? '—' : 'Automatic') }}
            <small v-if="!m.robotId && m.requestedRobotId">Requested</small>
          </td>
          <template v-if="history">
            <td :title="m.mapId">{{ m.mapId }}</td>
            <td v-for="field in ['createdAt', 'finishedAt']" :key="field">
              <template v-if="m[field]">{{ formatEventTime(m[field]).split(', ')[0] }}<small>{{ formatEventTime(m[field]).split(', ')[1] }}</small></template>
              <template v-else>—</template>
            </td>
            <td>{{ formatDuration(timing.waited) }}</td>
            <td>{{ formatDuration(timing.ran) }}</td>
          </template>
          <template v-else>
            <td :title="destination(m)">{{ destination(m) }}</td>
            <td><div class="progress"><span><b :style="{width: (100 * progress.done / (progress.total || 1)) + '%'}" /></span>{{ progress.done }} / {{ progress.total }}</div></td>
            <td :title="'Created · ' + formatEventTime(m.createdAt)">{{ formatDuration(timing.total) }}</td>
          </template>
        </tr>
      </tbody>
    </table>
    <p v-if="!rows.length" class="empty">{{ busy ? 'Loading missions…' : 'No missions match this view' }}</p>
    <slot />
  </div>
</template>

<style scoped>
.scroll { min-width: 0; min-height: 0; flex: 1; overflow: auto; scrollbar-width: thin; background: var(--ui-surface); }
table { width: 100%; min-width: 835px; table-layout: fixed; border-spacing: 0; border-collapse: separate; font-variant-numeric: tabular-nums; }
.history { min-width: 925px; }
th, td { padding: 7px 12px; text-align: left; border-bottom: 1px solid var(--ui-border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
th { position: sticky; top: 0; background: var(--ui-raised); color: var(--ui-muted); font-weight: 400; font-size: 12px; z-index: 1; padding-block: 0; }
th:first-child { width: 21%; }
.history th:first-child { width: 18%; }
table:not(.history) th:nth-child(6) { width: 17%; }
th button { width: 100%; text-align: left; padding-block: 10px; }
button, tbody tr { cursor: pointer; }
th button:hover, th span, td button { color: var(--ui-link); }
td button, small { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
small { color: var(--ui-muted); font-size: 11px; }
tbody tr:hover, .selected { background: var(--ui-hover); }
.selected td:first-child { box-shadow: inset 3px 0 var(--ui-primary); }
i { display: inline-block; margin-right: 4px; height: 7px; width: 7px; border-radius: 50%; }
.progress { display: flex; align-items: center; gap: 10px; font-size: 12px; }
.progress span { background: var(--ui-border); height: 5px; border-radius: 2px; flex: 1; overflow: hidden; }
.progress b { display: block; background: var(--ui-primary); height: 100%; }
.empty { padding: 32px 12px; text-align: center; color: var(--ui-muted); }
</style>
