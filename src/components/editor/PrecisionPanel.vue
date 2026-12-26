<script setup>
import { editLabels } from '../../composables/usePrecisionEdits'
const props = defineProps({ edit:Object })
const o = props.edit.options
</script>
<template>
  <div class="studio-form precision-panel">
    <h3>{{ editLabels[edit.mode] }}</h3>
    <template v-if="['move','copy','mirror'].includes(edit.mode)">
      <template v-if="edit.mode==='mirror'">
        <label>Mirror axis<select v-model="o.axis"><option value="vertical">Vertical</option><option value="horizontal">Horizontal</option></select></label>
        <p>Mirror through the center of the selection, then shift by X and Y.</p>
        <label class="studio-check"><input type="checkbox" v-model="o.copy">Keep original</label>
      </template>
      <div class="studio-pair">
        <label>ΔX (m)<input type="number" step="0.1" v-model.number="o.dx"></label>
        <label>ΔY (m)<input type="number" step="0.1" v-model.number="o.dy"></label>
      </div>
      <label v-if="edit.hasApproaches" class="studio-check"><input type="checkbox" v-model="o.withApproaches">Include approach points</label>
      <p v-if="edit.hasApproaches && !o.withApproaches">Unselected approach points stay in place. Copies share their links.</p>
      <p>Positive X moves right. Positive Y moves up.</p>
    </template>
    <template v-else-if="edit.mode==='extend' || edit.mode==='trim'">
      <label>Road end<select v-model="o.end"><option value="start">Start</option><option value="end">End</option></select></label>
      <p>{{ edit.mode==='trim' ? 'Remove the free end up to the nearest crossing.' : 'Continue the free end to the next crossing.' }}</p>
    </template>
    <template v-else>
      <div class="studio-pair">
        <button :aria-pressed="o.side===1" @click="o.side=1">Left</button>
        <button :aria-pressed="o.side===-1" @click="o.side=-1">Right</button>
      </div>
      <template v-if="edit.mode==='offset'">
        <label>Offset (m)<input type="number" min="0.01" step="0.1" v-model.number="o.distance"></label>
        <label class="studio-check"><input type="checkbox" v-model="o.reverse">Reverse new lanes</label>
        <p>Copies both directions where present. Equipment actions stay on the original road.</p>
      </template>
      <template v-else>
        <div class="studio-pair">
          <label>Branches<input type="number" min="1" max="100" v-model.number="o.count"></label>
          <label>First at (m)<input type="number" min="0" step="0.1" v-model.number="o.first"></label>
          <label>Spacing (m)<input type="number" min="0.01" step="0.1" v-model.number="o.spacing"></label>
          <label>Length (m)<input type="number" min="0.01" step="0.1" v-model.number="o.length"></label>
        </div>
        <label>Direction<select v-model="o.direction"><option value="both">Two-way</option><option value="out">From road</option><option value="in">Toward road</option></select></label>
        <label>Max speed (m/s)<input type="number" min="0.01" step="0.1" v-model.number="o.speed"></label>
      </template>
      <p>Crossings connect automatically. Side follows the first selected lane.</p>
    </template>
    <p v-if="edit.preview?.error" role="alert">{{ edit.preview.error }}</p>
    <div v-else-if="edit.preview" class="studio-readout">
      <span>Points {{ edit.preview.points.length }}</span>
      <span>Directed roads {{ edit.preview.lines.length }}</span>
      <span v-if="edit.preview.removed.length">Removed points {{ edit.preview.removed.length }}</span>
    </div>
    <div class="preview-actions">
      <button :disabled="!edit.preview?.patch" @click="edit.apply()">Apply ↵</button>
      <button @click="edit.cancel()">Cancel</button>
    </div>
  </div>
</template>
