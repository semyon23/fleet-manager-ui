<script setup>
import { computed, ref } from 'vue'
import { NButton, NInput, NModal, useMessage } from 'naive-ui'
import { useMapsStore } from '../../stores/maps'
import { useRiskyAction } from '../../composables/useRiskyAction'
import { publicationIssues } from '../../lib/nodeTraffic'
import { hasRequirements } from '../../lib/stationRequirements'
import { downloadMap } from '../../storage/mapDownload'
import { copyPayload, suggestId } from '../../lib/mapFiles'

const props = defineProps({ source: { type: Object, required: true }, title: String, importing: Boolean })
const emit = defineEmits(['close', 'created'])
const store = useMapsStore()
const risky = useRiskyAction()
const msg = useMessage()
const canReuseId = props.importing && !store.saved(props.source.id)
const name = ref(canReuseId ? props.source.name : props.source.name + ' · Copy')
const id = ref(canReuseId ? props.source.id : suggestId(props.source.id, store.maps))
const problems = computed(() => publicationIssues(props.source).filter(i => i.error))
const busy = ref(false)
const error = ref('')

async function create() {
  if (busy.value || problems.value.length) return
  error.value = ''
  busy.value = true
  try {
    const source = props.source
    const payload = copyPayload(source, name.value, id.value)
    if (store.saved(payload.id) || (!canReuseId && payload.id === props.source.id)) {
      throw new Error('This map ID is already in use. Choose another ID.')
    }
    const result = await risky(force => store.create(payload, { force }), {
      title: 'Check the new network', positiveText: 'Create anyway',
    })
    if (!result) return
    msg.success('Created ' + result.name)
    emit('created', result, source)
  } catch (e) {
    error.value = e.details?.errors?.join(' · ') || e.message
  } finally { busy.value = false }
}
</script>

<template>
  <NModal show preset="card" :title="title" style="width:min(460px,calc(100vw - 24px))"
    :closable="!busy" :mask-closable="!busy" :close-on-esc="!busy" @update:show="v => !v && emit('close')">
    <form class="grid gap-4" @submit.prevent="create">
      <div class="rounded bg-(--ui-raised) p-3 text-sm break-words">
        {{ source.name }} · v{{ source.version }}{{ source.dirty ? ' · Local draft' : '' }}
        <div class="mt-1 text-xs text-(--ui-muted)">
          Points {{ source.waypoints.length }} · Roads {{ source.edges.length }} ·
          Stations {{ source.stations.length }} · Zones {{ source.zones.length }}
        </div>
      </div>
      <div v-if="problems.length" role="alert" class="grid gap-2">
        <p>Resolve map rule errors before publishing.</p>
        <div class="max-h-40 overflow-auto"><p v-for="issue in problems" :key="issue.message">{{ issue.message }}</p></div>
        <NButton @click="downloadMap(source)">Export COMPASS JSON</NButton>
      </div>
      <p v-else-if="source.waypoints.some(p => p.compassNode)" class="text-amber-600">Traffic rules not verified by Control</p>
      <p v-if="hasRequirements(source)" class="text-amber-600">Control has not confirmed enforcement of station requirements.</p>
      <label>Map name<NInput v-model:value="name" :disabled="busy" class="mt-1" /></label>
      <label>Map ID<NInput v-model:value="id" :disabled="busy" class="mt-1" /></label>
      <p class="text-sm text-(--ui-muted)">Creates a separate map. Robots will not be assigned.</p>
      <p v-if="error" role="alert" class="text-sm text-red-500">{{ error }}</p>
      <div class="flex justify-end gap-2">
        <NButton :disabled="busy" @click="emit('close')">Cancel</NButton>
        <NButton attr-type="submit" :disabled="!!problems.length" type="primary" :loading="busy">Create &amp; open</NButton>
      </div>
    </form>
  </NModal>
</template>
