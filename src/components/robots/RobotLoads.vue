<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useLinkedLoads } from '../../composables/useLinkedLoads'
import { useLoadFilter } from '../../composables/useLoadFilter'

const props = defineProps({ robot: Object, mission: Object, stale: Boolean })
const route = useRoute()
const onMap = computed(() => route.name === 'live')
const { loadId: focus } = useLoadFilter()
const links = useLinkedLoads(props)
const rows = computed(() => props.robot.loads.map(load => ({
  ...load, journey: links.value.get(load.loadId),
})))
const missing = computed(() => focus.value && !rows.value.some(row => row.loadId === focus.value))
</script>

<template>
  <section v-if="rows.length || missing" aria-label="Robot loads">
    <h3>{{ stale ? 'Last reported loads' : 'Loads' }} · {{ robot.loadsReported === false ? '—' : rows.length }}</h3>
    <p v-if="missing">{{ focus }} · {{ robot.loadsReported === false ? 'Load data not reported' : 'Not in the latest report' }}</p>
    <div v-for="(row, i) in rows" :key="i" :class="{ focused: focus && row.loadId === focus }">
      <div class="line">
        <RouterLink v-if="row.loadId" :to="{ name: 'missions', query: { loadId: row.loadId, missionId: row.journey ? robot.mission : undefined } }"
                    :title="row.journey ? 'Open mission ' + robot.mission : 'Find active missions with this load ID'">{{ row.loadId }}</RouterLink>
        <span v-else>ID not reported</span>
        <span>{{ row.loadType }}</span>
        <RouterLink v-if="row.loadId && !stale" class="target" :to="{ name: onMap ? 'robots' : 'live', query: { robotId: robot.id, loadId: row.loadId } }">
          {{ onMap ? 'Robot' : 'Map' }}
        </RouterLink>
      </div>
      <p v-if="row.massKg != null || row.loadPosition">
        {{ [row.massKg != null ? row.massKg + ' kg' : '', row.loadPosition].filter(Boolean).join(' · ') }}
      </p>
      <p v-if="row.journey">
        <template v-if="row.journey.pick">{{ row.journey.pick.status === 'FINISHED' ? 'Picked at' : 'Planned pick' }} {{ row.journey.pick.node }}</template>
        <template v-if="row.journey.pick && row.journey.drop"> → </template>
        <template v-if="row.journey.drop">Planned drop {{ row.journey.drop.node }}</template>
      </p>
    </div>
  </section>
</template>

<style scoped>
h3, p, span { color: var(--ui-muted); font-weight: 400; font-size: 12px; }
section > div { margin-top: 5px; padding: 2px 4px; overflow-wrap: anywhere; }
p { overflow-wrap: anywhere; }
.line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.focused { background: var(--ui-hover); box-shadow: -3px 0 var(--ui-primary); padding-left: 6px; }
a { color: var(--ui-link); }
.target { margin-left: auto; font-size: 12px; }
</style>
