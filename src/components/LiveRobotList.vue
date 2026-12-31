<script setup>
import { computed } from 'vue'
import { availabilityOf } from '../lib/availability'
import { attentionText } from '../lib/robotAttention'
import RobotBattery from './robots/RobotBattery.vue'
import RobotAlarmSummary from './live/RobotAlarmSummary.vue'
import { hasPosition } from '../lib/fleet'

const props = defineProps({
  robots: { type: Array, required: true },
  selectedId: { type: String, default: null },
  emptyMessage: { type: String, default: 'No registered robots' },
  unknown: Array,
  staleStates: Set,
  staleIds: Set,
  alarmSummaries: Map,
  alarmsStale: Boolean,
  attention: Object,
})
const groups = computed(() => [
  { label: 'Fleet robots', robots: props.robots },
  { label: 'Robots without a map', robots: props.unknown, unmapped: true },
])
const search = computed(() => {
  if (props.attention) return { hint: 'Robot, mission, reason', by: 'ID, mission, reason or alarm' }
  if (props.alarmSummaries) return { hint: 'Robot, alarm or code', by: 'ID, alarm title or code' }
  return { hint: 'Robot, load, mission, goal', by: 'ID, name, manufacturer, serial, label, load, mission or goal' }
})
const filter = defineModel('filter')
const query = defineModel('query')
const emit = defineEmits(['select', 'close'])
</script>

<template>
  <aside id="live-map-robot-list" aria-label="Robots" @keydown.esc.stop="emit('close')">
    <div class="search">
      <input v-model="query" type="search" :aria-label="'Search robots by ' + search.by"
             :placeholder="search.hint" :title="search.by" />
      <button title="Close robot list" aria-label="Close robot list" @click="emit('close')">×</button>
    </div>
    <select v-model="filter" aria-label="Robot activity">
      <option value="all">All robots</option>
      <option value="attention">Needs attention</option>
      <option value="loaded">With load</option>
      <option value="unreported">No load reported</option>
      <option value="mission">With mission</option>
      <option value="idle">Without mission</option>
      <option value="charging">Charging now</option>
      <option value="manual">Manual</option>
    </select>
    <p v-if="attention?.unavailable" class="last-known" role="status">Robot updates unavailable</p>
    <p v-else-if="alarmSummaries && alarmsStale && robots.length" class="last-known" role="status">Last known alarms</p>
    <p v-if="!robots.length && emptyMessage" role="status">{{ emptyMessage }}</p>
    <template v-for="group in groups" :key="group.label">
      <p v-if="group.unmapped && group.robots.length">Map unknown ({{ group.robots.length }})</p>
      <ul v-if="group.robots.length" :aria-label="group.label">
        <li v-for="robot in group.robots" :key="robot.id">
          <button :aria-pressed="robot.id === selectedId" :title="robot.id" @click="emit('select', robot.id)">
            <span class="id">{{ robot.id }}</span>
            <RobotBattery :robot="robot" :stale="staleStates.has(robot.id)" />
            <span v-if="attention" class="issue" :class="attention.issues.get(robot.id).level">
              {{ attentionText(attention.issues.get(robot.id)) }}
            </span>
            <span class="state"><i :style="{background: availabilityOf(robot).color}"></i>{{ availabilityOf(robot).label }}</span>
            <span class="map-id">{{ !hasPosition(robot) ? 'No position' :
              staleIds.has(robot.id) || staleStates.has(robot.id) ? 'Last known' : robot.mapId }}</span>
            <RobotAlarmSummary v-if="alarmSummaries && !attention" :summary="alarmSummaries.get(robot.id)" />
          </button>
        </li>
      </ul>
    </template>
  </aside>
</template>

<style scoped>
aside { min-width: 0; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--ui-border); background: var(--ui-surface); }
.search { display: flex; padding: 10px 6px 10px 10px; gap: 6px; border-bottom: 1px solid var(--ui-border); }
input { flex: 1; min-width: 0; background: var(--ui-canvas); padding: 6px 9px; border: 1px solid var(--ui-border); border-radius: 4px; }
select { margin: 8px 10px; padding: 5px 7px; color: var(--ui-text); background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: 4px; }
button { cursor: pointer; }
.search button { width: 26px; font-size: 19px; }
ul { overflow-y: auto; }
li button {
  display: grid;
  width: 100%;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 4px 8px;
  align-items: center;
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid var(--ui-border);
}
button:hover, button[aria-pressed=true] { background: var(--ui-hover); }
button[aria-pressed=true] { box-shadow: inset 3px 0 var(--ui-primary); }
.id, .map-id { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.map-id, .state, p { font-size: 12px; color: var(--ui-muted); }
.battery { font-size: 12px; }
.map-id { text-align: right; max-width: 96px; }
.state { display: flex; align-items: center; gap: 6px; }
.state i { width: 7px; height: 7px; border-radius: 50%; }
.issue { grid-column: 1 / -1; padding-left: 7px; border-left: 2px solid; font-size: 12px; }
.critical { color: light-dark(#a33136, #ffa1a5); }
.high { color: light-dark(#944914, #f8b77d); }
.medium { color: light-dark(#785c0e, #dcc47f); }
p { padding: 12px; }
.last-known { padding: 3px 12px 7px; color: light-dark(#895300, #f3bf66); }
</style>
