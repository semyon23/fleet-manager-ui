<script setup>
import { computed } from 'vue'
import { NInputNumber } from 'naive-ui'
import ActionListEditor from './ActionListEditor.vue'
import { ZONE_RELEASE_LOSS, DIRECTED_LIMITATIONS, BIDIRECTED_LIMITATIONS } from '../../lib/vda5050'
import { radToDeg, degToRad, normalizeAngle } from '../../lib/geometry'

const props = defineProps({ zone: { type: Object, required: true } })
const emit = defineEmits(['change'])
const update = patch => emit('change', patch)

const LIMITATION_HINTS = {
  SOFT: 'May deviate, but should avoid it',
  RESTRICTED: 'May deviate to avoid obstacles, never the opposite way',
  STRICT: 'Keep the direction as precisely as possible',
}
const RELEASE_LOSS_HINTS = {
  STOP: 'Stop and report an error',
  CONTINUE: 'Keep driving along the path',
  EVACUATE: 'Leave the zone',
}

const directionDeg = computed(() => (Number.isFinite(props.zone.direction) ? Number(radToDeg(props.zone.direction).toFixed(1)) : 0))
function setDirectionDeg(deg) {
  if (deg === null) return
  update({ direction: normalizeAngle(degToRad(deg)) })
}
</script>

<template>
  <!-- Параметры по типу -->
  <label v-if="zone.type === 'SPEED_LIMIT'" class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
    Maximum speed (m/s)
    <NInputNumber :value="zone.maximumSpeed" size="small" :min="0" :step="0.1" @update:value="(v) => update({ maximumSpeed: v ?? undefined })" />
  </label>

  <div v-if="zone.type === 'RELEASE'" class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
    If access is revoked while inside
    <div class="flex gap-1">
      <button
        v-for="b in ZONE_RELEASE_LOSS"
        :key="b"
        :class="['flex-1 rounded border px-2 py-1 text-[11px]', zone.releaseLossBehavior === b ? 'border-(--ui-primary) bg-(--ui-primary) text-(color:--ui-on-primary)' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800']"
        :title="RELEASE_LOSS_HINTS[b]"
        @click="update({ releaseLossBehavior: b })"
      >{{ b.charAt(0) + b.slice(1).toLowerCase() }}</button>
    </div>
    <span class="text-[11px] text-(color:--ui-muted)">{{ RELEASE_LOSS_HINTS[zone.releaseLossBehavior] }}</span>
  </div>

  <label v-if="zone.type === 'PRIORITY'" class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
    Preference (0 — none, 1 — maximum)
    <NInputNumber :value="zone.priorityFactor" size="small" :min="0" :max="1" :step="0.1" @update:value="(v) => update({ priorityFactor: v ?? undefined })" />
  </label>
  <label v-if="zone.type === 'PENALTY'" class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
    Penalty (0 — none, 1 — use only if no other way)
    <NInputNumber :value="zone.penaltyFactor" size="small" :min="0" :max="1" :step="0.1" @update:value="(v) => update({ penaltyFactor: v ?? undefined })" />
  </label>

  <template v-if="zone.type === 'DIRECTED' || zone.type === 'BIDIRECTED'">
    <div class="flex items-end gap-3">
      <label class="flex flex-1 flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
        Direction (°, 0 = +X, counter-clockwise)
        <NInputNumber :value="directionDeg" size="small" :step="15" @update:value="setDirectionDeg" />
      </label>
      <svg viewBox="-20 -20 40 40" width="40" height="40" class="shrink-0 rounded border border-slate-200 dark:border-slate-700">
        <g :transform="`rotate(${-directionDeg})`" :stroke="meta.color" :fill="meta.color">
          <line x1="-14" y1="0" x2="12" y2="0" stroke-width="2.5" />
          <path d="M 14 0 L 6 -5 L 6 5 Z" stroke="none" />
          <path v-if="zone.type === 'BIDIRECTED'" d="M -14 0 L -6 -5 L -6 5 Z" stroke="none" />
        </g>
      </svg>
    </div>
    <div class="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
      Limitation
      <div class="flex gap-1">
        <button
          v-for="l in (zone.type === 'DIRECTED' ? DIRECTED_LIMITATIONS : BIDIRECTED_LIMITATIONS)"
          :key="l"
          :class="['flex-1 rounded border px-2 py-1 text-[11px]',
                   (zone.type === 'DIRECTED' ? zone.directedLimitation : zone.bidirectedLimitation) === l
                     ? 'border-(--ui-primary) bg-(--ui-primary) text-(color:--ui-on-primary)' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800']"
          :title="LIMITATION_HINTS[l]"
          @click="update(zone.type === 'DIRECTED' ? { directedLimitation: l } : { bidirectedLimitation: l })"
        >{{ l.charAt(0) + l.slice(1).toLowerCase() }}</button>
      </div>
      <span class="text-[11px] text-(color:--ui-muted)">
        {{ LIMITATION_HINTS[zone.type === 'DIRECTED' ? zone.directedLimitation : zone.bidirectedLimitation] }}
      </span>
    </div>
  </template>

  <template v-if="zone.type === 'ACTION'">
    <ActionListEditor
      scope="zone" :with-id="false" title="On entry"
      :actions="zone.entryActions || []" @update:actions="(v) => update({ entryActions: v })"
    />
    <ActionListEditor
      scope="zone" :with-id="false" title="While inside"
      :actions="zone.duringActions || []" @update:actions="(v) => update({ duringActions: v })"
    />
    <ActionListEditor
      scope="zone" :with-id="false" title="On exit"
      :actions="zone.exitActions || []" @update:actions="(v) => update({ exitActions: v })"
    />
  </template>
</template>
