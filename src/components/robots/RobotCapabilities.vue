<script setup>
import { computed } from 'vue'
import { names } from '../../lib/factsheet'

const props = defineProps({ data: Object })
const actions = computed(() => props.data.protocolFeatures.mobileRobotActions?.filter(a => a.actionType))
const allowed = value => value == null ? '—' : value ? 'Allowed' : 'Not allowed'
</script>

<template>
  <p>Reported by the robot. FMS Control may support a subset of these actions.</p>
  <div class="zones">Supported zones <span>{{ names(data.typeSpecification.supportedZones) }}</span></div>
  <div class="columns"><span>Action</span><span>Scope</span><span>Blocking</span></div>
  <p v-if="!actions?.length">No actions reported</p>
  <details v-for="(action, i) in actions" :key="i">
    <summary class="columns">
      <span>{{ action.actionType }}</span><span>{{ names(action.actionScopes) }}</span><span>{{ names(action.blockingTypes) }}</span>
    </summary>
    <div class="detail">
      <p v-if="action.actionDescription">{{ action.actionDescription }}</p>
      <dl>
        <dt>Pause</dt><dd>{{ allowed(action.pauseAllowed) }}</dd>
        <dt>Cancel</dt><dd>{{ allowed(action.cancelAllowed) }}</dd>
        <dt>Result</dt><dd>{{ action.actionResult || '—' }}</dd>
        <dt>Parameters</dt>
        <dd>
          <p v-if="!action.actionParameters?.length">None reported</p>
          <div v-for="(param, j) in action.actionParameters" :key="j" class="parameter">
            <code>{{ param.key || '—' }}</code> · {{ param.valueDataType || '—' }} ·
            {{ param.isOptional == null ? 'Requirement unspecified' : param.isOptional ? 'Optional' : 'Required' }}
            <p v-if="param.description">{{ param.description }}</p>
          </div>
        </dd>
      </dl>
    </div>
  </details>
</template>

<style scoped>
p, dt, .zones, div.columns { color: var(--ui-muted); }
.zones { display: flex; justify-content: space-between; gap: 16px; margin: 14px 0; }
.zones span { color: var(--ui-text); text-align: right; }
.columns { display: grid; grid-template-columns: 1.2fr 1fr 1fr; gap: 12px; padding: 9px 12px; }
div.columns { background: var(--ui-raised); font-size: 12px; }
summary { cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary span:first-child { color: var(--ui-link); }
summary span:first-child::before { content: '▸'; display: inline-block; width: 15px; }
details[open] summary span:first-child::before { content: '▾'; }
details { border-bottom: 1px solid var(--ui-border); }
summary:hover { background: var(--ui-hover); }
.detail { padding: 8px 18px 14px; background: var(--ui-canvas); }
dl { display: grid; grid-template-columns: 100px minmax(0, 1fr); gap: 6px; margin-top: 7px; }
.parameter + .parameter { margin-top: 6px; }
</style>
