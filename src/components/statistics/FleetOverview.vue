<script setup>
import { computed } from 'vue'
import { useRobotsStore } from '../../stores/robots'
import { useAlarmsStore } from '../../stores/alarms'
import { availabilityOf } from '../../lib/availability'
import { batterySummary } from '../../lib/statistics'
import { formatEventTime } from '../../lib/journal'
import Breakdown from './Breakdown.vue'

const robots = useRobotsStore()
const alarms = useAlarmsStore()
const battery = computed(() => batterySummary(robots.robots))
const states = computed(() => ['BUSY', 'IDLE', 'CHARGING', 'PAUSED', 'OFFLINE', 'ERROR', 'NOT_READY', 'DELETING', 'UNKNOWN']
  .filter((state, index) => index < 6 || robots.byState[state])
  .map(state => ({ state, ...availabilityOf({ availability: { state } }), count: robots.byState[state] || 0 })))
const critical = computed(() => alarms.sorted.filter(a => a.active && a.severity === 'CRITICAL'))
</script>

<template>
  <section class="live-fleet">
    <div class="counters">
      <h2>Fleet now</h2>
      <RouterLink :to="{ name: 'robots' }">Total <b>{{ robots.lastPollAt ? robots.byState.total : '—' }}</b></RouterLink>
      <RouterLink v-for="s in states" :key="s.state" :to="{ name: 'robots', query: { state: s.state } }">
        <i :style="{ background: s.color }" />{{ s.label }} <b>{{ robots.lastPollAt ? s.count : '—' }}</b>
      </RouterLink>
    </div>
    <p v-if="robots.lastPollError || alarms.error" class="stats-note" role="alert">
      {{ robots.lastPollError ? 'Fleet updates unavailable.' : '' }} {{ alarms.error ? 'Alarm updates unavailable.' : '' }}
      Last known values may be out of date.
    </p>
    <div class="stats-grid three">
      <Breakdown title="Fleet availability" :rows="robots.lastPollAt ? states.filter(s => s.count) : []" />
      <Breakdown title="Battery levels" :rows="robots.lastPollAt ? battery.rows : []"
                 :extra="battery.average == null ? 'Average —' : 'Average ' + battery.average + '%'" />
      <section class="stats-card">
        <h2>Active critical alarms <RouterLink to="/events">Alarms →</RouterLink></h2>
        <div class="critical">
          <RouterLink v-for="a in critical" :key="a.id" :to="{ name: 'events', query: { alarmId: a.id } }">
            <time :datetime="a.createdAt">{{ formatEventTime(a.createdAt) }}</time>
            <span>{{ a.title }}</span><span>{{ a.robotId || a.source }}</span>
          </RouterLink>
          <p v-if="!critical.length" class="stats-empty">{{ alarms.error ? 'Unavailable' : alarms.hasLoaded ? 'No active critical alarms' : 'Loading alarms…' }}</p>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.counters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; border-bottom: 1px solid var(--ui-border); padding: 6px 12px; background: var(--ui-surface); }
.counters h2 { font-size: 13px; font-weight: 500; margin-right: 8px; }
.counters a { display: flex; align-items: center; gap: 6px; color: var(--ui-muted); font-size: 12px; padding: 5px 10px; border-radius: 4px; }
.counters a:hover { background: var(--ui-hover); }
.counters i { width: 7px; height: 7px; border-radius: 50%; }
.counters b { font-size: 14px; color: var(--ui-text); font-weight: 400; }
.critical { max-height: 154px; overflow: auto; scrollbar-width: thin; }
.critical a { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; border-left: 2px solid #d45e5e; padding-left: 8px; margin: 8px 0; font-size: 12px; }
.critical a:hover { text-decoration: underline; }
.critical time { color: var(--ui-muted); }
.critical span:last-child { margin-left: auto; color: var(--ui-link); }
</style>
