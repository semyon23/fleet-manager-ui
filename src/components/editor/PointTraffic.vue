<script setup>
import { computed, ref, watch } from 'vue'
import { changeRules, pointRules, ruleChoices, ruleLabels, unsupportedRule } from '../../lib/nodeTraffic'

const props = defineProps({ map: Object, points: Array })
const emit = defineEmits(['apply'])
const error = ref('')
watch(() => props.points, () => { error.value = '' })
const invalid = computed(() => props.points.filter(unsupportedRule))
const transit = computed(() => props.points.some(p => p.compassNode?.usage === 'transit'))
const stopped = computed(() => props.points.some(p => p.compassNode?.plannedStop === 'forbidden'))
function value(field) {
  const values = new Set(props.points.map(p => p.compassNode?.[field] ?? pointRules(p)[field]))
  return values.size === 1 ? [...values][0] : ''
}
function change(field, select) {
  const next = select.value
  select.value = value(field)
  error.value = ''
  try {
    const { waypoints, reset } = changeRules(props.map, props.points.map(p => p.id), field, next)
    if (reset.length && !confirm('Reset these explicit settings?\n' + reset.join('\n'))) return
    emit('apply', { waypoints })
  } catch (e) { error.value = e.message }
}
</script>

<template>
  <section v-if="points.length" class="traffic studio-form">
    <h3>Traffic</h3>
    <p v-if="points.length > 1">{{ points.length }} road points</p>
    <p v-for="p in invalid" :key="p.id" role="alert">{{ p.id }} · {{ unsupportedRule(p) }}. Read only.</p>
    <template v-if="!invalid.length">
      <label v-for="(label, field) in ruleLabels" :key="field">
        {{ label }}
        <select :aria-label="label" :value="value(field)" :disabled="transit && field !== 'usage'"
                @change="change(field, $event.target)">
          <option value="" disabled>Mixed</option>
          <option v-for="v in ruleChoices(field)" :key="v" :value="v">{{ v[0].toUpperCase()+v.slice(1) }}</option>
        </select>
      </label>
      <p v-if="transit">Transit forbids stops, destinations and rotation in place.<span v-if="points.length > 1"> Select other points separately to edit their rules.</span></p>
      <p v-else-if="stopped">A planned stop ban also forbids destinations and rotation in place.</p>
      <p v-if="error" role="alert">{{ error }}</p>
    </template>
    <small>Traffic rules not verified by Control</small>
  </section>
</template>

<style scoped>
.traffic { display:grid; gap:6px; font-size:12px; margin:8px 0; padding:9px; background:var(--ui-raised); border-radius:4px }
.traffic label { display:grid; grid-template-columns:1fr 46%; align-items:center; gap:4px }
.traffic select { width:100%; padding:4px; background:var(--ui-surface); color:inherit; border:1px solid var(--ui-border); border-radius:4px }
.traffic select:disabled,small { opacity:.75 }
.traffic p { overflow-wrap:anywhere; max-height:130px; overflow:auto }
[role=alert] { color:var(--ui-danger,#dc6262) }
</style>
