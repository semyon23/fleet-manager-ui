<script setup>
import { formatEventTime } from '../../lib/journal'
import { metricValue } from '../../lib/planningMetrics'
import { statusLabel } from '../../lib/trafficLabels'

defineProps({ cycle: { type: Object, required: true } })
</script>

<template>
  <section class="cycle" aria-label="Planning cycle details">
    <h3>{{ cycle.cycleId }} · {{ statusLabel(cycle.result) }}</h3>
    <p>{{ formatEventTime(cycle.startedAt) }} · {{ statusLabel(cycle.reason) }} · {{ metricValue(cycle.durationMs) }} ms
      <template v-if="cycle.triggerRobotId"> · State from {{ cycle.triggerRobotId }}</template>
    </p>
    <details v-if="cycle.groups.length" open>
      <summary>Planning groups · {{ cycle.groups.length }}</summary>
      <div class="table-wrap">
        <table aria-label="Planning groups">
          <thead><tr><th>Group</th><th>Robots</th><th>Branches</th><th>Limit reached</th><th>Solution</th></tr></thead>
          <tbody>
            <tr v-for="group in cycle.groups" :key="group.groupId">
              <td>{{ group.groupId }}</td><td>{{ group.members.join(', ') }}</td><td>{{ group.branches }}</td>
              <td>{{ group.limited || group.branchLimitReached ? 'Yes' : 'No' }}</td>
              <td>{{ group.solutionFound ? 'Found' : 'Unavailable' }}
                <small v-if="group.failure"> · {{ statusLabel(group.failure) }}</small>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
    <details v-if="cycle.robots.length">
      <summary>Robot outcomes · {{ cycle.robots.length }}</summary>
      <div class="table-wrap">
        <table aria-label="Cycle robot outcomes">
          <thead><tr><th>Robot</th><th>Outcome</th><th>State → queue, ms</th><th>Queue → ACK, ms</th></tr></thead>
          <tbody>
            <tr v-for="robot in cycle.robots" :key="robot.robotId">
              <td>{{ robot.robotId }}<small v-if="robot.missionId">{{ robot.missionId }}</small></td>
              <td>{{ statusLabel(robot.outcome) }}
                <small v-if="robot.commandId">{{ robot.commandId }}</small>
                <small v-if="robot.reasonCode">{{ statusLabel(robot.reasonCode) }}</small>
              </td>
              <td>{{ metricValue(robot.stateToOrderMs) }}</td><td>{{ metricValue(robot.orderToAckMs) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
  </section>
</template>

<style scoped>
.cycle { border-top: 1px solid var(--ui-border); padding-top: 12px; }
h3, summary { font-weight: 500; }
p, small { color: var(--ui-muted); }
small { display: block; }
details { margin-top: 9px; }
summary { cursor: pointer; }
.table-wrap { overflow: auto; margin-block: 6px; }
table { width: 100%; text-align: left; }
th, td { padding: 6px 8px; border-bottom: 1px solid var(--ui-border); vertical-align: top; }
th { color: var(--ui-muted); font-weight: 500; }
</style>
