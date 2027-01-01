<script setup>
import { computed, ref, watch } from 'vue'
import { severityOf } from '../../lib/alarms'
import { formatEventTime } from '../../lib/journal'
import { monitoringAlarms } from '../../lib/liveAlarms'
import { useAlarmsStore } from '../../stores/alarms'

const props = defineProps({ mapId: String, fleet: Array, stale: Boolean, ready: Boolean })
const alarms = useAlarmsStore()
const items = computed(() => monitoringAlarms(props.mapId, props.fleet, alarms.activeByRobot, alarms.snapshot?.active || []))
const selected = ref(null)
const position = computed(() => Math.max(0, items.value.findIndex(a => a.id === selected.value)))
const alarm = computed(() => items.value[position.value])
const severity = computed(() => severityOf(alarm.value))
watch(() => items.value[0]?.id, () => { selected.value = null })

function step(offset) {
  const count = items.value.length
  selected.value = items.value[(position.value + offset + count) % count].id
}
</script>

<template>
  <section class="alarm-line" aria-label="Active alarms">
    <span v-if="stale" class="warning">{{ alarm ? 'Last known alarms' : 'Alarm count unavailable' }}</span>
    <span v-else-if="!ready || !alarms.hasLoaded">Checking alarms…</span>
    <span v-else-if="!alarm">No active alarms</span>
    <span v-else>Active alarms · {{ items.length }}</span>
    <template v-if="alarm">
      <span class="severity" :style="{ borderColor: severity.color }">{{ severity.label }}</span>
      <time :datetime="alarm.createdAt">{{ formatEventTime(alarm.createdAt) }}</time>
      <span class="message" :title="[alarm.robotId || 'System', alarm.code, alarm.title].join(' · ')">
        {{ alarm.robotId || 'System' }} · {{ alarm.code }} · {{ alarm.title }}
      </span>
      <div v-if="items.length > 1" class="pager">
        <button aria-label="Previous alarm" @click="step(-1)">‹</button>
        {{ position + 1 }} / {{ items.length }}
        <button aria-label="Next alarm" @click="step(1)">›</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.alarm-line, .pager { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
.alarm-line {
  background: var(--ui-surface); border-top: 1px solid var(--ui-border); min-height: 34px;
  padding: 3px 12px; color: var(--ui-muted); font-size: 12px; font-variant-numeric: tabular-nums;
}
.severity { border-left: 4px solid; padding-left: 7px; color: var(--ui-text); }
.message { overflow: hidden; text-overflow: ellipsis; color: var(--ui-text); font-size: 13px; }
.warning { color: var(--ui-text); border-left: 4px solid var(--color-accent); padding-left: 7px; }
.pager { margin-left: auto; gap: 5px; }
button { cursor: pointer; font-size: 18px; width: 26px; border-radius: 3px; }
button:hover { background: var(--ui-hover); }
@media (max-width: 760px) {
  time { display: none; }
  .alarm-line { gap: 6px; flex-wrap: wrap; padding-inline: 8px; }
  .message { order: 1; width: 100%; }
}
</style>
