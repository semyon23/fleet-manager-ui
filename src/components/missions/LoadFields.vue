<script setup>
import { NAutoComplete, NInput } from 'naive-ui'
import { loadParam, setLoadParam } from '../../lib/missionLoads'

const props = defineProps({ action: Object, row: Object })
const dimensions = { lengthM: 'Length', widthM: 'Width', heightM: 'Height' }
const valueOf = key => String(loadParam(props.action, key)?.value ?? '')

function setField(key, value) {
  const rules = props.action.loadRequirements ??= {}
  if (Object.hasOwn(dimensions, key)) {
    rules.dimensions ??= {}
    rules.dimensions[key] = value
  } else rules[key] = value
}
</script>

<template>
  <div class="load">
    <label class="id">Load ID
      <NAutoComplete v-if="row.choices?.length" :value="valueOf('loadId')" size="small"
                     :options="row.choices.filter(id => id.includes(valueOf('loadId')))" :get-show="() => true"
                     :placeholder="row.exchange ? 'Required load ID' : 'Optional load ID'" @update:value="v => setLoadParam(action, 'loadId', v)" />
      <NInput v-else size="small" :placeholder="row.exchange ? 'Required load ID' : 'Optional load ID'" :value="valueOf('loadId')"
              @update:value="v => setLoadParam(action, 'loadId', v)" />
    </label>
    <small v-if="row.source">From Pick · step {{ row.source.step + 1 }} · Details follow the load ID</small>
    <small v-else-if="row.kind === 'drop'">For a load already on board, enter its ID.</small>
    <details>
      <summary>Load details <span v-if="valueOf('loadType')">· {{ valueOf('loadType') }}</span>
        <span v-if="action.loadRequirements?.massKg != null && action.loadRequirements.massKg !== ''">
          · {{ action.loadRequirements.massKg }} kg
        </span>
      </summary>
      <div class="grid">
        <label>Load type
          <NInput size="small" placeholder="Optional type" :value="valueOf('loadType')"
                  @update:value="v => setLoadParam(action, 'loadType', v)" />
        </label>
        <label>Mass (kg)
          <NInput size="small" placeholder="Optional" :input-props="{ inputmode: 'decimal' }"
                  :value="String(action.loadRequirements?.massKg ?? '')" @update:value="v => setField('massKg', v)" />
        </label>
        <label>Load position
          <NInput size="small" placeholder="Automatic" :value="action.loadRequirements?.position || ''"
                  @update:value="v => setField('position', v)" />
        </label>
        <label v-for="(label, key) in dimensions" :key="key">{{ label }} (m)
          <NInput size="small" placeholder="—" :input-props="{ inputmode: 'decimal' }"
                  :value="String(action.loadRequirements?.dimensions?.[key] ?? '')" @update:value="v => setField(key, v)" />
        </label>
      </div>
      <small v-if="!String(action.loadRequirements?.massKg ?? '').trim() && row.source?.action.loadRequirements?.massKg == null">Mass not checked</small>
    </details>
  </div>
</template>

<style scoped>
.load { margin-top: 8px; font-size: 12px; }
.id { display: grid; align-items: center; grid-template-columns: auto minmax(0, 1fr); gap: 8px; }
.grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-top: 6px; }
.grid label { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3px; }
small { display: block; margin-top: 4px; color: var(--ui-muted); font-size: 12px; }
summary { margin-top: 6px; color: var(--ui-link); cursor: pointer; }
@media (max-width: 430px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
