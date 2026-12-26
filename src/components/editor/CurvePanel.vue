<script setup>
const props = defineProps({ roads: Object, resolution: Number })
defineEmits(['apply'])
const curve = props.roads.curve
</script>
<template>
  <div class="studio-pair">
    <button :aria-pressed="curve.type==='curve'" @click="curve.type='curve'">Curve</button>
    <button :aria-pressed="curve.type==='uturn'" @click="curve.type='uturn'">180° turn</button>
  </div>
  <template v-if="curve.type==='curve'">
    <div class="studio-pair">
      <label v-for="key of ['start','end']" :key="key">{{ key==='start' ? 'Start' : 'End' }} tangent
        <select v-model="curve[key]">
          <option value="continue">Continue</option><option value="horizontal">Horizontal</option>
          <option value="vertical">Vertical</option><option value="custom">Custom</option>
        </select>
        <input v-if="curve[key]==='custom'" :aria-label="key+' angle'" type="number" step="15" v-model.number="curve[key+'Angle']">
      </label>
    </div>
    <label>Bend · {{ curve.bend }}%<input type="range" min="10" max="75" step="1" v-model.number="curve.bend"></label>
  </template>
  <button v-else @click="curve.flip=!curve.flip">Flip turn</button>
  <p v-if="roads.preview?.error && roads.end" role="alert">{{ roads.preview.error }}</p>
  <div v-if="roads.preview?.points" class="studio-readout">
    <span>{{ (roads.preview.length * resolution).toFixed(2) }} m</span>
    <span v-if="roads.preview.radius">R {{ (roads.preview.radius * resolution).toFixed(2) }} m</span>
    <span>{{ roads.preview.points.length }} points</span>
  </div>
  <div class="preview-actions">
    <button :disabled="!roads.end || !roads.preview?.points" @click="$emit('apply')">Apply curve ↵</button>
    <button v-if="roads.start" @click="roads.reset()">Clear preview</button>
  </div>
</template>
