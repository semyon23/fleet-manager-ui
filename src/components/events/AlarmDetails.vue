<script setup>
import { computed } from 'vue'
import { NButton } from 'naive-ui'
import { useAlarmsStore } from '../../stores/alarms'
import { statusOf, severityOf } from '../../lib/alarms'
import { formatEventTime } from '../../lib/journal'
import { formatDuration } from '../../lib/missions'
import FleetStatusTag from '../FleetStatusTag.vue'
import JournalList from '../JournalList.vue'

const props = defineProps({ alarm: Object, error: String })
defineEmits(['ack', 'close', 'retry'])
const store = useAlarmsStore()
const duration = computed(() => {
  const a = props.alarm
  const end = a.active ? store.checkedAt : Date.parse(a.clearedAt)
  return end ? formatDuration(end - Date.parse(a.createdAt)) : '—'
})
</script>

<template>
  <aside class="event-panel" role="dialog" aria-label="Alarm details" @keydown.esc="$emit('close')">
    <header>Alarm details <button aria-label="Close alarm details" @click="$emit('close')">×</button></header>
    <section v-if="error" role="alert">{{ error }} <button class="event-link" @click="$emit('retry')">Retry</button></section>
    <section v-else-if="!alarm">Loading alarm…</section>
    <template v-else>
      <section>
        <h2>{{ alarm.title }}</h2>
        <div class="state">
          <FleetStatusTag :color="severityOf(alarm).color" size="small">{{ severityOf(alarm).label }}</FleetStatusTag>
          <span>{{ statusOf(alarm) }}</span>
        </div>
        <p>{{ alarm.detail }}</p>
        <dl>
          <dt>Code</dt><dd>{{ alarm.code }}</dd>
          <dt>Source</dt><dd>{{ alarm.source }}</dd>
          <dt v-if="alarm.robotId">Robot</dt><dd v-if="alarm.robotId">{{ alarm.robotId }}</dd>
          <dt v-if="alarm.missionId">Mission</dt><dd v-if="alarm.missionId">{{ alarm.missionId }}</dd>
          <dt>Raised</dt><dd>{{ formatEventTime(alarm.createdAt) }}</dd>
          <dt>Duration</dt><dd>{{ duration }}</dd>
          <dt>Acknowledged</dt><dd>{{ alarm.acknowledgedAt ? formatEventTime(alarm.acknowledgedAt) : '—' }}</dd>
          <dt v-if="alarm.acknowledgedBy">By</dt><dd v-if="alarm.acknowledgedBy">{{ alarm.acknowledgedBy }}</dd>
          <dt>Cleared</dt><dd>{{ alarm.clearedAt ? formatEventTime(alarm.clearedAt) : '—' }}</dd>
        </dl>
      </section>
      <section class="event-links">
        <NButton v-if="!alarm.acknowledgedAt" size="small" :disabled="!!store.error" :loading="store.acknowledging" @click="$emit('ack')">Acknowledge</NButton>
        <template v-if="alarm.robotId && store.hasCurrentRobot(alarm)">
          <RouterLink :to="{ name: 'live', query: { robotId: alarm.robotId } }" title="Current or last known robot position">Show on map</RouterLink>
          <RouterLink :to="{ name: 'robots', query: { robotId: alarm.robotId } }">Robot details</RouterLink>
        </template>
        <span v-else-if="alarm.robotId">Robot registration unavailable</span>
        <RouterLink v-if="alarm.missionId" :to="{ name: 'missions', query: { missionId: alarm.missionId } }">Open mission</RouterLink>
        <RouterLink :to="{ name: 'events', query: { tab: 'journal', alarmId: alarm.id } }">Open in Journal</RouterLink>
      </section>
      <section>
        <h3>History</h3>
        <JournalList :key="alarm.acknowledgedAt + ':' + alarm.clearedAt" :alarm-id="alarm.id" :limit="20" />
      </section>
    </template>
  </aside>
</template>

<style scoped>
.state { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin: 10px 0; font-size: 12px; }
</style>
