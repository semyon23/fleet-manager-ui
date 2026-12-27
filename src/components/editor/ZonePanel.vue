<script setup>
import { computed } from 'vue'
import { NInput, NInputNumber } from 'naive-ui'
import ZoneDimensions from './ZoneDimensions.vue'
import ZonePalette from './ZonePalette.vue'
import ZoneRules from './ZoneRules.vue'
import {
  ZONE_TYPE_FIELDS, zoneTypeMeta, zoneDefaults,
} from '../../lib/vda5050'
import { pixelToWorld, worldToPixel } from '../../lib/nav2meta'
import { signedArea, isSimplePolygon } from '../../lib/geometry'

const props = defineProps({
  zone: { type: Object, required: true },
  map: { type: Object, required: true },
})
const verticesMode = defineModel('vertices',{type:Boolean})
const emit = defineEmits(['update', 'delete'])

const meta = computed(() => zoneTypeMeta(props.zone.type))

function update(patch) {
  const next = { ...props.zone, ...patch }
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
  emit('update', next)
}

// Смена типа: убираем поля старого типа, ставим значения по умолчанию нового
function setType(type) {
  if (type === props.zone.type) return
  const next = { ...props.zone, type }
  for (const f of ZONE_TYPE_FIELDS) delete next[f]
  emit('update', { ...next, ...zoneDefaults(type) })
}

const verticesWorld = computed(() =>
  (props.zone.vertices || []).map((p) => pixelToWorld(props.map.meta, p.u, p.v, props.map.height))
)

const areaM2 = computed(() => Math.abs(signedArea(verticesWorld.value)))
const isValidShape = computed(() => isSimplePolygon((props.zone.vertices || []).map((p) => ({ x: p.u, y: p.v }))))

function setVertex(idx, axis, value) {
  if (value === null || !Number.isFinite(value)) return
  const w = { ...verticesWorld.value[idx], [axis]: value }
  const { u, v } = worldToPixel(props.map.meta, w.x, w.y, props.map.height)
  update({ vertices: props.zone.vertices.map((p, i) => (i === idx ? { ...p, u, v } : p)) })
}

function removeVertex(idx) {
  if (props.zone.vertices.length <= 3) return
  update({ vertices: props.zone.vertices.filter((_, i) => i !== idx) })
}

</script>

<template>
  <div>
    <h3 class="mb-3 flex items-center gap-2 text-base font-semibold">
      <span class="inline-block h-3 w-3 rounded-sm" :style="{ background: meta.color }"></span>
      Edit Zone · {{ zone.id }}
    </h3>
    <div class="flex flex-col gap-3">
      <label class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
        Name
        <NInput :value="zone.name || ''" size="small" placeholder="e.g. Loading dock" @update:value="(v) => update({ name: v })" />
      </label>

      <details>
        <summary>Type · {{ meta.label }}</summary>
        <div class="studio-form"><ZonePalette :model-value="zone.type" @update:model-value="setType"/></div>
      </details>
      <ZoneRules :zone="zone" @change="update"/>
      <ZoneDimensions :map="map" :zone="zone" @update="emit('update',$event)"/>
      <div class="studio-form">
        <div class="studio-pair">
          <button :aria-pressed="!verticesMode" @click="verticesMode=false">Resize</button>
          <button :aria-pressed="verticesMode" @click="verticesMode=true">Edit vertices</button>
        </div>
      </div>
      <!-- Геометрия -->
      <div>
        <div class="mb-1 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span>Vertices ({{ zone.vertices.length }})</span>
          <span class="font-mono text-[10px]" :class="isValidShape ? 'text-(color:--ui-muted)' : 'text-red-600'">
            {{ isValidShape ? `${areaM2.toFixed(2)} m²` : 'edges intersect' }}
          </span>
        </div>
        <div v-if="verticesMode" class="max-h-48 space-y-1 overflow-y-auto">
          <div v-for="(p, i) in verticesWorld" :key="i" class="flex items-center gap-1">
            <span class="w-4 text-right font-mono text-[10px] text-(color:--ui-muted)">{{ i + 1 }}</span>
            <NInputNumber :value="Number(p.x.toFixed(3))" size="tiny" :step="0.1" :show-button="false" style="flex: 1"
                          @update:value="(v) => setVertex(i, 'x', v)">
              <template #prefix><span class="text-[10px] text-(color:--ui-muted)">x</span></template>
            </NInputNumber>
            <NInputNumber :value="Number(p.y.toFixed(3))" size="tiny" :step="0.1" :show-button="false" style="flex: 1"
                          @update:value="(v) => setVertex(i, 'y', v)">
              <template #prefix><span class="text-[10px] text-(color:--ui-muted)">y</span></template>
            </NInputNumber>
            <button
              class="rounded px-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-30"
              :disabled="zone.vertices.length <= 3"
              title="Remove vertex"
              @click="removeVertex(i)"
            >×</button>
          </div>
        </div>
        <p v-if="verticesMode" class="mt-1 text-[10px] text-(color:--ui-muted)">Drag corners on the map. Click a midpoint to add a corner.</p>
      </div>

      <div class="mt-2 flex gap-2">
        <button class="rounded border border-red-300 dark:border-red-800 px-3 py-2 text-sm text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40" @click="emit('delete')">Delete</button>
      </div>
    </div>
  </div>
</template>
