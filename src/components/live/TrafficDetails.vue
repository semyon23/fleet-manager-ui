<script setup>
import { computed } from 'vue'
import { formatEventTime } from '../../lib/journal'
import { resourceName } from '../../lib/trafficReservations'
import { statusLabel } from '../../lib/trafficLabels'

const props = defineProps({ report: { type: Object, required: true } })
defineEmits(['robot'])
const detail = computed(() => props.report.route?.control)
const decision = computed(() => props.report.decision)
const wait = computed(() => props.report.wait)
const remaining = computed(() => detail.value?.remainingBaseM)
const lastIssue = computed(() => decision.value?.lastIssue ?? detail.value?.command)
const limits = values => values?.map(v => v == null ? '—' : v.toFixed(2)).join(' · ')
const boundary = visit => visit ? visit.nodeId + ' · sequence ' + visit.sequenceId : '—'
</script>

<template>
  <section class="control-traffic" aria-label="Control traffic">
    <h3>Control traffic</h3>
    <p v-if="!report.current">Last known traffic · {{ formatEventTime(report.capturedAt) }}</p>
    <p v-if="report.participant.reconciliation !== 'CURRENT'">{{ statusLabel(report.participant.reconciliation) }}</p>
    <dl v-if="detail">
      <dt>Confirmed end</dt><dd>{{ boundary(detail.confirmedEnd) }}</dd>
      <template v-if="detail.pendingEnd">
        <dt>Pending end</dt><dd>{{ boundary(detail.pendingEnd) }}</dd>
        <dt>Extension</dt><dd>{{ statusLabel(detail.command?.outcome) }}</dd>
      </template>
      <dt>Remaining base</dt><dd>{{ remaining == null ? 'No data' : remaining.toFixed(2) + ' m' }}</dd>
    </dl>
    <dl v-if="wait">
      <dt>{{ report.current ? 'Waiting for' : 'Last wait reason' }}</dt><dd>{{ statusLabel(wait.reasonCode) }}</dd>
      <dt>Since</dt><dd>{{ formatEventTime(wait.since) }}</dd>
      <dt>Resource</dt><dd>{{ resourceName(wait.resource) }}</dd>
      <dt>Blocking robots</dt>
      <dd>
        <template v-if="wait.blockerIds === null">Unknown</template>
        <template v-else-if="report.blockers.length">
          <template v-for="(owner, i) of report.blockers" :key="i">
            <button v-if="owner.robotId" type="button" class="link" @click="$emit('robot', owner.robotId)">{{ owner.text }}</button>
            <span v-else>{{ owner.text }}</span><span v-if="i < report.blockers.length - 1"> · </span>
          </template>
        </template>
        <template v-else>—</template>
      </dd>
      <template v-if="wait.cyclic">
        <dt>Wait cycle</dt>
        <dd>{{ report.cycleMembers?.map(robot => robot.text).join(' · ') || 'Members unknown' }}</dd>
      </template>
    </dl>
    <p v-else-if="!report.waitsKnown">Waiting data unavailable</p>
    <p v-if="decision?.decision || decision?.reasonCode">
      {{ [decision.decision, decision.reasonCode].filter(Boolean).map(statusLabel).join(' · ') }}
    </p>
    <details v-if="detail?.issuedLimitsMps?.length || detail?.pendingLimitsMps?.length ||
                  decision?.lastReview || lastIssue || wait?.dependencies.length">
      <summary>Traffic details</summary>
      <p v-if="detail?.issuedLimitsMps?.length">Issued limits (m/s) · {{ limits(detail.issuedLimitsMps) }}</p>
      <p v-if="detail?.pendingLimitsMps?.length">Pending limits (m/s) · {{ limits(detail.pendingLimitsMps) }}</p>
      <p v-if="decision?.lastReview">{{ formatEventTime(decision.lastReview.at) }} · {{ statusLabel(decision.lastReview.result) }}</p>
      <p v-if="lastIssue">Command {{ lastIssue.commandId }} · {{ statusLabel(lastIssue.outcome) }}</p>
      <p v-if="wait">Reason since · {{ formatEventTime(wait.reasonSince) }}</p>
      <p v-for="(dependency, i) of wait?.dependencies" :key="i">
        {{ statusLabel(dependency.reasonCode) }} · {{ dependency.resources.map(resourceName).join(', ') || '—' }}
      </p>
    </details>
  </section>
</template>

<style scoped>
.control-traffic { padding: 10px 15px; border-bottom: 1px solid var(--ui-border); overflow-wrap: anywhere; }
h3, dt, p { color: var(--ui-muted); font-size: 12px; }
h3 { margin-bottom: 6px; }
dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 5px 8px; margin: 4px 0; }
dd { text-align: right; font-variant-numeric: tabular-nums; }
summary, .link { cursor: pointer; color: var(--ui-link); }
details { margin-top: 5px; }
</style>
