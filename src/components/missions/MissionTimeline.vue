<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { timelineEntry } from '../../lib/missionExecution'
import { formatEventTime } from '../../lib/journal'

const props = defineProps({ mission: Object, timeline: Object, nodes: Map, incidents: Boolean })
const list = ref(null)
const lines = computed(() => props.timeline.history.items
  .filter(e => !props.incidents || e.source !== 'MISSION')
  .map(e => timelineEntry(e, props.mission, props.nodes)))

// Open at the newest event and follow new entries only while the operator is at the end.
watch(() => lines.value.at(-1)?.id, async () => {
  const el = list.value
  if (el && el.scrollHeight - el.scrollTop - el.clientHeight > 12) return
  await nextTick()
  if (list.value) list.value.scrollTop = list.value.scrollHeight
}, { immediate: true })
</script>

<template>
  <div class="history">
    <div class="tools">
      <span>{{ lines.length }} {{ incidents ? 'related events' : 'events' }} loaded</span>
      <button v-if="timeline.history.nextCursor" :disabled="timeline.loadingMore" @click="timeline.more">
        {{ timeline.loadingMore ? 'Loading…' : 'Load earlier events' }}
      </button>
      <RouterLink :to="{ name:'events', query:{ tab:'journal', missionId:mission.id } }">Open journal</RouterLink>
    </div>
    <p v-if="timeline.error" role="alert">{{ timeline.error }} {{ timeline.loaded ? 'Showing last known events.' : '' }}
      <button @click="timeline.retry">Retry</button>
    </p>
    <p v-if="timeline.olderError" role="alert">{{ timeline.olderError }} <button @click="timeline.more">Retry</button></p>
    <p v-if="timeline.legacy" class="muted">Mission events only · legacy server
      <span v-if="timeline.history.items.length >= 1000"> · First 1,000 events only. History may be incomplete.</span>
    </p>
    <p v-if="!timeline.loaded && !timeline.error">Loading events…</p>
    <p v-else-if="timeline.loaded && !lines.length">No matching events in the loaded history</p>
    <ol ref="list" aria-label="Execution history" tabindex="0">
      <li v-for="line in lines" :key="line.id" :style="{'--dot':line.color}" :class="{action:line.source === 'MISSION' && line.type === 'ACTION'}">
        <time :datetime="line.at">{{ formatEventTime(line.at) }}</time>
        <div>
          <RouterLink v-if="line.alarmId" :to="{ name:'events', query:{ alarmId:line.alarmId, missionId:mission.id } }">{{ line.title }}</RouterLink>
          <RouterLink v-else-if="line.source !== 'MISSION'" :to="{ name:'events', query:{ tab:'journal', missionId:mission.id } }">{{ line.title }}</RouterLink>
          <span v-else>{{ line.title }}</span>
          <span v-if="line.robotId" class="muted"> · {{ line.robotId }}</span>
          <p v-if="line.detail" class="muted">{{ line.detail }}</p>
        </div>
      </li>
    </ol>
  </div>
</template>

<style scoped>
.tools { display:flex; flex-wrap:wrap; align-items:center; gap:5px 16px; padding:6px 0 10px; }
.tools span { margin-right:auto; }
button, a { cursor:pointer; color:var(--ui-link); }
button:disabled, .tools span, .muted, time { font-size:12px; color:var(--ui-muted); }
[role=alert] { padding:6px 0; border-top:1px solid #db5151; }
ol { overflow:auto; max-height:44dvh; }
li { display:grid; grid-template-columns:140px minmax(0,1fr); gap:4px 24px; padding:8px 10px 8px 0; }
li > div { position:relative; }
li > div::before { content:''; position:absolute; left:-15px; top:-8px; bottom:-8px; width:1px; background:var(--ui-border); }
li:first-child > div::before { top:9px; }
li:last-child > div::before { bottom:calc(100% - 9px); }
li > div::after { content:''; position:absolute; top:5px; left:-18.5px; width:8px; height:8px; border-radius:50%; background:var(--dot); }
.action > div { padding-left:16px; }
.action > div::after { border-radius:1px; width:6px; height:6px; left:-17.5px; }
time { white-space:nowrap; }
@media (max-width:570px) {
  li { grid-template-columns:1fr; padding-left:20px; }
  li > div::before { top:-31px; }
}
</style>
