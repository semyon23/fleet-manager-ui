<script setup>
import { formatEventTime } from '../../lib/journal'
import { statusLabel } from '../../lib/trafficLabels'

defineProps({ data: Object, status: String })
defineEmits(['retry'])
</script>

<template>
  <details v-if="status !== 'idle'" class="assignment">
    <summary>Assignment details</summary>
    <p v-if="status === 'loading'">Reading assignment…</p>
    <p v-else-if="status === 'unavailable'">Assignment diagnostics unavailable</p>
    <p v-else-if="status === 'changed' || status === 'error'" role="status">
      {{ status === 'changed' ? 'Assignment and mission revisions differ.' : 'Could not load assignment diagnostics.' }}
      <button type="button" @click="$emit('retry')">Retry</button>
    </p>
    <template v-else-if="data">
      <dl v-if="data.assignment">
        <dt>Decision</dt><dd>{{ statusLabel(data.assignment.decision) }}</dd>
        <template v-if="data.assignment.reasonCode">
          <dt>Reason</dt><dd>{{ statusLabel(data.assignment.reasonCode) }}</dd>
        </template>
        <template v-if="data.assignment.evaluatedAt">
          <dt>Evaluated</dt><dd>{{ formatEventTime(data.assignment.evaluatedAt) }}</dd>
        </template>
        <template v-if="data.assignment.arrivalNodeId">
          <dt>Arrival node</dt><dd>{{ data.assignment.arrivalNodeId }}</dd>
        </template>
        <dt>Arrival estimate</dt><dd>{{ data.assignment.arrivalMs == null ? '—' : data.assignment.arrivalMs + ' ms' }}</dd>
        <dt>Empty travel</dt><dd>{{ data.assignment.emptyDistanceM == null ? '—' : data.assignment.emptyDistanceM + ' m' }}</dd>
      </dl>
      <p v-else>No assignment evaluation reported.</p>
      <p v-if="data.assignment?.partial">Partial evaluation</p>
      <p v-if="data.assignmentAttemptId">Assignment ID · {{ data.assignmentAttemptId }}</p>
      <p v-if="data.candidates == null">Candidate estimates unavailable</p>
      <div v-else-if="data.candidates.length" class="candidates">
        <table aria-label="Assignment candidates">
          <thead><tr><th>Robot</th><th>Evaluation</th><th>Arrival (ms)</th><th>Empty (m)</th></tr></thead>
          <tbody>
            <tr v-for="(row, index) in data.candidates" :key="index">
              <td>{{ row.robotId }}<small v-if="row.arrivalNodeId">{{ row.arrivalNodeId }}</small></td>
              <td>
                {{ statusLabel(row.status) }}
                <small v-if="row.reasonCode">{{ statusLabel(row.reasonCode) }}</small>
                <small v-if="row.detail">{{ row.detail }}</small>
              </td>
              <td>{{ (row.status === 'LOWER_BOUND' ? row.lowerBoundMs : row.arrivalMs) ?? '—' }}</td>
              <td>{{ row.emptyDistanceM ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </details>
</template>

<style scoped>
.assignment { padding: 10px 15px; border-bottom: 1px solid var(--ui-border); }
summary, button { cursor: pointer; color: var(--ui-link); }
dl { display: grid; grid-template-columns: auto 1fr; gap: 5px 8px; margin-block: 10px; }
dd, td:nth-child(n+3) { text-align: right; font-variant-numeric: tabular-nums; }
dt, p, small, th { color: var(--ui-muted); }
p { margin: 8px 0; }
.candidates { overflow-x: auto; margin-block: 8px; }
table { width: 100%; text-align: left; }
th, td { padding: 4px; border-bottom: 1px solid var(--ui-border); vertical-align: top; }
th { font-weight: 500; }
small { display: block; }
</style>
