<script setup>
import { computed, ref, watch } from 'vue'
import { formatEventTime } from '../../lib/journal'
import { formatDuration, stateOf } from '../../lib/missions'
import { severityOf } from '../../lib/alarms'
import { matchesEventRegistration } from '../../lib/fleet'
import FleetStatusTag from '../FleetStatusTag.vue'

const props = defineProps({ tab: String, rows: Array, fleet: Map, preview: Boolean })
defineEmits(['sort'])
const columns = {
  Robots: { id: 'Robot', name: 'Name', completed: 'Completed', failed: 'Failed', canceled: 'Canceled', average: 'Avg run time', alarms: 'Alarms', battery: 'Last battery' },
  Missions: { at: 'Date & time', missionId: 'Mission', robotId: 'Robot', state: 'Result', duration: 'Run time', explanation: 'Reason' },
  Alarms: { at: 'Date & time', title: 'Alarm', severity: 'Severity', robotId: 'Robot', missionId: 'Mission', code: 'Code' },
}
const limit = ref(50)
watch([() => props.tab, () => props.rows.length], () => { limit.value = 50 })
const shown = computed(() => props.rows.slice(0, props.preview ? 5 : limit.value))
</script>

<template>
  <div class="table-wrap">
    <table :aria-label="preview ? 'Failed missions' : tab + ' report'">
      <thead><tr>
        <th v-for="(label, key) in columns[tab]" :key="key">
          <button v-if="tab === 'Robots'" @click="$emit('sort', key)">{{ label }} <slot name="sort" :field="key" /></button>
          <template v-else>{{ label }}</template>
        </th>
      </tr></thead>
      <tbody>
        <tr v-for="r in shown" :key="r.id ?? 'unassigned'">
          <template v-if="tab === 'Robots'">
            <td><RouterLink v-if="r.current" :to="{ name: 'robots', query: { robotId: r.id } }">{{ r.id }}</RouterLink>
              <template v-else>{{ r.id || 'Unassigned' }}</template>
            </td>
            <td>{{ r.name || '—' }}</td>
            <td>{{ r.completed }}</td><td :class="{ fault: r.failed }">{{ r.failed }}</td><td>{{ r.canceled }}</td>
            <td :title="r.timed + ' of ' + r.completed + ' completed missions timed'">{{ formatDuration(r.average) }} <small v-if="r.timed !== r.completed">{{ r.timed }}/{{ r.completed }}</small></td>
            <td>{{ r.alarms }}</td><td>{{ r.battery == null ? '—' : r.battery + '%' }}</td>
          </template>
          <template v-else>
            <td><time :datetime="r.at">{{ formatEventTime(r.at) }}</time></td>
            <template v-if="tab === 'Missions'">
              <td><RouterLink :to="{ name: 'missions', query: { tab: 'history', missionId: r.missionId } }">{{ r.missionId }}</RouterLink></td>
              <td><RouterLink v-if="matchesEventRegistration(r, fleet.get(r.robotId))" :to="{ name: 'live', query: { robotId: r.robotId } }">{{ r.robotId }}</RouterLink><template v-else>{{ r.robotId || '—' }}</template></td>
              <td><FleetStatusTag :color="stateOf(r).color" size="small">{{ stateOf(r).label }}</FleetStatusTag></td>
              <td>{{ formatDuration(r.duration) }}</td><td>{{ r.explanation || '—' }}</td>
            </template>
            <template v-else>
              <td><RouterLink :to="{ name: 'events', query: { alarmId: r.alarmId } }">{{ r.title || r.alarmId }}</RouterLink></td>
              <td><FleetStatusTag :color="severityOf(r).color" size="small">{{ severityOf(r).label }}</FleetStatusTag></td>
              <td><RouterLink v-if="matchesEventRegistration(r, fleet.get(r.robotId))" :to="{ name: 'robots', query: { robotId: r.robotId } }">{{ r.robotId }}</RouterLink><template v-else>{{ r.robotId || '—' }}</template></td>
              <td><RouterLink v-if="r.missionId" :to="{ name: 'missions', query: { missionId: r.missionId } }">{{ r.missionId }}</RouterLink><template v-else>—</template></td>
              <td>{{ r.code || '—' }}</td>
            </template>
          </template>
        </tr>
      </tbody>
    </table>
    <p v-if="!rows.length" class="stats-empty">No matching records</p>
    <button v-if="!preview && rows.length > limit" class="more" @click="limit += 50">Load more · {{ limit }} / {{ rows.length }}</button>
  </div>
</template>

<style scoped>
.table-wrap { overflow: auto; max-height: 60vh; scrollbar-width: thin; }
table { width: 100%; min-width: 840px; text-align: left; border-collapse: separate; border-spacing: 0; }
th, td { padding: 9px 12px; border-bottom: 1px solid var(--ui-border); overflow-wrap: anywhere; max-width: 300px; }
th { position: sticky; top: 0; font-weight: 400; font-size: 12px; background: var(--ui-raised); color: var(--ui-muted); white-space: nowrap; }
time, small { color: var(--ui-muted); white-space: nowrap; font-size: 12px; }
tbody tr:hover { background: var(--ui-hover); }
a, .more, th button:hover { color: var(--ui-link); }
.fault { color: color-mix(in srgb, #eb5555 72%, var(--ui-text)); }
.more { display: block; margin: 12px auto; }
</style>
