<script setup>
import { computed } from 'vue'
import { NSelect } from 'naive-ui'
const props = defineProps({ check: Object })
defineEmits(['fit'])
const options = computed(() => Array.from(props.check.graph.nodes.values(), n => ({
  label: n.name && n.name !== n.id ? n.id + ' · ' + n.name : n.id, value: n.id,
})))
const result = computed(() => props.check.result)
const stops = computed(() => props.check.returning ? [...props.check.ids].reverse() : props.check.ids)
const stopLabel = i => !i ? 'A' : i === props.check.ids.length - 1 ? 'B' : 'Via ' + i
</script>

<template>
  <div class="studio-form route-check">
    <h3>Route Check</h3>
    <div class="studio-pair">
      <button v-for="mode of ['fastest','shortest']" :key="mode" :aria-pressed="check.mode === mode"
        @click="check.mode=mode">{{ mode === 'fastest' ? 'Fastest' : 'Shortest' }}</button>
    </div>
    <div v-for="(id, i) in check.ids" :key="i" class="stop-row">
      <button :title="'Pick ' + stopLabel(i) + ' on map'" :aria-pressed="check.pickIndex === i"
        @click="check.pickIndex=i">{{ stopLabel(i) }}</button>
      <NSelect :value="id" :options="options" filterable clearable size="small" placeholder="ID or name"
        @update:value="v => check.pick(v, i)" />
      <button v-if="i && i < check.ids.length-1" :aria-label="'Remove via ' + i" @click="check.via(i)">×</button>
    </div>
    <div class="studio-pair">
      <button @click="check.via()">+ Via</button>
      <button @click="check.swap()">Swap A / B</button>
    </div>
    <p v-if="check.pickIndex != null">Pick {{ stopLabel(check.pickIndex) }} on the map or search by ID or name.</p>
    <label class="studio-check"><input type="checkbox" v-model="check.compare">Check return</label>
    <div v-if="check.forward && check.reverse" class="studio-pair">
      <button v-for="(r,i) in [check.forward,check.reverse]" :key="i" :aria-pressed="check.returning === !!i"
        @click="check.returning=!!i">{{ i ? 'B → A' : 'A → B' }} · {{ r.ok ? r.length.toFixed(1)+' m' : 'No route' }}</button>
    </div>
    <template v-if="result?.ok">
      <div class="metrics">
        <strong>{{ result.roads.some(r=>r.edge.trajectory) || check.restrictions.some(r=>r.blocked || r.conflict || r.permission) ? 'Check restrictions' : 'Available' }}</strong><span>{{ result.length.toFixed(2) }} m</span>
        <span>Road time estimate</span><span>{{ result.seconds.toFixed(1) }} s</span>
        <template v-if="result.weight > result.seconds"><span>With road costs</span><span>{{ result.weight.toFixed(1) }} s</span></template>
        <span>Points / sections</span><span>{{ result.roads.length + 1 }} / {{ result.roads.length }}</span>
        <template v-if="result.minSpeed != null"><span>Lowest road limit</span><span>{{ result.minSpeed }} m/s</span></template>
      </div>
      <template v-for="(id,i) of result.stops" :key="i">
        <p v-if="id !== stops[i]">{{ stops[i] }} · approach {{ id }}</p>
      </template>
      <section class="restrictions">
        <h3>Route restrictions</h3>
        <p v-if="result.roads.some(r=>r.edge.trajectory)">Custom trajectories excluded from zone checks.</p>
        <p v-else-if="!check.restrictions.length">No zone crossings.</p>
        <button v-for="r in check.restrictions" :key="r.id" class="section" :aria-pressed="check.highlight===r.index"
          @click="check.highlight=check.highlight===r.index ? null : r.index">
          <span>{{ r.name }} · {{ r.rule }}<b v-if="r.conflict"> · Direction conflict</b></span>
          <small>{{ r.length.toFixed(2) }} m</small>
        </button>
        <p class="note">Map preview only. Time excludes zone rules. Control decides access.</p>
      </section>
      <details>
        <summary>Road sections ({{ result.roads.length }})</summary>
        <button v-for="(road,i) in result.roads" :key="i" class="section" :aria-pressed="check.highlight===i"
          @click="check.highlight=check.highlight===i ? null : i">
          <span>{{ road.a.id }} → {{ road.b.id }}</span><small>{{ road.length.toFixed(2) }} m · {{ road.speed }} m/s</small>
        </button>
      </details>
    </template>
    <div v-else-if="result" class="failure">
      <strong>No route · {{ stops[result.leg-1] }} → {{ stops[result.leg] }}</strong>
      <p>{{ result.reason }}</p>
      <p v-if="result.reached">Reachable points · {{ result.reached.size }}</p>
      <p v-if="result.blocked?.length">Boundary roads · {{ result.blocked.slice(0,4).map(r=>r.edge.id).join(', ') }}</p>
    </div>
    <div class="studio-pair">
      <button :disabled="!check.markers.length" @click="$emit('fit')">Fit route</button>
      <button @click="check.clear()">Clear route</button>
    </div>
    <p class="note">Static route only · Traffic rules not verified by Control. Excludes reservations, actions, station requirements and robot constraints. Fastest includes road costs.</p>
  </div>
</template>

<style scoped>
.stop-row { display:flex; gap:5px }
.stop-row > button:first-child { width:52px; flex:none; padding-inline:2px }
.stop-row :deep(.n-select) { min-width:0 }
.metrics,.failure { padding:10px; background:var(--ui-raised); border-radius:5px; font-size:12px; overflow-wrap:anywhere }
.metrics { display:grid; grid-template-columns:1fr auto; gap:8px; font-variant-numeric:tabular-nums }
.metrics span:nth-child(even) { text-align:right }
.metrics strong { color:var(--ui-link) }
.failure { border-left:3px solid #d78040 }
.section { display:flex; width:100%; justify-content:space-between; margin-block:4px; overflow-wrap:anywhere }
.section small { color:var(--ui-muted); white-space:nowrap }
.note { font-size:11px }
</style>
