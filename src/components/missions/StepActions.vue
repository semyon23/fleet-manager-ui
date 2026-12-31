<script setup>
import { NAutoComplete, NButton, NInput, NSelect } from 'naive-ui'
import { actionsForScope, BLOCKING_TYPES, BLOCKING_HINTS, predefinedAction, formatParamValue, parseParamValue } from '../../lib/vda5050'
import { handlesLoad, loadParam, loadRequirements } from '../../lib/missionLoads'
import LoadFields from './LoadFields.vue'

const actions = defineModel({ type: Array, required: true })
defineProps({ rows: Array })
const types = actionsForScope('node').map(a => a.type)
const blocking = BLOCKING_TYPES.map(value => ({ value, label: value }))
const managedKeys = ['loadId', 'loadType']
function managed(action, param) {
  return handlesLoad(action) && managedKeys.some(key => loadParam(action, key) === param)
}
function suggestions(action) {
  const keys = new Set(action.actionParameters.map(p => p.key))
  if (handlesLoad(action)) managedKeys.forEach(key => keys.add(key))
  return predefinedAction(action.actionType)?.params?.filter(p => !keys.has(p.key)) || []
}
function addAction(actionType = '') {
  actions.value.push({ actionType, blockingType: 'HARD', actionParameters: [] })
}
function move(index, delta) {
  const [action] = actions.value.splice(index, 1)
  actions.value.splice(index + delta, 0, action)
}
// Keep disclosure state attached to the action when the order changes.
const keys = new WeakMap()
let nextKey = 0
function actionKey(action) {
  if (!keys.has(action)) keys.set(action, ++nextKey)
  return keys.get(action)
}
function paramType(action, param) {
  return predefinedAction(action.actionType)?.params?.find(p => p.key === param.key)?.type
}
function setValue(action, param, value) {
  const type = paramType(action, param)
  param.text = value
  param.value = type === 'string' ? value : parseParamValue(value)
}
</script>

<template>
  <div class="actions">
    <div v-for="(action, j) in actions" :key="actionKey(action)" class="action">
      <div class="line">
        <span>{{ j + 1 }}</span>
        <NAutoComplete v-model:value="action.actionType" :options="types.filter(t => t.toLowerCase().includes(action.actionType.toLowerCase()))"
                       :get-show="() => true" placeholder="Action type" size="small" />
        <NSelect v-model:value="action.blockingType" :options="blocking" :title="BLOCKING_HINTS[action.blockingType]" size="small" style="width:90px; flex:none" />
        <template v-if="actions.length > 1">
          <NButton size="tiny" aria-label="Move action up" :disabled="j === 0" @click="move(j,-1)">↑</NButton>
          <NButton size="tiny" aria-label="Move action down" :disabled="j === actions.length - 1" @click="move(j,1)">↓</NButton>
        </template>
        <NButton size="tiny" aria-label="Remove action" @click="actions.splice(j, 1)">×</NButton>
      </div>
      <LoadFields v-if="handlesLoad(action)" :action="action" :row="rows[j]" />
      <NButton v-else-if="loadRequirements(action)" size="tiny" @click="delete action.loadRequirements">Clear load details</NButton>
      <div v-for="(param,k) in action.actionParameters" :key="k" class="line" v-show="!managed(action, param)">
        <NInput v-model:value="param.key" placeholder="Key" size="small" style="flex:1" />
        <NInput :value="param.text ?? (paramType(action, param) === 'string' ? String(param.value ?? '') : formatParamValue(param.value))"
                placeholder="Value" size="small" style="flex:2" @update:value="v => setValue(action, param, v)" />
        <NButton size="small" aria-label="Remove parameter" @click="action.actionParameters.splice(k, 1)">×</NButton>
      </div>
      <details class="advanced">
        <summary>Action parameters</summary>
        <div class="params">
          <button @click="action.actionParameters.push({key:'', value:''})">+ Parameter</button>
          <button v-for="p in suggestions(action)" :key="p.key" @click="action.actionParameters.push({key:p.key, value:''})">+ {{ p.key }}</button>
        </div>
      </details>
    </div>
    <div class="line tools">
      <NButton size="small" @click="addAction('pick')">+ Pick</NButton>
      <NButton size="small" @click="addAction('drop')">+ Drop</NButton>
      <NButton size="small" title="Drop, then pick at this stop" @click="addAction('drop'); addAction('pick')">+ Exchange</NButton>
      <NButton size="small" @click="addAction()">+ Add action</NButton>
    </div>
  </div>
</template>

<style scoped>
.action { margin-bottom: 10px; padding: 10px; background: var(--ui-canvas); border: 1px solid var(--ui-border); border-radius: 4px; }
.line, .params { display: flex; align-items: center; gap: 7px; }
.tools { flex-wrap: wrap; }
.advanced { margin-top: 6px; font-size: 12px; }
summary { cursor: pointer; color: var(--ui-muted); }
.line + .line, .params { margin-top: 8px; }
.params { flex-wrap: wrap; gap: 6px 12px; }
.params button { font-size: 12px; cursor: pointer; color: var(--ui-link); }
.line :deep(.n-auto-complete), .line :deep(.n-input) { min-width: 0; }
</style>
