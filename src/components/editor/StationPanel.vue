<script setup>
import { computed } from 'vue'
import { stationTypes } from '../../lib/stations'
const props = defineProps({ draft:Object })
const o = props.draft.options
const group = computed(()=>props.draft.editing && props.draft.selected.length>1)
const array = computed(()=>!props.draft.editing && o.rows*o.columns>1)
</script>
<template>
  <div class="station-panel">
    <div class="studio-form station-fields">
    <h3>{{ group ? 'Edit '+draft.selected.length+' stations' : draft.editing ? 'Station setup' : 'Place stations' }}</h3>
    <template v-if="!draft.editing">
      <p>Click the first center on the map or enter its coordinates. Rows grow down before rotation.</p>
      <div class="studio-pair">
        <label>X (m)<input v-model.number="o.x" type="number" step=".1"></label>
        <label>Y (m)<input v-model.number="o.y" type="number" step=".1"></label>
      </div>
    </template>
    <label v-if="group" class="studio-check"><input v-model="o.retype" type="checkbox">Change type</label>
    <label v-if="!group || o.retype">Station type<select v-model="o.type">
      <option v-for="t in stationTypes" :key="t.type" :value="t.type">{{ t.label }}</option>
    </select></label>
    <label v-if="group" class="studio-check"><input v-model="o.resize" type="checkbox">Change dimensions and orientation</label>
    <template v-if="!group || o.resize">
      <div class="studio-pair">
        <label>Width (m)<input v-model.number="o.width" type="number" min=".01" step=".1"></label>
        <label>Length (m)<input v-model.number="o.length" type="number" min=".01" step=".1"></label>
      </div>
    </template>
    <label v-if="!group || o.resize || o.layout">Rotation (°)<input v-model.number="o.angle" type="number" step="5"></label>
    <label v-if="group" class="studio-check"><input v-model="o.layout" type="checkbox">Rearrange from first station</label>
    <div v-if="!draft.editing || o.layout || o.renumber" class="studio-pair">
      <label v-if="!draft.editing">Rows<input v-model.number="o.rows" type="number" min="1"></label>
      <label>Columns<input v-model.number="o.columns" type="number" min="1"></label>
    </div>
    <div v-if="array || o.layout" class="studio-pair">
      <label>Column step (m)<input v-model.number="o.dx" type="number" min=".01" step=".1"></label>
      <label>Row step (m)<input v-model.number="o.dy" type="number" min=".01" step=".1"></label>
    </div>
    <label v-if="o.layout" class="studio-check"><input v-model="o.withApproaches" type="checkbox">Move approach points</label>
    <label v-if="group" class="studio-check"><input v-model="o.renumber" type="checkbox">Renumber in map order</label>
    <template v-if="array || o.renumber">
      <label>Numbering<select v-model="o.format">
        <option value="row">By row · A01, A02, B01</option><option value="series">Continuous · 001, 002</option>
      </select></label>
      <div class="studio-pair">
        <label>Prefix<input v-model="o.prefix" placeholder="ST-"></label>
        <label>Start at<input v-model.number="o.start" type="number" min="0"></label>
      </div>
    </template>
    <div v-else-if="!group" class="studio-pair">
      <label>Station ID<input v-model="o.id"></label>
      <label>Name<input v-model="o.name" :placeholder="o.id"></label>
    </div>
    <template v-if="!group || o.resize">
      <h3>Approach</h3>
      <div class="studio-pair">
        <label>Local side<select v-model="o.side"><option value="bottom">Bottom</option><option value="top">Top</option>
          <option value="left">Left</option><option value="right">Right</option></select></label>
        <label>From edge (m)<input v-model.number="o.clearance" type="number" min="0" step=".1"></label>
      </div>
      <p v-if="draft.editing">Existing approach points keep their position and heading.</p>
    </template>
    <label v-if="!group" class="studio-check"><input v-model="o.approach" type="checkbox">Add approach point</label>
    <template v-if="o.approach">
      <label>Robot heading<select v-model="o.heading"><option value="face">Face station</option><option value="back">Back to station</option>
        <option value="any">Any</option><option value="fixed">Fixed angle</option></select></label>
      <label v-if="o.heading==='fixed'">Heading (°)<input v-model.number="o.fixed" type="number"></label>
      <label class="studio-check"><input v-model="o.connect" type="checkbox">Connect to road</label>
      <template v-if="o.connect">
        <p>Two-way link to the first road outward from the approach point.</p>
        <div class="studio-pair">
          <label>Search (m)<input v-model.number="o.reach" type="number" min=".01" step=".5"></label>
          <label>Speed (m/s)<input v-model.number="o.speed" type="number" min=".01" step=".1"></label>
        </div>
      </template>
    </template>
    <p v-if="draft.preview?.renamed">Check external mission references after renaming IDs.</p>
    </div>
    <div class="station-confirm studio-form">
      <p v-if="draft.preview?.error" role="alert">{{ draft.preview.error }}</p>
      <p v-else-if="draft.preview">{{ draft.preview.changed.length }} {{ draft.preview.changed.length===1 ? 'station' : 'stations' }} · {{ draft.preview.changed[0].id }}<template v-if="draft.preview.changed.length>1"> … {{ draft.preview.changed.at(-1).id }}</template></p>
      <p v-else>Pick a center on the map.</p>
      <div class="preview-actions">
        <button :disabled="!draft.preview?.patch" @click="draft.apply()">Apply ↵</button>
        <button @click="draft.cancel()">Cancel</button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.station-panel {display:flex;flex-direction:column;height:100%}
.station-fields {overflow:auto;scrollbar-width:thin;padding-right:6px;gap:8px;margin-bottom:8px}
.station-confirm {border-top:1px solid var(--ui-border);padding-top:6px;gap:2px;margin:0}
.station-confirm p {margin-bottom:5px}
</style>
