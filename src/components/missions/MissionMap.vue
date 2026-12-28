<script setup>
import { computed } from 'vue'
import { stepPins } from '../../lib/missionDestinations'
import MapNodePicker from '../maps/MapNodePicker.vue'

const props = defineProps({
  map: Object, destinations: Object, steps: Array, active: Number, target: Number,
})
const emit = defineEmits(['choose', 'select', 'cancel'])
const expanded = defineModel('expanded', { type: Boolean, default: false })
const pins = computed(() => stepPins(props.steps, props.destinations.nodes))
const intent = computed(() => props.target < 0 ? 'Add step ' + (props.steps.length + 1)
  : (props.steps[props.target]?.nodeId ? 'Replace destination ' : 'Set destination ') + (props.target + 1))
</script>

<template>
  <MapNodePicker aria-label="Destination map" :map="map" :destinations="destinations" :intent="intent"
                 :selected-id="steps[active]?.nodeId" :selection-key="active + '/' + target"
                 @choose="emit('choose', $event)" @select="emit('select', $event)">
    <template #default="{ at }">
      <g v-for="pin in pins" :key="pin.key" :transform="at(pin)" class="pin">
        <circle r="12" stroke="var(--ui-link)" stroke-width="1.5" fill="none" />
        <g v-for="(i, n) in pin.indices" :key="i" :data-step="i" :class="{ current: i === active }"
           :transform="'translate(' + ((n - (pin.indices.length - 1) / 2) * 24) + ' -23)'"
           role="button" tabindex="0" :aria-label="'Select step ' + (i+1)" :aria-pressed="i === active"
           @keydown.enter.prevent="emit('select',i)" @keydown.space.prevent="emit('select',i)">
          <circle r="11" stroke-width="1.5" />
          <text y="4" text-anchor="middle">{{ i + 1 }}</text>
        </g>
      </g>
    </template>
    <template #hint="{ grid }">
      <span>{{ intent }}<span class="instruction"> · Choose a point or station</span></span>
      <button v-if="target >= 0 && steps[target]?.nodeId" @click="emit('cancel')">Cancel</button>
      <span v-else-if="grid" class="scale">{{ grid.metres }} m / cell</span>
      <button :aria-pressed="expanded" @click="expanded = !expanded">{{ expanded ? 'Show steps' : 'Expand map' }}</button>
    </template>
  </MapNodePicker>
</template>

<style scoped>
.pin [data-step] { cursor: pointer; }
.pin [data-step] circle { fill: var(--ui-surface); stroke: var(--ui-link); }
.pin text { fill: var(--ui-text); font-size: 12px; }
.pin .current circle { fill: #3168ad; stroke: white; }
.pin .current text { fill: white; }
</style>
