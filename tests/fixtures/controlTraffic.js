import { map, robot } from './liveMap'

export const floor = {
  ...map, mapInstanceId: 'workshop-7', version: 7,
  waypoints: [
    { id: 'A', u: 20, v: 80 }, { id: 'B', u: 70, v: 80 }, { id: 'C', u: 110, v: 80 }, { id: 'D', u: 160, v: 50 },
  ],
  edges: ['AB', 'BC', 'CB', 'BD'].map(id => ({ id, from: id[0], to: id[1] })),
  stations: [], zones: [],
}
export const environmentRevision = 42
export const mapScope = { mapId: floor.id, mapInstanceId: floor.mapInstanceId, mapVersion: floor.version, environmentRevision }
export const origin = { ...mapScope, instanceId: 'control-1', dispatchInstanceId: 'dispatch-1' }

export const demoVisit = (nodeId, sequenceId) => ({ nodeId, sequenceId })
const [a, b, c, secondB, d] = [demoVisit('A', 0), demoVisit('B', 2), demoVisit('C', 4), demoVisit('B', 6), demoVisit('D', 8)]
const identity = { registrationId: 'reg-R1', missionId: 'M1', stepIndex: 0, assignmentAttemptId: 'assign-1' }
const issued = { commandId: 'cmd-8', orderId: 'order-1', orderUpdateId: 8, sentAt: null, acknowledgedAt: null, outcome: 'UNKNOWN' }
const lane = { type: 'LANE', id: '0', passageIndex: 0, from: 'B', to: 'C', edgeIds: ['BC'] }
export const rawRoute = {
  ...identity, robotId: 'R1', stepAttempt: 1, executionId: 'order-1', executionRevision: 8,
  goals: ['D'], arrivalNodeId: 'D', visits: [a, b, c, secondB, d], edgeIds: ['AB', 'BC', 'CB', 'BD'],
  confirmedEnd: b, pendingEnd: secondB, lastNodeId: 'A', lastNodeSequenceId: 0,
  progressSource: 'scoped_read', issuedLimitsMps: [0.8], pendingLimitsMps: [0.4, null],
  remainingBaseM: 1.4, calculatedAt: '2027-01-01T10:00:00Z', command: issued,
}

export function trafficFleet(time = Date.now()) {
  return ['R1', 'R2'].map((id, i) => {
    const r = robot(id, 'BUSY', i ? 14 : 2, 0)
    return {
      ...r, registrationId: 'reg-' + id, assignedMapId: floor.id,
      status: { ...r.status, missionId: 'M' + (i + 1), lastStateAt: new Date(time).toISOString() },
    }
  })
}

export function trafficFrame({ at = Date.now(), revision = 1, ...overrides } = {}) {
  const capturedAt = new Date(at).toISOString()
  return {
    ...origin, revision, planningSequence: 4, capturedAt, validUntil: new Date(at + 2000).toISOString(), complete: true,
    participants: ['R1', 'R2'].map(robotId => ({
      robotId, registrationId: 'reg-' + robotId, mapId: floor.id, assignedMapId: floor.id,
      reconciliation: 'CURRENT', connection: 'ONLINE', headerId: revision, observationEpoch: 1, lastStateAt: capturedAt,
    })),
    routes: [{ ...rawRoute, calculatedAt: capturedAt }],
    decisions: [{ ...identity, decision: 'WAIT', reasonCode: 'OCCUPIED', lastReview: null, lastIssue: issued }],
    waits: [{ ...identity, waitId: 'w1', since: capturedAt, reasonSince: capturedAt, reasonCode: 'OCCUPIED',
      blockerIds: ['reg-R2'], cyclic: false, cycleMembers: [], resource: lane, dependencies: [
        { reasonCode: 'OCCUPIED', blockerId: 'reg-R2', visit: 2, resources: [lane] },
      ] }],
    reservations: [
      { reservationId: 'r1', kind: 'PENDING', resourceType: 'LANE', resourceId: '0',
        ownerRegistrationId: 'reg-R1', missionId: 'M1', stepIndex: 0, commandId: 'cmd-8', resources: [lane],
        edgeIds: ['BC'], laneDirection: 'FORWARD', contours: [{ vertices: [[7, 7], [9, 7], [9, 8], [7, 8]], paddingM: 0.1 }] },
    ],
    ...overrides,
  }
}

export function controlApplication(map = floor, overrides = {}) {
  return {
    mapId: map.id, mapInstanceId: map.mapInstanceId, savedVersion: map.version,
    activeVersion: map.version, activeRevision: environmentRevision, applicationStatus: 'ACTIVE', inputsAvailable: true,
    validation: { version: map.version, status: 'PASSED', issues: [] },
    network: { version: map.version, revision: environmentRevision }, robotConfirmationSupported: false,
    ...overrides,
  }
}

const emptyMs = { count: 0, mean: null, p95: null, max: null }
export function metricsFrame(overrides = {}) {
  const at = '2027-01-01T10:00:00Z'
  return {
    ...origin, from: at, to: '2027-01-01T10:02:00Z', capturedAt: '2027-01-01T10:02:00Z',
    oldestAvailableAt: at, historyTruncated: true, evictedCycles: 6, capacity: 128,
    unit: 'ms', orderBoundary: 'DISPATCH_MQTT_QUEUE', cycleIds: ['p42', 'p43'], cyclesWithoutCommand: 1,
    ordersAwaitingAck: 1, outcomes: { NO_COMMAND: 1, AWAITING_ACK: 1, ACKNOWLEDGED: 1 },
    planMs: { count: 2, mean: 6, p95: 8, max: 8 }, validationMs: emptyMs,
    stateToOrderMs: { count: 1, mean: 0, p95: 0, max: 0 }, orderToAckMs: emptyMs,
    cycle: { cycleId: 'p43', startedAt: at, reason: 'STATE', result: 'APPLIED',
      durationMs: 8, triggerRobotId: 'R2',
      groups: [{ groupId: 'g1', members: ['R1', 'R2'], branches: 128,
        limited: true, branchLimitReached: true, solutionFound: true, failure: null }],
      robots: [{ robotId: 'R1', registrationId: 'reg-R1', missionId: 'M1',
        decision: 'EXTEND', reasonCode: null, outcome: 'AWAITING_ACK', baseChecked: true, baseReasons: ['THRESHOLD'],
        commandId: 'cmd-8', orderQueuedAt: at, acknowledgedAt: null, stateToOrderMs: 0, orderToAckMs: null }],
    },
    ...overrides,
  }
}
