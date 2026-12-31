<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  approachRules, changeRequirement, effectiveRequirements, requirementErrors,
  requirementFields, unsupportedRequirements,
} from '../../lib/stationRequirements'
import { removeUnlinkedRules } from '../../lib/editor/stationLinks'
import PropertyInput from './PropertyInput.vue'

const props = defineProps({ station: { type: Object, required: true }, direct: Boolean })
const emit = defineEmits(['update', 'highlight'])
const groups = {
  Transfer: ['transferMethod', 'transferSide', 'transferHeightM', 'transferDepthM'],
  Cargo: ['allowedActions', 'allowedLoadTypes', 'maxLoadMassKg'],
  Access: ['requiredEquipment', 'allowedRobotClasses', 'allowedRobotIds'],
}
const examples = {
  transferMethod: 'roller', transferSide: 'left', allowedActions: 'pick, drop',
  allowedLoadTypes: 'EPAL', requiredEquipment: 'lift', allowedRobotClasses: 'CARRIER', allowedRobotIds: 'R1, R2',
}
const open = ref(false)
const group = ref('Transfer')
const node = ref(null)
const error = ref('')
const data = computed(() => props.station.compassRequirements)
const unsupported = computed(() => unsupportedRequirements(props.station))
const issues = computed(() => requirementErrors(props.station))
const unlinked = computed(() => Object.keys(data.value?.approaches ?? {})
  .filter(id => !props.station.interactionNodeIds.includes(id)))
const rules = computed(() => (node.value === null ? data.value?.station : approachRules(props.station, node.value)) ?? {})
const effective = computed(() => effectiveRequirements(props.station, node.value))
const configured = computed(() => Object.keys(requirementFields).filter(key => effective.value?.[key] !== undefined))
const access = computed(() => rules.value.allowedRobotIds ?? data.value?.station?.allowedRobotIds)
const blocked = computed(() => Array.isArray(access.value) && !access.value.length)

watch(() => props.station.interactionNodeIds, ids => {
  if (!ids.includes(node.value)) node.value = null
})
watch([node, open, () => props.direct], () => {
  error.value = ''
  emit('highlight', open.value && !props.direct ? node.value : null)
})
onBeforeUnmount(() => emit('highlight', null))

function display(value) {
  if (Array.isArray(value) && value.every(item => typeof item === 'string'))
    return value.length ? value.join(', ') : 'No robots'
  if (value === undefined) return ''
  return typeof value === 'string' || typeof value === 'number' ? String(value) : JSON.stringify(value)
}
function hint(key) {
  const inherited = data.value?.station?.[key]
  if (node.value !== null && inherited !== undefined) return 'Inherited · ' + display(inherited)
  return examples[key] ? 'e.g. ' + examples[key] : 'Not set'
}
function parse(key, text) {
  const value = String(text).trim()
  if (!value) return undefined
  const { type } = requirementFields[key]
  if (type === 'code') return value
  if (type === 'number') {
    const decimal = value.replace(',', '.')
    return /^(?:\d+\.?\d*|\.\d+)$/.test(decimal) ? Number(decimal) : NaN
  }
  return value.split(',').map(code => code.trim())
}
function change(key, value) {
  error.value = ''
  try {
    const next = changeRequirement(props.station, node.value, key, value)
    if (next !== props.station) emit('update', next)
  } catch (e) {
    error.value = 'Change not applied · ' + e.message
  }
}
function forget(id) {
  if (confirm('Remove the saved requirements for unlinked approach ' + id + '?'))
    emit('update', removeUnlinkedRules(props.station, id))
}
</script>

