<script setup>
const props = defineProps({ roads: Object })
defineEmits(['apply'])
const config = props.roads.config
</script>
<template>
  <div class="studio-form">
    <h3>Intersection</h3>
    <div class="studio-pair">
      <button :aria-pressed="config.type==='cross'" @click="config.type='cross'">✛ Cross</button>
      <button :aria-pressed="config.type==='tee'" @click="config.type='tee'">T junction</button>
    </div>
    <button :aria-pressed="config.type==='join'" @click="config.type='join'">Join existing roads</button>
    <p>{{ config.type==='join' ? 'Click the crossing to join the existing roads at one point.' : 'Click to place the center. Existing roads keep their directions and limits.' }}</p>
    <template v-if="config.type!=='join'">
      <label class="studio-check"><input type="checkbox" v-model="config.align">Align with road</label>
      <div class="studio-pair">
        <label>Arm length (m)<input type="number" v-model.number="config.length" min="0.05" step="0.5"></label>
        <label>Angle (°)<input type="number" v-model.number="config.angle" :disabled="roads.junction?.aligned" step="15"></label>
      </div>
      <button v-if="config.type==='tee'" @click="config.flip=!config.flip">Flip branch</button>
      <label>New arms<select v-model="config.direction">
        <option value="both">Two-way ↔</option><option value="in">Toward center</option><option value="out">Away from center</option>
      </select></label>
      <label>Max speed (m/s)<input type="number" min="0.01" step="0.1" v-model.number="config.speed"></label>
    </template>
    <p v-if="roads.center && roads.junction?.error" role="alert">{{ roads.junction.error }}</p>
    <div v-else-if="roads.center" class="studio-readout">New arms {{ roads.junction.arms.length }} · Split lanes {{ roads.junction.cuts.length }}</div>
    <div class="preview-actions">
      <button :disabled="!roads.center || !!roads.junction?.error" @click="$emit('apply')">Apply junction ↵</button>
      <button v-if="roads.center" @click="roads.reset()">Clear preview</button>
    </div>
  </div>
</template>
