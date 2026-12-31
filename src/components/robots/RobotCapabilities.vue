<script setup>
import { computed } from 'vue'
import { motionParameters, names, reportedText } from '../../lib/factsheet'

const props = defineProps({ data: Object })
const actions = computed(() => props.data.protocolFeatures.mobileRobotActions)
const motion = computed(() => motionParameters(props.data.protocolFeatures.optionalParameters))
const allowed = value => value == null ? reportedText(value) : value ? 'Allowed' : 'Not allowed'
</script>

<template>
  <p>The robot reports these capabilities. FMS Control determines which operations it can use.</p>
  <div class="zones">Supported zones <span>{{ names(data.typeSpecification.supportedZones) }}</span></div>
  <section aria-label="Motion parameters">
    <h3>Motion parameters</h3>
    <p v-if="!motion?.length">{{ motion ? 'None listed' : reportedText(motion) }}</p>
    <dl v-else class="motion">
      <template v-for="(item, i) in motion" :key="i">
        <dt :title="item.parameter">{{ item.label }}<small v-if="item.description">{{ item.description }}</small></dt>
        <dd>{{ item.support }}</dd>
      </template>
    </dl>
  </section>
  <h3>Robot actions</h3>
  <div class="columns"><span>Action</span><span>Scope</span><span>Blocking</span></div>
  <p v-if="!actions?.length">{{ actions ? 'None listed' : reportedText(actions) }}</p>
  <details v-for="(action, i) in actions" :key="i">
    <summary class="columns">
      <span>{{ reportedText(action.actionType) }}</span><span>{{ names(action.actionScopes) }}</span><span>{{ names(action.blockingTypes) }}</span>
    </summary>
    <div class="detail">
      <p v-if="action.actionDescription">{{ action.actionDescription }}</p>
      <dl>
        <dt>Pause</dt><dd>{{ allowed(action.pauseAllowed) }}</dd>
        <dt>Cancel</dt><dd>{{ allowed(action.cancelAllowed) }}</dd>
        <dt>Result</dt><dd>{{ reportedText(action.actionResult) }}</dd>
        <dt>Parameters</dt>
        <dd>
          <p v-if="!action.actionParameters?.length">{{ action.actionParameters === null ? 'Invalid parameters' : 'None reported' }}</p>
          <div v-for="(param, j) in action.actionParameters" :key="j" class="parameter">
            <code>{{ reportedText(param.key) }}</code> · {{ reportedText(param.valueDataType) }} ·
            {{ param.isOptional == null ? reportedText(param.isOptional) : param.isOptional ? 'Optional' : 'Required' }}
            <p v-if="param.description">{{ param.description }}</p>
          </div>
        </dd>
      </dl>
    </div>
  </details>
</template>

<style scoped>
p, dt, .zones, div.columns { color: var(--ui-muted); }
h3 { font-weight: 500; border-bottom: 1px solid var(--ui-border); padding-bottom: 6px; margin: 15px 0 8px; }
.motion { grid-template-columns: minmax(0, 1fr) auto; }
.motion dd { text-align: right; }
small { display: block; font-size: 12px; }
.zones { display: flex; justify-content: space-between; gap: 16px; margin: 14px 0; }
.zones span { color: var(--ui-text); text-align: right; }
.columns { display: grid; grid-template-columns: 1.2fr 1fr 1fr; gap: 12px; padding: 9px 12px; align-items: start; }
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