<template>
  <details class="requirements studio-form" @toggle="open = $event.target.open">
    <summary>Requirements <span>{{ issues.length ? 'Review' : data ? 'Configured' : 'Not set' }}</span></summary>
    <p v-if="unsupported" role="alert">{{ unsupported }}. Read only. Export COMPASS JSON to keep the original.</p>
    <div v-else-if="open" class="rule-body">
      <p v-if="data" class="unverified">Control has not confirmed enforcement of station requirements.</p>
      <label>Rules for · {{ station.id }}
        <select v-model="node" aria-label="Rules for">
          <option :value="null">Station · {{ station.id }}</option>
          <option v-for="id in station.interactionNodeIds" :key="id" :value="id">
            Approach · {{ id }}{{ approachRules(station, id) ? ' · Custom' : '' }}
          </option>
        </select>
      </label>
      <p v-if="direct">Direct road · Only station rules apply. Approach settings are inactive.</p>
      <p v-for="issue in issues" :key="issue" role="alert">{{ issue }}</p>
      <button v-for="id in unlinked" :key="id" @click="forget(id)">Remove rules for {{ id }}</button>
      <div class="rule-groups" role="group" aria-label="Requirement groups">
        <button v-for="(_, name) in groups" :key="name" :aria-pressed="group === name"
          @click="group = name; error = ''">{{ name }}</button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="group !== 'Transfer'">Separate codes with commas. Case matters.</p>
      <div v-for="key in groups[group]" :key="key" class="rule-field">
        <label :for="'req-' + key">{{ requirementFields[key].label }}</label>
        <button v-if="node !== null && rules[key] !== undefined" class="inherit"
          :aria-label="'Inherit ' + requirementFields[key].label" @click="change(key, undefined)">Inherit</button>
        <PropertyInput :id="'req-' + key" :key="node" :value="display(rules[key])" :placeholder="hint(key)"
          :inputmode="requirementFields[key].type === 'number' ? 'decimal' : 'text'"
          :disabled="key === 'allowedRobotIds' && blocked" autocomplete="off" @keydown.esc.stop
          @commit="change(key, parse(key, $event))"/>
      </div>
      <label v-if="group === 'Access'" class="studio-check">
        <input type="checkbox" :checked="blocked" :disabled="node !== null && data?.station?.allowedRobotIds?.length === 0"
          @change="change('allowedRobotIds', $event.target.checked ? [] : undefined)">Block all robots
      </label>
      <div v-if="effective" class="effective">
        <h4>{{ direct && node !== null ? 'Saved requirements · Inactive' : 'Effective requirements' }}</h4>
        <p v-if="!configured.length">No requirements set</p>
        <dl v-else>
          <template v-for="key in configured" :key="key">
            <dt>{{ requirementFields[key].label }}
              <small v-if="node !== null && rules[key] === undefined">Inherited</small>
            </dt>
            <dd>{{ display(effective[key]) }}</dd>
          </template>
        </dl>
      </div>
    </div>
  </details>
</template>

<style scoped>
.requirements { display:block; margin:0; border-block:1px solid var(--ui-border); padding:3px 0 }
summary span { float:right; font-size:12px; color:var(--ui-muted) }
.rule-body { display:grid; grid-template-columns:minmax(0,1fr); gap:9px; padding:6px 0 10px; font-size:12px }
.rule-groups { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:4px }
.rule-groups button { padding:3px; font-size:12px }
.rule-field { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:4px }
.rule-field input { grid-column:1/-1; width:100%; min-width:0; padding:5px 7px; color:var(--ui-text);
  font-size:13px; border:1px solid var(--ui-border); border-radius:4px; background:var(--ui-surface) }
.rule-field input:disabled { opacity:.65 }
.rule-field .inherit { border:0; padding:0 3px; color:var(--ui-link); font-size:12px; min-height:18px }
.effective { padding:9px; background:var(--ui-raised); border-radius:5px }
.effective h4 { margin-bottom:5px; font-size:13px }
dl { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,.85fr); gap:6px; overflow-wrap:anywhere }
dt { color:var(--ui-muted) }
.unverified { border-left:2px solid #d78040; padding-left:8px }
small { display:block; font-size:11px; color:var(--ui-link) }
dd { text-align:right; font-variant-numeric:tabular-nums }
</style>
