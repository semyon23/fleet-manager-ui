<script setup>
import { computed, ref, watch } from 'vue'
import { NSelect } from 'naive-ui'
import { applicationLabel, mapServerIssues } from '../../lib/mapApplication'

const props = defineProps({ state: Object, network: Object, rejected: Array })
defineEmits(['locate', 'refresh'])

const application = computed(() => props.state.data)
const issues = computed(() => [
  ...mapServerIssues(application.value?.validation?.issues), ...(props.rejected || []),
])
const activationError = computed(() => mapServerIssues([application.value?.applicationError])[0])
const selection = ref(null)
const objects = computed(() => [
  ...(props.network?.nodes || []).map(p => ({ label: 'Point · ' + p.id, value: 'n/' + p.id })),
  ...(props.network?.edges || []).map(e => ({ label: 'Road · ' + e.id, value: 'e/' + e.id })),
])
watch(() => props.network, (network, previous) => {
  if (network?.version !== previous?.version || network?.revision !== previous?.revision) selection.value = null
})
const node = computed(() => selection.value?.startsWith('n/') && props.network?.nodes.find(p => p.id === selection.value.slice(2)))
const edge = computed(() => selection.value?.startsWith('e/') && props.network?.edges.find(e => e.id === selection.value.slice(2)))
const passage = computed(() => edge.value && props.network?.passages[edge.value.passageIndex])
const transitions = computed(() => {
  if (node.value) return props.network.transitions.filter(t => t.from === node.value.id || t.to === node.value.id)
  if (edge.value) return props.network.transitions.filter(t => t.edgeIds.includes(edge.value.id))
  return []
})
const sections = computed(() => edge.value && props.network.sections.filter(
  s => s.passages.some(p => p.passageIndex === edge.value.passageIndex)))
const yes = value => value ? 'Yes' : 'No'
const speed = value => value == null ? '—' : value + ' m/s'
</script>

<template>
  <div class="studio-form control-panel">
    <h3>Map application</h3>
    <p role="status">{{ applicationLabel(state) || 'Application status unavailable' }}</p>
    <p v-if="state.error">{{ state.error }}</p>
    <button @click="$emit('refresh')">Refresh Control result</button>
    <template v-if="application">
      <p v-if="state.status !== 'current'">Last reported result</p>
      <div v-if="application.activeRevision != null">Active revision · {{ application.activeRevision }}</div>
      <div>Inputs available · {{ yes(application.inputsAvailable) }}</div>
      <div>Validation · {{ application.validation.status }} · v{{ application.validation.version }}</div>
      <p v-if="!application.robotConfirmationSupported">Robot map version confirmation unavailable.</p>
      <button v-if="activationError" class="studio-issue" :disabled="!activationError.kind || state.status !== 'current'"
              @click="$emit('locate', activationError)">
        <span class="text-red-500">Application error</span> {{ activationError.message }}
      </button>
      <details v-if="application.supportedRules">
        <summary>Supported rules</summary>
        <p>Zones · {{ application.supportedRules.zoneTypes.join(', ') }}</p>
        <p>Node · {{ application.supportedRules.compassNode.join(', ') }}</p>
        <p>Station · {{ application.supportedRules.compassStation.join(', ') }}</p>
        <p>Station requirements · {{ application.supportedRules.compassRequirements.join(', ') }}</p>
        <p>Manual sections · {{ yes(application.supportedRules.manualSections) }}</p>
        <p>Actions · {{ application.supportedRules.actions }}</p>
      </details>
    </template>
    <button v-for="(issue, i) of issues" :key="i" class="studio-issue" :disabled="!issue.kind || !issue.id"
            @click="$emit('locate', issue)">
      <span :class="issue.error ? 'text-red-500' : 'text-amber-600'">{{ issue.error ? 'Error' : 'Warning' }}</span>
      {{ issue.message }}
    </button>
    <template v-if="network">
      <h3>Active network</h3>
      <p>Passages {{ network.passages.length }} · Transitions {{ network.transitions.length }} · Sections {{ network.sections.length }}</p>
      <NSelect v-model:value="selection" :options="objects" filterable clearable placeholder="Point or directed road" />
      <template v-if="node">
        <p>Stop · {{ yes(node.allowsStop) }} {{ node.stopReason || '' }}</p>
        <p>Destination · {{ yes(node.allowsDestination) }}</p>
        <p>Rotation · {{ yes(node.allowsRotation) }}</p>
        <p>Through traffic · {{ yes(node.throughTraffic) }}</p>
      </template>
      <template v-if="edge">
        <p>{{ edge.from }} → {{ edge.to }}</p>
        <p>Road limit · {{ speed(edge.edgeLimitMps) }}</p>
        <p>Zone limit · {{ speed(edge.zoneLimitMps) }}</p>
        <p>Effective static limit · {{ speed(edge.staticLimitMps) }}</p>
        <p v-if="edge.limitingZoneIds.length">Limiting zones · {{ edge.limitingZoneIds.join(', ') }}</p>
        <p v-if="passage">Passage · {{ passage.from }} → {{ passage.to }} · {{ passage.edgeIds.join(', ') }}</p>
        <p v-for="(section, i) of sections" :key="i">
          Section · {{ section.id || section.mode }} · {{ section.start }} → {{ section.end }} ·
          {{ section.mode }} · {{ section.minimumGapM }} m gap · {{ section.maxRobots ?? '—' }} robots
        </p>
      </template>
      <details v-if="transitions.length">
        <summary>Transitions · {{ transitions.length }}</summary>
        <p v-for="(transition, i) of transitions" :key="i">
          {{ transition.from }} → {{ transition.to }} · {{ transition.edgeIds.join(', ') }}
        </p>
      </details>
    </template>
  </div>
</template>

<style scoped>
.control-panel { overflow-wrap: anywhere; }
details p { margin: 4px 0; }
</style>
