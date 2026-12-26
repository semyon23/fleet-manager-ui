<script setup>
import { useListReturn } from '../../composables/useListReturn'
import { computed, ref, shallowRef, watch } from 'vue'
import { NButton, NInput, NSelect, NModal, useMessage } from 'naive-ui'
import { useAlarmsStore } from '../../stores/alarms'
import { useRobotsStore } from '../../stores/robots'
import { listAlarms, getAlarm } from '../../api/alarms'
import { SEVERITY, severityOf, mergeById } from '../../lib/alarms'
import { formatEventTime } from '../../lib/journal'
import FleetStatusTag from '../FleetStatusTag.vue'
import AlarmDetails from './AlarmDetails.vue'

const props = defineProps({ robotId: String, missionId: String, alarmId: String })
const emit = defineEmits(['select'])
const store = useAlarmsStore()
const robots = useRobotsStore()
const msg = useMessage()
const mode = ref('Open')
const closed = computed(() => mode.value === 'Closed')
const search = ref('')
const robot = ref(null)
const severity = ref(null)
const source = ref(null)
useListReturn('alarmFilters', { mode, search, robot, severity, source })
const selected = ref([])
const confirmation = shallowRef(null)
const archive = shallowRef([])
const next = ref(null)
const loading = ref(false)
const archiveError = ref('')
const severities = Object.entries(SEVERITY).map(([value, s]) => ({ value, label: s.label }))
const options = values => [...new Set(values.filter(Boolean))].sort().map(value => ({ value, label: value }))
const sources = computed(() => options(['ROBOT', 'SYSTEM', 'TRAFFIC', ...store.open.map(a => a.source), ...archive.value.map(a => a.source)]))
const robotOptions = computed(() => options([...robots.robots.map(r => r.id), ...store.open.map(a => a.robotId), ...archive.value.map(a => a.robotId)]))
const robotId = computed(() => props.robotId || robot.value)

let request = 0
async function loadClosed(more = false) {
  const id = ++request
  archiveError.value = ''
  loading.value = true
  try {
    const page = await listAlarms({ active: 'false', acknowledged: 'true', robotId: robotId.value,
      severity: severity.value, limit: 50, before: more ? next.value : null })
    if (request !== id) return
    if (more && page.nextCursor === next.value) throw new Error('Repeated archive cursor')
    const records = page.items.filter(a => !a.active && a.acknowledgedAt)
    archive.value = more ? mergeById(archive.value, records) : records
    next.value = page.nextCursor
  } catch (e) {
    if (request === id) archiveError.value = e.message || 'Archive unavailable'
  } finally {
    if (request === id) loading.value = false
  }
}
watch([closed, robotId, severity], () => {
  request++
  next.value = null
  archive.value = []
  if (closed.value) loadClosed()
}, { immediate: true })

const scoped = computed(() => store.sorted.filter(a =>
  (!props.robotId || a.robotId === props.robotId) && (!props.missionId || a.missionId === props.missionId)))
const counters = computed(() => ({
  Open: scoped.value.length,
  Active: scoped.value.filter(a => a.active).length,
  'Not acknowledged': scoped.value.filter(a => !a.acknowledgedAt).length,
  Closed: null,
}))
const rows = computed(() => {
  const q = search.value.trim().toLowerCase()
  return (closed.value ? archive.value : scoped.value).filter(a =>
    (mode.value !== 'Active' || a.active) && (mode.value !== 'Not acknowledged' || !a.acknowledgedAt) &&
    (!props.missionId || a.missionId === props.missionId) && (!robotId.value || a.robotId === robotId.value) &&
    (!severity.value || a.severity === severity.value) && (!source.value || a.source === source.value) &&
    (!q || [a.id, a.title, a.code, a.detail, a.robotId, a.missionId].join(' ').toLowerCase().includes(q)))
})
const list = useListReturn('alarmTable', {}, () => rows.value.length)
const eligible = computed(() => rows.value.filter(a => !a.acknowledgedAt).map(a => a.id))
watch(eligible, ids => {
  const visible = new Set(ids)
  selected.value = selected.value.filter(id => visible.has(id))
})
function changeMode(value) {
  if (value === mode.value) return
  mode.value = value
  selected.value = []
  emit('select', null)
}
function reset() {
  search.value = ''
  robot.value = severity.value = source.value = null
  selected.value = []
}

// A link from Journal can point to an alarm outside the current page or already closed.
const known = computed(() => props.alarmId && (store.open.find(a => a.id === props.alarmId)
  || archive.value.find(a => a.id === props.alarmId)))
const detail = shallowRef(null)
const detailError = ref('')
const retry = ref(0)
watch([() => props.alarmId, known, retry], async ([id, current], _, cleanup) => {
  let stopped = false
  cleanup(() => { stopped = true })
  detailError.value = ''
  detail.value = current || null
  if (!id || current) return
  try {
    const result = await getAlarm(id)
    if (result.id !== id) throw new Error('Alarm ID mismatch')
    if (!stopped) detail.value = result
  } catch (e) {
    if (!stopped) detailError.value = e.message || 'Alarm unavailable'
  }
}, { immediate: true })

