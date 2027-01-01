<script setup>
import { computed, ref, shallowRef, h, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import {
  NCard,
  NDropdown,
  NDataTable,
  NButton,
  NModal,
  NInput,
  NUpload,
  NTag,
  useMessage,
} from 'naive-ui'
import MapThumbnail from '../components/maps/MapThumbnail.vue'
import MapCopyDialog from '../components/maps/MapCopyDialog.vue'
import { hasLocalDraft } from '../storage/mapDrafts'
import { downloadMap } from '../storage/mapDownload'
import { MAP_ID_RE, readMapFile } from '../lib/mapFiles'
import { formatEventTime } from '../lib/journal'
import { useBackendHealth } from '../composables/useBackendHealth'
import { useRiskyAction } from '../composables/useRiskyAction'
import { useRobotsStore } from '../stores/robots'
import { robotsByMap } from '../lib/robotMaps'
import { useMapsStore } from '../stores/maps'
import { parsePGM, pgmToDataURL } from '../lib/pgm'
import { parseNav2Meta } from '../lib/nav2meta'
import * as api from '../api'

const store = useMapsStore()
const fleet = useRobotsStore()
const { robotMapAssignment } = useBackendHealth()
const assigned = computed(() => robotsByMap(fleet.robots))
const router = useRouter()
const msg = useMessage()
const confirmMapWarning = useRiskyAction()

const showModal = ref(false)
const mapName = ref('')
const mapId = ref('')   // VDA mapId роботов; пусто — сгенерирует fms

const pgmFile = ref(null)
const yamlFile = ref(null)
const busy = ref(false)

function errorText(e) {
  return e instanceof api.ApiError ? `${e.code} — ${e.message}` : (e.message || String(e))
}

const loading = ref(false)
const loadError = ref('')
async function refresh() {
  if (loading.value) return
  loading.value = true
  try {
    await store.load()
    loadError.value = ''
  } catch (e) {
    loadError.value = errorText(e)
  } finally {
    loading.value = false
  }
}
onMounted(refresh)

// Новая карта — сразу в fms (в mock-режиме — в localStorage браузера)
async function createMap(payload) {
  const id = mapId.value.trim()
  if (id && !MAP_ID_RE.test(id)) throw new Error('Map ID: 1-64 letters, digits, - or _')
  const document = { ...payload, ...(id ? { id } : {}) }
  return confirmMapWarning(force => store.create(document, { force }), {
    title: 'Review map warnings', positiveText: 'Create anyway',
  })
}

const BASE = import.meta.env.BASE_URL
const SAMPLES = [
  { name: 'Warehouse 25×20 m', pgm: `${BASE}samples/warehouse.pgm`, yaml: `${BASE}samples/warehouse.yaml`, key: 'warehouse' },
  { name: 'Workshop 10×10 m', pgm: `${BASE}samples/workshop.pgm`, yaml: `${BASE}samples/workshop.yaml`, key: 'workshop' },
  // Как карта от slam_toolbox: стены, стеллажи, колонны, доки, офис, зарядки; места на 10 роботов
  { name: 'Warehouse 60×40 m (10 robots)', pgm: `${BASE}samples/warehouse-large.pgm`, yaml: `${BASE}samples/warehouse-large.yaml`, key: 'warehouse-large' },
]

async function loadSample(sample) {
  if (busy.value) return
  busy.value = true
  try {
    const [pgmRes, yamlRes] = await Promise.all([fetch(sample.pgm), fetch(sample.yaml)])
    if (!pgmRes.ok || !yamlRes.ok) throw new Error('Sample not found on server')
    const [buf, text] = await Promise.all([pgmRes.arrayBuffer(), yamlRes.text()])
    const pgm = parsePGM(buf)
    const meta = parseNav2Meta(text)
    const dataUrl = pgmToDataURL(pgm)
    const created = await createMap({
      name: sample.name,
      meta,
      pgmDataUrl: dataUrl,
      width: pgm.width,
      height: pgm.height,
    })
    if (!created) return
    msg.success(`Loaded ${sample.name} (${pgm.width}×${pgm.height}, ${meta.resolution} m/px)`)
    showModal.value = false
    router.push({ name: 'map-editor', params: { id: created.id } })
  } catch (e) {
    msg.error('Failed to load sample: ' + errorText(e))
  } finally {
    busy.value = false
  }
}

function reset() {
  mapName.value = ''
  mapId.value = ''
  pgmFile.value = null
  yamlFile.value = null
}

function onPgmChange({ file }) {
  pgmFile.value = file.file
}
function onYamlChange({ file }) {
  yamlFile.value = file.file
}

async function readAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.readAsArrayBuffer(file)
  })
}
async function readAsText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(r.error)
    r.readAsText(file)
  })
}

