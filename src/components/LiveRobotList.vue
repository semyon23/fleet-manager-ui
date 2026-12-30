<script setup>
import { availabilityOf } from '../lib/availability'
import RobotBattery from './robots/RobotBattery.vue'
import RobotAlarmSummary from './live/RobotAlarmSummary.vue'
import { hasPosition } from '../lib/fleet'

defineProps({
  robots: { type: Array, required: true },
  selectedId: { type: String, default: null },
  emptyMessage: { type: String, default: 'No registered robots' },
  unknown: Array,
  staleStates: Set,
  staleIds: Set,
  alarmSummaries: Map,
  alarmsStale: Boolean,
})
const filter = defineModel('filter')
const query = defineModel('query')
const emit = defineEmits(['select', 'close'])
</script>

<template>
  <aside id="live-map-robot-list" aria-label="Robots" @keydown.esc.stop="emit('close')">
    <div class="search">
      <input v-model="query" type="search"
             :aria-label="alarmSummaries ? 'Search robots by ID, alarm title or code' : 'Search robots by ID, name, manufacturer, serial, label, load, mission or goal'"
             :placeholder="alarmSummaries ? 'Robot, alarm or code' : 'Robot, load, mission, goal'"
             :title="alarmSummaries ? 'Robot, alarm title or code' : 'ID, name, manufacturer, serial number, label, load ID, mission ID or goal'" />
      <button title="Close robot list" aria-label="Close robot list" @click="emit('close')">×</button>
    </div>
    <select v-model="filter" aria-label="Robot activity">
      <option value="all">All robots</option>
      <option value="loaded">With load</option>
      <option value="unreported">No load reported</option>
      <option value="mission">With mission</option>
      <option value="idle">Without mission</option>
      <option value="charging">Charging now</option>
      <option value="manual">Manual</option>
    </select>
    <p v-if="alarmSummaries && alarmsStale && robots.length" class="last-known" role="status">Last known alarms</p>
    <ul v-if="robots.length" aria-label="Fleet robots">
      <li v-for="robot in robots" :key="robot.id">
        <button :aria-pressed="robot.id === selectedId" :title="robot.id" @click="emit('select', robot.id)">
          <span class="id">{{ robot.id }}</span>
          <RobotBattery :robot="robot" :stale="staleStates.has(robot.id)" />
          <span class="state"><i :style="{background: availabilityOf(robot).color}"></i>{{ availabilityOf(robot).label }}</span>
          <span class="map-id">{{ !hasPosition(robot) ? 'No position' :
            staleIds.has(robot.id) || staleStates.has(robot.id) ? 'Last known' : robot.mapId }}</span>
          <RobotAlarmSummary v-if="alarmSummaries" :summary="alarmSummaries.get(robot.id)" />
        </button>
      </li>
    </ul>
    <p v-else role="status">{{ emptyMessage }}</p>
    <template v-if="unknown.length">
      <p>Map unknown ({{ unknown.length }})</p>
      <ul aria-label="Robots without a map">
        <li v-for="robot in unknown" :key="robot.id">
          <button :aria-pressed="robot.id === selectedId" @click="emit('select', robot.id)">
            <span class="id">{{ robot.id }}</span>
            <RobotBattery :robot="robot" :stale="staleStates.has(robot.id)" />
            <span class="state">{{ availabilityOf(robot).label }}</span><span class="map-id">No position</span>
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
p { padding: 12px; }
.last-known { padding: 3px 12px 7px; color: light-dark(#895300, #f3bf66); }
</style>