async function acknowledge(ids) {
  if (store.acknowledging || store.error || !ids?.length) return
  confirmation.value = null
  try {
    const { updated, failed } = await store.ackMany(ids)
    if (failed.length) {
      msg.warning(updated.size + ' acknowledged, ' + failed.length + ' failed · ' + failed[0].error.message)
      store.refresh()
    } else msg.success(updated.size + ' acknowledged')
    if (updated.has(props.alarmId) && !updated.get(props.alarmId).active) emit('select', null)
  } catch (e) {
    msg.error(e.message)
  }
}
</script>

<template>
  <Teleport defer to="#event-tools">
    <template v-if="!closed && eligible.length">
      <NButton size="small" :loading="store.acknowledging" :disabled="!!store.error"
               @click="confirmation = [...(selected.length ? selected : eligible)]">
        {{ selected.length ? 'Acknowledge selected' : 'Acknowledge all' }} ({{ selected.length || eligible.length }})
      </NButton>
    </template>
    <NButton v-if="closed" size="small" :loading="loading" @click="loadClosed()">Refresh</NButton>
  </Teleport>
  <div class="event-bar">
    <div class="event-tabs">
      <button v-for="(count, label) in counters" :key="label" :aria-pressed="mode === label" @click="changeMode(label)">
        {{ label }} <span v-if="count !== null">{{ store.hasLoaded ? count : '—' }}</span>
      </button>
    </div>
    <NInput v-model:value="search" size="small" clearable :placeholder="closed ? 'Search loaded alarms' : 'Find alarm or code'" />
    <NSelect v-if="!props.robotId" v-model:value="robot" :options="robotOptions" placeholder="All robots" size="small" clearable filterable tag />
    <NSelect v-model:value="severity" :options="severities" placeholder="All severities" size="small" clearable />
    <NSelect v-model:value="source" :options="sources" placeholder="All sources" size="small" clearable />
    <button class="event-link" @click="reset">Reset</button>
  </div>
  <p v-if="store.error" role="alert" class="event-warning">Alarm updates unavailable. {{ store.hasLoaded ? 'Showing last known alarms.' : '' }}
    <button class="event-link" @click="store.refresh()">Retry</button>
  </p>
  <p v-if="closed && archiveError" role="alert" class="event-warning">{{ archiveError }}</p>
  <div class="event-workspace">
    <div ref="list" class="event-scroll" @keydown.esc="alarmId && emit('select', null)">
      <table class="event-table" aria-label="Alarms">
        <thead><tr>
          <th class="stamp">Date &amp; time</th><th>Event</th><th>Robot</th><th>Severity</th><th>Status</th><th class="ack">Ack</th>
          <th v-if="!closed" class="check">
            <input type="checkbox" aria-label="Select all unacknowledged alarms shown" :disabled="!eligible.length || store.acknowledging"
                   :checked="!!eligible.length && selected.length === eligible.length"
                   :indeterminate="!!selected.length && selected.length < eligible.length"
                   @change="selected = $event.target.checked ? [...eligible] : []" />
          </th>
        </tr></thead>
        <tbody>
          <tr tabindex="-1" v-for="a in rows" :key="a.id" :class="{ chosen: alarmId === a.id }" @click="emit('select', a.id)">
            <td><time :datetime="a.createdAt">{{ formatEventTime(a.createdAt) }}</time></td>
            <td><button class="event-title" :title="a.title">{{ a.title }}</button><small>{{ a.code }}</small></td>
            <td :title="a.robotId">{{ a.robotId || '—' }}</td>
            <td><FleetStatusTag size="small" :color="severityOf(a).color">{{ severityOf(a).label }}</FleetStatusTag></td>
            <td>{{ a.active ? 'Active' : 'Cleared' }}</td>
            <td>{{ a.acknowledgedAt ? 'Yes' : 'No' }}</td>
            <td v-if="!closed" @click.stop>
              <input v-if="!a.acknowledgedAt" v-model="selected" type="checkbox" :value="a.id" :aria-label="'Select ' + a.id" :disabled="store.acknowledging" />
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!rows.length && !(closed ? archiveError : store.error)" class="event-empty">
        {{ (closed ? loading : !store.hasLoaded) ? 'Loading alarms…' : 'No alarms match this view' }}
      </p>
      <div v-if="closed && archive.length" class="event-more">
        {{ rows.length }} / {{ archive.length }} loaded
        <NButton v-if="next" size="small" :loading="loading" @click="loadClosed(true)">Load more</NButton>
      </div>
    </div>
    <AlarmDetails v-if="alarmId" :key="alarmId" :alarm="detail" :error="detailError"
                  @close="emit('select', null)" @ack="acknowledge([alarmId])" @retry="retry++" />
  </div>
  <NModal :show="!!confirmation" preset="dialog" title="Confirm acknowledgement" positive-text="Acknowledge" negative-text="Cancel"
          :positive-button-props="{ disabled: !!store.error || store.acknowledging }"
          @positive-click="acknowledge(confirmation)" @update:show="v => !v && (confirmation = null)">
    Acknowledge {{ confirmation?.length }} alarms? Active alarms stay active until the cause clears.
    <p v-if="store.error" role="alert">Alarm updates unavailable.</p>
  </NModal>
</template>

<style scoped>
.event-table { min-width: 800px; }
.event-table th:nth-child(2) { width: 28%; }
.ack { width: 58px; }
.check { width: 40px; }
input { accent-color: var(--ui-primary); vertical-align: middle; cursor: pointer; }
</style>