async function submit() {
  if (busy.value) return
  if (!mapName.value.trim()) return msg.error('Give the map a name')
  if (!pgmFile.value) return msg.error('Attach a .pgm file')
  if (!yamlFile.value) return msg.error('Attach a .yaml file')

  busy.value = true
  try {
    const [buf, text] = await Promise.all([
      readAsArrayBuffer(pgmFile.value),
      readAsText(yamlFile.value),
    ])
    const pgm = parsePGM(buf)
    const meta = parseNav2Meta(text)
    const dataUrl = pgmToDataURL(pgm)
    const created = await createMap({
      name: mapName.value.trim(),
      meta,
      pgmDataUrl: dataUrl,
      width: pgm.width,
      height: pgm.height,
    })
    if (!created) return
    msg.success(`Map ${created.name} created (${pgm.width}×${pgm.height} px, ${meta.resolution} m/px)`)
    showModal.value = false
    reset()
    router.push({ name: 'map-editor', params: { id: created.id } })
  } catch (e) {
    msg.error('Map not created: ' + errorText(e))
  } finally {
    busy.value = false
  }
}

async function del(row) {
  if (assigned.value.has(row.id)) return msg.warning('Reassign the robots on this map before deleting it.')
  const draft = store.get(row.id)?.dirty || hasLocalDraft(row.id)
  if (!confirm(`Delete "${row.name}"${draft ? ' and its unsaved local draft' : ''}?`)) return
  try {
    await store.remove(row.id, row)
    msg.info('Map deleted')
  } catch (e) {
    const ids = Array.isArray(e.details?.ids) ? ' · ' + e.details.ids.join(', ') : ''
    const message = !e.status || e.status >= 500 ? 'Deletion unconfirmed. Refresh the map list.' : 'Map not deleted'
    msg.error(message + ' · ' + errorText(e) + ids)
    if (!e.status || e.status >= 500 || e.status === 409) void refresh()
  }
}

const copy = shallowRef(null)
const fileInput = ref(null)
const openEditor = row => router.push({ name: 'map-editor', params: { id: row.id } })
async function importFile(event) {
  const file = event.target.files[0]
  event.target.value = ''
  if (!file) return
  try {
    copy.value = { title: 'Import COMPASS map', importing: true, source: readMapFile(await file.text()) }
  } catch (e) { msg.error('Cannot import map · ' + e.message) }
}

async function action(key, row) {
  if (key === 'delete') return del(row)
  try {
    const source = await store.loadFull(row.id)
    if (key === 'duplicate') copy.value = { title: 'Duplicate map', source }
    else downloadMap(source)
  } catch (e) { msg.error(errorText(e)) }
}

const options = [
  { label: 'Duplicate', key: 'duplicate' },
  { label: 'Export COMPASS JSON', key: 'backup' },
  { type: 'divider' },
  { label: 'Delete', key: 'delete' },
]
const columns = [
  { title: 'Network', key: 'network', width: 194,
    render: r => h(MapThumbnail, { key: r.id + ':' + r.version, summary: r }) },
  { title: 'Name / ID', key: 'name', minWidth: 165,
    render: r => h('div', [
      h('button', { class: 'text-left text-(--ui-link) hover:underline', onClick: () => openEditor(r) }, r.name),
      h('div', { class: 'text-xs text-(--ui-muted) font-mono' }, r.id),
    ]) },
  { title: 'Size / Resolution', key: 'size', width: 169,
    render: r => h('div', [
      `${+(r.width * r.meta.resolution).toFixed(3)} × ${+(r.height * r.meta.resolution).toFixed(3)} m`,
      h('div', { class: 'text-xs text-(--ui-muted)' }, `${r.width} × ${r.height} px · ${r.meta.resolution} m/px`),
    ]) },
  { title: 'Version', key: 'version', width: 95,
    render: r => h('div', ['v' + r.version,
      (store.get(r.id)?.dirty || hasLocalDraft(r.id)) ? h('div', { class: 'text-xs text-amber-600' }, 'Local draft') : null]) },
  { title: 'Assigned to', key: 'assigned', minWidth: 140,
    render: r => {
      const ids = assigned.value.get(r.id) || []
      if (robotMapAssignment.value === false && !ids.length && r.assignedRobots?.length) {
        return h('small', { class: 'text-(--ui-muted)' }, 'Map file only · ' + r.assignedRobots.join(', '))
      }
      const note = fleet.lastPollError ? 'Last known assignments' : !fleet.lastPollAt ? 'Loading…' : ''
      return h('div', { class: 'flex flex-wrap gap-1' }, [
        ...ids.map(id => h(NTag, { size: 'tiny' }, { default: () => id })),
        note ? h('small', note) : !ids.length ? '—' : null,
      ])
    } },
  { title: 'Updated', key: 'updatedAt', width: 183,
    render: r => h('span', { class: 'font-mono text-xs text-(--ui-muted)' }, r.updatedAt ? formatEventTime(r.updatedAt) : '—') },
  { title: 'Actions', key: 'actions', width: 117,
    render: r => h('div', { class: 'flex gap-2' }, [
      h(NButton, { size: 'small', onClick: () => openEditor(r) }, { default: () => 'Edit' }),
      h(NDropdown, { trigger: 'click', options, onSelect: k => action(k, r) }, {
        default: () => h(NButton, { size: 'small', 'aria-label': 'Actions for ' + r.name }, { default: () => '•••' }),
      }),
    ]) },
]
</script>

