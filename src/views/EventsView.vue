<script setup>
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AlarmList from '../components/events/AlarmList.vue'
import JournalList from '../components/JournalList.vue'
import '../components/events/events.css'

const route = useRoute()
const router = useRouter()
const journal = computed(() => route.query.tab === 'journal')
const robotId = computed(() => typeof route.query.robotId === 'string' ? route.query.robotId : null)
const missionId = computed(() => typeof route.query.missionId === 'string' ? route.query.missionId : null)
const alarmId = computed(() => typeof route.query.alarmId === 'string' ? route.query.alarmId : null)
function update(query) {
  router.replace({ query: { ...route.query, ...query } })
}
function switchTab(toJournal) {
  if (toJournal !== journal.value) update({ tab: toJournal ? 'journal' : undefined, alarmId: undefined })
}
</script>

<template>
  <div class="events-page">
    <div class="event-bar">
      <div class="event-tabs">
        <button :aria-pressed="!journal" @click="switchTab(false)">Alarms</button>
        <button :aria-pressed="journal" @click="switchTab(true)">Journal</button>
      </div>
      <span v-if="robotId" class="context">
        <span v-if="alarmId">Robot · {{ robotId }}</span>
        <RouterLink v-else :to="{ name: 'robots', query: { robotId } }">Robot · {{ robotId }}</RouterLink>
        <button aria-label="All robots" @click="update({ robotId: undefined, alarmId: undefined })">×</button>
      </span>
      <span v-if="missionId" class="context">
        <RouterLink :to="{ name: 'missions', query: { missionId } }">Mission · {{ missionId }}</RouterLink>
        <button aria-label="All missions" @click="update({ missionId: undefined, alarmId: undefined })">×</button>
      </span>
      <span v-if="journal && alarmId" class="context">
        <RouterLink :to="{ name: 'events', query: { alarmId } }">Alarm · {{ alarmId }}</RouterLink>
        <button aria-label="All alarms" @click="update({ alarmId: undefined })">×</button>
      </span>
      <div id="event-tools" />
    </div>
    <JournalList v-if="journal" with-filters :robot-id="robotId" :mission-id="missionId" :alarm-id="alarmId" />
    <AlarmList v-else :robot-id="robotId" :mission-id="missionId" :alarm-id="alarmId"
               @select="id => update({ alarmId: id || undefined })" />
  </div>
</template>
