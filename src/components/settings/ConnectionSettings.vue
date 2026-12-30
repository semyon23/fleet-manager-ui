<script setup>
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import { NButton, NInput, NSelect, NSwitch } from 'naive-ui'
import { checkServer, connections, deployment, endpoint, managedConnections, saveConnections, splitEndpoint } from '../../lib/connections'
import { checkBroker } from '../../api/mqttCheck'

const services = [
  { key: 'server', label: 'FMS Server', protocols: ['http', 'https'] },
  { key: 'broker', label: 'MQTT Broker', protocols: ['ws', 'wss'] },
]
function form(values) {
  return {
    server: splitEndpoint(values.apiBaseUrl), broker: splitEndpoint(values.mqttUrl, true),
    enabled: !!values.mqttUrl, demo: values.useMocks,
  }
}
const draft = ref(form(connections()))
const managed = managedConnections()
const results = ref({})
const error = ref('')
const checking = computed(() => !!results.value.server?.busy || !!results.value.broker?.busy)
let controller
watch(draft, () => { error.value = ''; results.value = {} }, { deep: true })
onBeforeUnmount(() => controller?.abort())

function address(key) {
  return endpoint(draft.value[key], key === 'broker')
}

async function test(key) {
  const request = new AbortController()
  controller?.abort()
  controller = request
  const timer = setTimeout(() => request.abort(), 5000)
  results.value = { ...results.value, [key]: { busy: true, text: 'Checking…' } }
  try {
    const url = address(key)
    const start = performance.now()
    const status = key === 'server' ? await checkServer(url, request.signal) : await checkBroker(url, request.signal)
    const label = status === 'DEGRADED' ? 'Degraded' : 'Connected'
    results.value[key] = { warn: status === 'DEGRADED', text: label + ' · ' + Math.round(performance.now() - start) + ' ms' }
  } catch (e) {
    results.value[key] = { warn: true, text: request.signal.aborted ? 'Timed out.' : e.message }
  } finally {
    clearTimeout(timer)
    controller = null
  }
}

function apply() {
  let field = 'FMS Server'
  try {
    const apiBaseUrl = address('server')
    field = 'MQTT Broker'
    const mqttUrl = draft.value.enabled ? address('broker') : ''
    field = 'Browser storage'
    saveConnections({ apiBaseUrl, mqttUrl, useMocks: draft.value.demo })
    window.location.reload()
  } catch (e) {
    error.value = field + ' · ' + e.message
  }
}
</script>

<template>
  <div class="connection">
    <p v-if="managed">The deployment manages FMS Server and MQTT connections.</p>
    <fieldset :disabled="checking || managed">
      <section v-for="s in services" :key="s.key" class="setting-block">
        <div class="setting-line">
          <h3>{{ s.label }}</h3>
          <NSwitch v-if="s.key === 'broker'" v-model:value="draft.enabled" :disabled="managed" size="small" aria-label="Enable MQTT" />
        </div>
        <template v-if="s.key === 'server' || draft.enabled">
          <div class="address">
            <label>Protocol
              <NSelect v-model:value="draft[s.key].protocol" size="small" :aria-label="s.label + ' protocol'"
                       :disabled="checking || managed"
                       :options="s.protocols.map(value => ({ value, label: value.toUpperCase() }))" />
            </label>
            <label v-for="field in ['host', 'port', 'path']" :key="field">
              {{ { host: 'Address', port: 'Port', path: 'Path' }[field] }}
              <NInput v-model:value="draft[s.key][field]" size="small" :disabled="managed" :placeholder="field === 'host' ? 'Host or IP address' : ''"
                      :input-props="{ 'aria-label': s.label + ' ' + field }" />
            </label>
          </div>
          <div v-if="!managed" class="check">
            <NButton size="small" :aria-label="'Test connection to ' + s.label" :loading="results[s.key]?.busy" @click="test(s.key)">Test connection</NButton>
            <span role="status" :class="{ warning: results[s.key]?.warn }">{{ results[s.key]?.text }}</span>
          </div>
        </template>
        <p v-if="s.key === 'broker'">{{ draft.enabled ? 'Use the WebSocket listener. Saved credentials apply only to the configured broker.' : 'Live Map uses positions reported by FMS Server.' }}</p>
      </section>
      <section v-if="!managed" class="setting-block setting-line">
        <div><h3>Demo mode</h3><p>Use local data. Connection tests still contact the specified endpoints.</p></div>
        <NSwitch v-model:value="draft.demo" aria-label="Demo mode" size="small" />
      </section>
      <p v-if="error" role="alert" class="warning">{{ error }}</p>
      <p v-if="!managed">Apply saves these settings in this browser and reloads the page.</p>
      <div v-if="!managed" class="settings-actions">
        <NButton size="small" @click="draft = form(deployment())">Restore defaults</NButton>
        <NButton size="small" @click="draft = form(connections())">Cancel</NButton>
        <NButton type="primary" size="small" @click="apply">Apply</NButton>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
fieldset { min-width: 0; }
fieldset:disabled { pointer-events: none; }
.address { display: grid; grid-template-columns: 102px 2fr 84px 1fr; gap: 12px; margin: 14px 0; }
label { min-width: 0; display: grid; gap: 5px; font-size: 12px; color: var(--ui-muted); }
.check { display: flex; align-items: center; gap: 12px; color: var(--ui-link); font-size: 12px; }
.connection .warning { color: color-mix(in srgb, #f39836 70%, var(--ui-text)); }
@media (max-width: 820px) { .address { grid-template-columns: 96px minmax(0,1fr); } }
</style>