<template>
  <NCard title="Maps" size="small">
    <template #header-extra>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="importFile">
      <div class="flex gap-2">
        <NButton size="small" @click="fileInput.click()">Import JSON</NButton>
        <NButton type="primary" size="small" @click="showModal = true">+ New map</NButton>
      </div>
    </template>

    <p v-if="loadError" role="alert" class="mb-3">
      Maps unavailable. {{ loadError }} {{ store.maps.length ? 'Showing last known maps.' : '' }}
      <NButton size="small" :loading="loading" @click="refresh">Retry</NButton>
    </p>
    <p v-if="!store.maps.length && loading" role="status">Loading maps…</p>
    <div v-else-if="!store.maps.length && !loadError" class="grid place-items-center rounded border-2 border-dashed border-(--ui-border) py-12 text-center">
      <div>
        <div class="text-4xl">✎</div>
        <div class="mt-2 text-sm text-(color:--ui-muted)">No maps yet. Upload a ROS 2 Nav2 map (.pgm + .yaml)…</div>
        <NButton type="primary" class="mt-4" @click="showModal = true">+ Upload first map</NButton>
        <div class="my-4 text-xs uppercase tracking-wider text-(color:--ui-muted)">or try a sample</div>
        <div class="flex flex-wrap justify-center gap-2">
          <NButton
            v-for="s in SAMPLES"
            :key="s.key"
            size="small"
            ghost
            :disabled="busy"
            @click="loadSample(s)"
          >
            {{ s.name }}
          </NButton>
        </div>
      </div>
    </div>
    <NDataTable v-if="store.maps.length" size="small" :scroll-x="1063" :row-key="r => r.id" :columns="columns" :data="store.maps" :bordered="false" />

    <MapCopyDialog v-if="copy" v-bind="copy" @close="copy=null" @created="openEditor" />
    <NModal
      v-model:show="showModal"
      :closable="!busy" :mask-closable="!busy" :close-on-esc="!busy"
      preset="card"
      title="New map"
      style="width: min(520px, calc(100vw - 24px))"
      :bordered="false"
      :segmented="{ content: 'soft' }"
    >
      <div class="flex flex-col gap-4">
        <div class="rounded bg-(--ui-raised) p-3">
          <div class="text-xs uppercase tracking-wider text-(color:--ui-text)">Quick start — try a sample</div>
          <div class="mt-2 flex flex-wrap gap-2">
            <NButton
              v-for="s in SAMPLES"
              :key="s.key"
              size="tiny"
              type="primary"
              ghost
              :disabled="busy"
              @click="loadSample(s)"
            >
              {{ s.name }}
            </NButton>
          </div>
        </div>

        <div class="flex items-center gap-3 text-xs text-(color:--ui-muted)">
          <div class="h-px flex-1 bg-(--ui-border)" />
          OR UPLOAD YOUR OWN
          <div class="h-px flex-1 bg-(--ui-border)" />
        </div>

        <label class="text-sm text-(color:--ui-muted)">
          Map name
          <NInput v-model:value="mapName" placeholder="Warehouse — Floor 1" class="mt-1" />
        </label>

        <label class="text-sm text-(color:--ui-muted)">
          Map ID <span class="text-xs text-(color:--ui-muted)">(optional)</span>
          <NInput v-model:value="mapId" placeholder="map_1" class="mt-1" />
          <span class="mt-1 block text-xs text-(color:--ui-muted)">
            The mapId robots use for this map (map_id in the robot settings). Empty — fms generates one.
          </span>
        </label>

        <label class="text-sm text-(color:--ui-muted)">
          Map image (.pgm)
          <NUpload
            :max="1"
            accept=".pgm"
            :default-upload="false"
            :show-file-list="!!pgmFile"
            @change="onPgmChange"
            class="mt-1"
          >
            <NButton dashed block>{{ pgmFile ? pgmFile.name : 'Select .pgm file' }}</NButton>
          </NUpload>
        </label>

        <label class="text-sm text-(color:--ui-muted)">
          Map metadata (.yaml)
          <NUpload
            :max="1"
            accept=".yaml,.yml"
            :default-upload="false"
            :show-file-list="!!yamlFile"
            @change="onYamlChange"
            class="mt-1"
          >
            <NButton dashed block>{{ yamlFile ? yamlFile.name : 'Select .yaml file' }}</NButton>
          </NUpload>
        </label>

        <div class="rounded bg-(--ui-canvas) p-3 text-xs text-(color:--ui-muted)">
          Files are parsed in the browser; the map is saved in fms (in mock mode — in this browser).
          Map ID also applies to the samples above.
        </div>
      </div>
      <template #footer>
        <div class="flex flex-wrap justify-end gap-2">
          <NButton :disabled="busy" @click="showModal = false">Cancel</NButton>
          <NButton type="primary" :loading="busy" @click="submit">Create & open editor</NButton>
        </div>
      </template>
    </NModal>
  </NCard>
</template>
