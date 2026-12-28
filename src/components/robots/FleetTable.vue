<script setup>
import { useListReturn } from '../../composables/useListReturn'
import { computed, ref } from 'vue'
import { batteryColor } from '../../lib/availability'
import { sortFleet } from '../../lib/fleet'
import FleetStatusTag from '../FleetStatusTag.vue'

const props = defineProps({ rows: Array, selected: String })
defineEmits(['select'])
const columns = { id: 'Robot', state: 'State', mode: 'Mode', battery: 'Battery', map: 'Map', node: 'Last node', mission: 'Mission', alarms: 'Alarms' }
const sortKey = ref('id')
const direction = ref(1)
const list = useListReturn('fleetTable', { sortKey, direction }, () => props.rows.length)
const sorted = computed(() => sortFleet(props.rows, sortKey.value, direction.value))
function sort(key) {
  direction.value = key === sortKey.value ? -direction.value : 1
  sortKey.value = key
}
</script>

<template>
  <div ref="list" id="fleet-table" class="scroll">
    <table aria-label="Fleet">
      <thead>
        <tr>
          <th v-for="(label, key) in columns" :key="key" :aria-sort="key !== sortKey ? 'none' : direction > 0 ? 'ascending' : 'descending'">
            <button type="button" @click="sort(key)">{{ label }} <span v-if="key === sortKey" aria-hidden="true">{{ direction > 0 ? '↑' : '↓' }}</span></button>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr tabindex="-1" v-for="r in sorted" :key="r.id" :class="{selected: selected === r.id}" @click="$emit('select', r.id)">
          <td>
            <button type="button" :aria-pressed="selected === r.id" :title="r.id">{{ r.id }}</button>
            <small v-if="r.name && r.name !== r.id" :title="r.name">{{ r.name }}</small>
          </td>
          <td :title="r.reasons"><FleetStatusTag :color="r.status.color" size="small">{{ r.status.label }}</FleetStatusTag></td>
          <td>{{ r.mode === 'AUTOMATIC' ? 'Auto' : r.mode || '—' }}</td>
          <td>
            <div v-if="r.battery != null" class="power" :title="r.charging ? 'Charging' : 'Battery'">
              <svg width="25" height="14" viewBox="0 0 25 14" aria-hidden="true">
                <rect x=".5" y=".5" width="21" height="13" rx="2" fill="none" stroke="currentColor"/>
                <rect x="2.5" y="2.5" :width="17 * r.battery / 100" height="9" :fill="batteryColor(r.battery)"/>
                <path d="M23 4h2v6h-2Z" fill="currentColor"/>
              </svg>
              {{ r.battery }}%<span v-if="r.charging" aria-label="Charging">ϟ</span>
            </div>
            <template v-else>—</template>
          </td>
          <td :title="r.mapId">{{ r.map || '—' }}
            <small v-if="r.mismatch" class="mismatch">Map mismatch</small>
          </td>
          <td :title="r.node">{{ r.node || '—' }}</td>
          <td :title="r.mission">{{ r.mission || '—' }}</td>
          <td><span v-if="r.alarms" class="alarm">{{ r.alarms }}</span><span v-else class="muted">{{ r.alarms ?? '—' }}</span></td>
        </tr>
      </tbody>
    </table>
    <div v-if="!rows.length" class="empty"><slot /></div>
  </div>
</template>

<style scoped>
.scroll { min-width: 0; flex: 1; overflow: auto; scrollbar-width: thin; background: var(--ui-surface); }
table { width: 100%; min-width: 835px; table-layout: fixed; border-collapse: separate; border-spacing: 0; font-variant-numeric: tabular-nums; }
th, td { padding: 0 12px; border-bottom: 1px solid var(--ui-border); text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
th { position: sticky; top: 0; background: var(--ui-raised); color: var(--ui-muted); font-weight: 400; font-size: 12px; z-index: 1; }
th:first-child, th:nth-child(5) { width: 17%; }
.mismatch { color: light-dark(#995405, #ffbe6a); }
th:nth-child(4) { width: 112px; }
th:last-child { width: 84px; }
th button { width: 100%; text-align: left; padding-block: 10px; }
th button:hover, th span, td button { color: var(--ui-link); }
button, tbody tr { cursor: pointer; }
td { height: 43px; padding-block: 6px; }
td button, small { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
small, .muted, .empty { color: var(--ui-muted); }
small { font-size: 11px; }
tbody tr:hover, .selected { background: var(--ui-hover); }
.selected td:first-child { box-shadow: inset 3px 0 var(--ui-primary); }
.power { display: flex; align-items: center; gap: 6px; }
.power svg { color: var(--ui-muted); }
.power span { color: #d29d1b; }
.alarm { display: inline-block; border-radius: 4px; background: color-mix(in srgb, #e45555 18%, var(--ui-surface)); padding: 1px 9px; border-left: 2px solid #db5151; }
.empty { padding: 36px 12px; text-align: center; }
</style>
