<script setup>
import { computed, ref, watch } from 'vue'
import { NButton, NSelect, NInput, NDatePicker, useMessage } from 'naive-ui'
import { useJournal } from '../composables/useJournal'
import { SOURCES, EVENT_TYPES, journalCsv, formatEventTime, eventFields } from '../lib/journal'
import { useRobotsStore } from '../stores/robots'
import EventRow from './EventRow.vue'

const props = defineProps({
  robotId: String, missionId: String, alarmId: String,
  limit: { type: Number, default: 50 },
  withFilters: Boolean, more: { type: Boolean, default: true },
})
const robots = useRobotsStore()
const message = useMessage()
const { filter, invalidPeriod, text, next, list, newer, error, loading, loaded, lines, shown, search, reset, load } = useJournal(props)
const options = values => values.map(value => ({ value, label: value }))
const sources = options(SOURCES)
const types = options(EVENT_TYPES)
const robotOptions = computed(() => options(robots.robots.map(r => r.id)))
const selected = ref(null)
const detail = computed(() => shown.value.find(e => e.id === selected.value))
watch(detail, line => { if (!line) selected.value = null })

function download() {
  const url = URL.createObjectURL(new Blob([journalCsv(shown.value)], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'compass-events-' + new Date().toISOString().slice(0, 10) + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function copyEvent(line) {
  const value = eventFields(line).filter(Boolean).join(' · ')
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(value)
    else {
      // Local HTTP deployments may not expose navigator.clipboard.
      const area = document.createElement('textarea')
      area.value = value
      document.body.append(area)
      area.select()
      try {
        if (!document.execCommand('copy')) throw new Error()
      } finally {
        area.remove()
      }
    }
    message.success('Event copied')
  } catch {
    message.error('Clipboard access unavailable')
  }
}
</script>

<template>
  <template v-if="withFilters">
    <Teleport defer to="#event-tools">
      <NButton v-if="newer" size="small" @click="load('first')">New events ↑</NButton>
      <NInput v-model:value="text" size="small" clearable placeholder="Find in loaded events" />
      <span class="event-muted">{{ shown.length }} / {{ lines.length }} loaded</span>
      <NButton size="small" :disabled="!shown.length" title="Export matching loaded events" @click="download">Export CSV</NButton>
    </Teleport>
    <div class="event-bar">
      <NSelect v-model:value="filter.sources" :options="sources" multiple max-tag-count="responsive" clearable placeholder="All sources" size="small" />
      <NSelect v-model:value="filter.types" :options="types" multiple max-tag-count="responsive" filterable tag clearable placeholder="All types" size="small" />
      <NSelect v-if="!robotId" v-model:value="filter.robotId" :options="robotOptions" filterable tag clearable placeholder="All robots" size="small" />
      <NInput v-if="!missionId" v-model:value="filter.missionId" size="small" clearable placeholder="Mission ID" @keyup.enter="search" />
      <NDatePicker v-model:value="filter.from" type="datetime" clearable size="small" placeholder="From" />
      <NDatePicker v-model:value="filter.to" type="datetime" clearable size="small" placeholder="To" />
      <NButton size="small" :disabled="invalidPeriod" :loading="loading && !loaded" @click="search">Search</NButton>
      <button class="event-link" @click="reset">Reset</button>
    </div>
  </template>
  <p v-if="invalidPeriod" role="alert" class="journal-error">End time must be after start time.</p>
  <p v-if="error" role="alert" class="journal-error">
    {{ error }} {{ loaded ? 'Showing last known events.' : '' }}
    <button @click="load('first')">Retry</button>
  </p>
  <div v-if="withFilters" class="event-workspace">
    <div ref="list" class="event-scroll" @keydown.esc="selected = null">
      <table class="event-table" aria-label="Journal">
        <thead><tr>
          <th class="stamp">Date &amp; time</th><th>Event</th><th>Source</th><th>Robot</th><th>Mission</th><th>Details</th>
        </tr></thead>
        <tbody>
          <tr tabindex="-1" v-for="line in shown" :key="line.id" :class="{ chosen: selected === line.id }" @click="selected = line.id">
            <td><time :datetime="line.at">{{ formatEventTime(line.at) }}</time></td>
            <td><button class="event-title" :title="line.title"><i :style="{ background: line.color }" />{{ line.title }}</button></td>
            <td>{{ line.source }}</td>
            <td><RouterLink v-if="line.robotId" :to="{ name: 'live', query: { robotId: line.robotId } }" @click.stop>{{ line.robotId }}</RouterLink><template v-else>—</template></td>
            <td><RouterLink v-if="line.missionId" :to="{ name: 'missions', query: { missionId: line.missionId } }" @click.stop>{{ line.missionId }}</RouterLink><template v-else>—</template></td>
            <td :title="line.detail">{{ line.detail || '—' }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="!shown.length && !error" class="event-empty">{{ loaded ? 'No matching events' : 'Loading journal…' }}</p>
      <div v-if="next" class="event-more"><NButton size="small" :loading="loading" @click="load('more')">Load more</NButton></div>
    </div>
    <aside v-if="detail" class="event-panel" role="dialog" aria-label="Event details" @keydown.esc="selected = null">
      <header>Event details <button aria-label="Close event details" @click="selected = null">×</button></header>
      <section>
        <h2>{{ detail.title }}</h2>
        <p>{{ detail.detail }}</p>
        <dl>
          <dt>Date &amp; time</dt><dd>{{ formatEventTime(detail.at) }}</dd>
          <dt>Source</dt><dd>{{ detail.source }}</dd>
          <dt>Type</dt><dd>{{ detail.type }}</dd>
          <template v-if="detail.robotId"><dt>Robot</dt><dd>{{ detail.robotId }}</dd></template>
          <template v-if="detail.missionId"><dt>Mission</dt><dd>{{ detail.missionId }}</dd></template>
          <template v-if="detail.alarmId"><dt>Alarm</dt><dd>{{ detail.alarmId }}</dd></template>
        </dl>
      </section>
      <section class="event-links">
        <NButton size="small" @click="copyEvent(detail)">Copy event</NButton>
        <RouterLink v-if="detail.robotId" :to="{ name: 'robots', query: { robotId: detail.robotId } }">Robot details</RouterLink>
        <RouterLink v-if="detail.missionId" :to="{ name: 'missions', query: { missionId: detail.missionId } }">Open mission</RouterLink>
        <RouterLink v-if="detail.alarmId" :to="{ name: 'events', query: { alarmId: detail.alarmId } }">Open alarm</RouterLink>
      </section>
    </aside>
  </div>
  <div v-else class="compact-journal">
    <NButton v-if="newer" size="small" @click="load('first')">New events ↑</NButton>
    <p v-if="!error && !lines.length">{{ loaded ? 'No events recorded' : 'Loading events…' }}</p>
    <ol>
      <li v-for="line in lines" :key="line.id">
        <EventRow :at="line.at">
          <span><i :style="{ background: line.color }" />{{ line.title }}</span>
          <RouterLink v-if="line.robotId && !robotId" :to="{ name: 'live', query: { robotId: line.robotId } }">{{ line.robotId }}</RouterLink>
          <RouterLink v-if="line.missionId && !missionId" :to="{ name: 'missions', query: { missionId: line.missionId } }">{{ line.missionId }}</RouterLink>
          <p v-if="line.detail">{{ line.detail }}</p>
        </EventRow>
      </li>
    </ol>
    <NButton v-if="more && next" size="small" :loading="loading" @click="load('more')">Load more</NButton>
  </div>
</template>

<style scoped>
.event-table { min-width: 860px; }
.event-table th:nth-child(2) { width: 24%; }
.event-table th:last-child { width: 22%; }
i { display: inline-block; vertical-align: middle; width: 7px; height: 7px; border-radius: 50%; margin-right: 7px; }
.compact-journal li { border-bottom: 1px solid var(--ui-border); padding: 8px 0; }
.compact-journal p { color: var(--ui-muted); font-size: 12px; }
.compact-journal a, .journal-error button { color: var(--ui-link); font-size: 12px; margin-left: 8px; cursor: pointer; }
.journal-error { padding: 8px; border-left: 2px solid #db5151; }
</style>
