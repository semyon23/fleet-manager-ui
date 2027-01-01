<script setup>
import { computed } from 'vue'
import { NButton, NModal } from 'naive-ui'
import { issueCounts, mapChanges } from '../../lib/editor/changes'
import { hasRequirements } from '../../lib/stationRequirements'

const props = defineProps({ base: Object, map: Object, issues: Array, ruleWarnings: Array })
defineEmits(['cancel', 'confirm', 'inspect'])
const diff = computed(() => mapChanges(props.base, props.map))
const errors = computed(() => props.issues.filter(i => i.error).length)
</script>

<template>
  <NModal show preset="card" title="Review changes" style="width:min(510px,calc(100vw - 24px))"
    @update:show="v => !v && $emit('cancel')">
    <div class="grid gap-3 text-sm">
      <div class="break-words">{{ map.name }} · v{{ map.version }} → v{{ map.version + 1 }}</div>
      <p v-if="map.waypoints.some(p => p.compassNode)" class="text-amber-600">Traffic rules not verified by Control</p>
      <p v-if="hasRequirements(map)" class="text-amber-600">Control has not confirmed enforcement of station requirements.</p>
      <p v-for="warning in ruleWarnings" :key="warning" class="text-amber-600 break-words">{{ warning }}</p>
      <table>
        <thead><tr><th>Network</th><th>Added</th><th>Changed</th><th>Removed</th></tr></thead>
        <tbody>
          <tr v-for="row in diff.rows" :key="row.label">
            <td>{{ row.label }}</td>
            <td v-for="key in ['added','changed','removed']" :key="key" :class="{ muted: !row[key] }">{{ row[key] }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="diff.fields.length">Other changes · {{ diff.fields.join(', ') }}</p>
      <p v-if="!diff.changed" class="muted">No changes. Saving will create a new version.</p>
      <p v-if="diff.changed && map.assignedRobots.length" class="text-amber-600 break-words">
        Check the routes of assigned robots · {{ map.assignedRobots.join(', ') }}
      </p>
      <div v-if="issues.length" class="rounded bg-(--ui-raised) p-3">
        <button class="text-(--ui-link) hover:underline" @click="$emit('inspect')">
          {{ issueCounts(errors, issues.length) }} · Inspect network
        </button>
        <p v-for="(item, i) of issues.slice(0, 3)" :key="i" class="mt-1 break-words text-xs">{{ item.message }}</p>
      </div>
      <div class="flex justify-end gap-2">
        <NButton @click="$emit('cancel')">Cancel</NButton>
        <NButton type="primary" :disabled="errors > 0" @click="$emit('confirm')">Confirm save</NButton>
      </div>
    </div>
  </NModal>
</template>

<style scoped>
table { width:100%; font-size:13px; font-variant-numeric:tabular-nums }
td,th { text-align:right; padding:7px 3px; border-bottom:1px solid var(--ui-border) }
th { font-weight:500; color:var(--ui-muted) }
td:first-child,th:first-child { text-align:left }
.muted { color:var(--ui-muted) }
@media(max-width:440px) { table { font-size:11px } }
</style>
