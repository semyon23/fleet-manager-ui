<script setup>
import { NAutoComplete, NButton, NInput, NSelect } from 'naive-ui'
import { actionsForScope, BLOCKING_TYPES, BLOCKING_HINTS, predefinedAction, formatParamValue, parseParamValue } from '../../lib/vda5050'

const actions = defineModel({ type: Array, required: true })
defineProps({ errors: Object, path: String })
const types = actionsForScope('node').map(a => a.type)
const blocking = BLOCKING_TYPES.map(value => ({ value, label: value }))
const handlesLoad = action => ['pick', 'drop'].includes(action.actionType)
const loadId = action => action.actionParameters.find(p => p.key === 'loadId')
function suggestions(action) {
  const keys = new Set(action.actionParameters.map(p => p.key))
  if (handlesLoad(action)) keys.add('loadId')
  return predefinedAction(action.actionType)?.params?.filter(p => !keys.has(p.key)) || []
}
function addAction(actionType = '') {
  actions.value.push({ actionType, blockingType: 'HARD', actionParameters: [] })
}
function setLoadId(action, value) {
  const params = action.actionParameters
  const index = params.findIndex(p => p.key === 'loadId')
  if (!value && index >= 0) params.splice(index, 1)
  else if (index >= 0) params[index] = { key: 'loadId', value }
  else if (value) params.push({ key: 'loadId', value })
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
    <div v-for="(action, j) in actions" :key="j" class="action">
      <div class="line">
        <NAutoComplete v-model:value="action.actionType" :options="types.filter(t => t.toLowerCase().includes(action.actionType.toLowerCase()))"
                       :get-show="() => true" placeholder="Action type" size="small" />
        <NSelect v-model:value="action.blockingType" :options="blocking" :title="BLOCKING_HINTS[action.blockingType]" size="small" style="width:118px; flex:none" />
        <NButton size="small" aria-label="Remove action" @click="actions.splice(j, 1)">×</NButton>
      </div>
      <p v-if="errors[path + '.actions[' + j + '].actionType']" role="alert">{{ errors[path + '.actions[' + j + '].actionType'] }}</p>
      <label v-if="handlesLoad(action)" class="line">
        Load ID
        <NInput size="small" placeholder="Optional load ID" style="flex:1"
                :value="String(loadId(action)?.value ?? '')"
                @update:value="v => setLoadId(action, v)" />
      </label>
      <div v-for="(param,k) in action.actionParameters" :key="k" class="line" v-show="!handlesLoad(action) || param !== loadId(action)">
        <NInput v-model:value="param.key" placeholder="Key" size="small" style="flex:1" />
        <NInput :value="param.text ?? (paramType(action, param) === 'string' ? String(param.value ?? '') : formatParamValue(param.value))"
                placeholder="Value" size="small" style="flex:2" @update:value="v => setValue(action, param, v)" />
        <NButton size="small" aria-label="Remove parameter" @click="action.actionParameters.splice(k, 1)">×</NButton>
      </div>
      <div class="params">
        <button @click="action.actionParameters.push({key:'', value:''})">+ Parameter</button>
        <button v-for="p in suggestions(action)" :key="p.key" @click="action.actionParameters.push({key:p.key, value:''})">+ {{ p.key }}</button>
      </div>
    </div>
    <div class="line">
      <NButton size="small" @click="addAction('pick')">+ Pick</NButton>
      <NButton size="small" @click="addAction('drop')">+ Drop</NButton>
      <NButton size="small" @click="addAction()">+ Add action</NButton>
    </div>
  </div>
</template>

<style scoped>
.action { margin-bottom: 10px; padding: 10px; background: var(--ui-canvas); border: 1px solid var(--ui-border); border-radius: 4px; }
.line, .params { display: flex; align-items: center; gap: 7px; }
.line + .line, .params { margin-top: 8px; }
.params { flex-wrap: wrap; gap: 6px 12px; }
.params button { font-size: 12px; cursor: pointer; color: var(--ui-link); }
.line :deep(.n-auto-complete), .line :deep(.n-input) { min-width: 0; }
</style>
