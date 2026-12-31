<script setup>
import { computed } from 'vue'
import {
  duplicateSetNames, loadPositions, loadReference, loadSize, measure, pair, positionSummary, range, reportedText,
} from '../../lib/factsheet'

const props = defineProps({ capacity: Number, loads: Object })
const duplicates = computed(() => duplicateSetNames(props.loads?.loadSets))
</script>

<template>
  <section class="handling" aria-label="Load handling">
    <h3>Load handling</h3>
    <div class="columns">
      <dl><dt>Payload capacity</dt><dd>{{ measure(capacity, 'kg') }}</dd></dl>
      <dl><dt>Load positions</dt><dd>{{ positionSummary(loads) }}</dd></dl>
    </div>
    <p v-if="loads === null || loads?.loadSets === null">Invalid load specification</p>
    <p v-else-if="!loads?.loadSets?.length">Load sets · {{ loads?.loadSets ? 'None' : 'Not reported' }}</p>
    <template v-for="(set, i) in loads?.loadSets" :key="i">
      <p v-if="!set">Invalid load set · {{ i + 1 }}</p>
      <details v-else :open="loads.loadSets.length === 1">
        <summary class="columns">
          <span>
            {{ reportedText(set.loadType) }} · {{ reportedText(set.setName) }}
            <small v-if="duplicates.has(set.setName)"> · Duplicate set name</small>
          </span>
          <span class="limit">Maximum weight <strong>{{ measure(set.maximumWeight, 'kg') }}</strong></span>
        </summary>
        <p v-if="set.description">{{ set.description }}</p>
        <div class="columns limits">
          <dl>
            <dt>Positions</dt><dd>{{ loadPositions(set.loadPositions, loads.loadPositions) }}</dd>
            <dt>Handling height</dt><dd>{{ range(set.minimumLoadhandlingHeight, set.maximumLoadhandlingHeight, 'm') }}</dd>
            <dt>Handling depth</dt><dd>{{ range(set.minimumLoadhandlingDepth, set.maximumLoadhandlingDepth, 'm') }}</dd>
            <dt>Handling tilt</dt><dd>{{ range(set.minimumLoadhandlingTilt, set.maximumLoadhandlingTilt, 'rad') }}</dd>
            <dt>Pick / drop time</dt><dd>{{ pair(set.pickTime, set.dropTime, 's') }}</dd>
          </dl>
          <dl>
            <dt>Load L × W × H</dt><dd>{{ loadSize(set.loadDimensions) }}</dd>
            <dt>Reference X / Y / Z</dt><dd>{{ loadReference(set.boundingBoxReference) }}</dd>
            <dt>Reference angle</dt><dd>{{ measure(set.boundingBoxReference?.theta, 'rad') }}</dd>
            <dt>Maximum speed</dt><dd>{{ measure(set.maximumSpeed, 'm/s') }}</dd>
            <dt>Max acceleration</dt><dd>{{ measure(set.maximumAcceleration, 'm/s²') }}</dd>
            <dt>Max deceleration</dt><dd>{{ measure(set.maximumDeceleration, 'm/s²') }}</dd>
          </dl>
        </div>
      </details>
    </template>
  </section>
</template>

<style scoped>
h3 { font-weight: 500; border-bottom: 1px solid var(--ui-border); padding-bottom: 6px; margin-bottom: 10px; }
.columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 28px; align-items: start; }
dl, .limit { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 5px 8px; }
dt, p, .limit { color: var(--ui-muted); }
dd, strong { color: var(--ui-text); text-align: right; font-weight: 400; font-variant-numeric: tabular-nums; }
details, p { margin-top: 8px; }
summary { padding: 7px 9px; background: var(--ui-raised); color: var(--ui-link); cursor: pointer; border-radius: 3px; }
summary:hover { background: var(--ui-hover); }
summary::-webkit-details-marker { display: none; }
summary span:first-child::before { content: '▸'; display: inline-block; width: 15px; }
details[open] summary span:first-child::before { content: '▾'; }
.limits { padding: 9px 0 4px; }
small { color: light-dark(#895300, #f3bf66); font-size: 12px; }
@media (max-width: 720px) {
  .columns { grid-template-columns: minmax(0, 1fr); }
}
</style>
