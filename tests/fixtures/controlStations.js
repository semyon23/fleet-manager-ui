import { floor } from './controlTraffic'

export const stationMap = {
  ...floor,
  stations: [
    { id: 'Dock', name: 'Exchange dock', kind: 'loading', u: 120, v: 42, interactionNodeIds: ['B', 'D'] },
    { id: 'Side', name: 'Side dock', kind: 'loading', u: 72, v: 105, interactionNodeIds: ['B'] },
  ],
}

export const exchangeVisit = {
  visitId: 'assign-1/0', missionId: 'M1', missionRevision: 25, missionState: 'RUNNING',
  assignmentAttemptId: 'assign-1', stepIndex: 0, stepAttempt: 2, stationId: 'Dock', phase: 'CURRENT',
  stepState: 'RUNNING', robotId: 'R1', registrationId: 'reg-R1', arrivalNodeId: 'B',
  operations: [
    { actionId: 'out', actionType: 'drop', loadId: '0001', result: { actionId: 'out', actionType: 'drop', status: 'FINISHED' } },
    { actionId: 'in', actionType: 'pick', loadId: '0002', result: { actionId: 'in', actionType: 'pick', status: 'RUNNING' } },
  ],
}

export function stationReport(visits = [exchangeVisit], overrides = {}) {
  return [
    { stationId: 'Dock', visitsComplete: true, visits, queue: { stationId: 'Dock', state: 'UNDETERMINED' }, ...overrides },
    { stationId: 'Side', visitsComplete: true, visits: [], queue: { stationId: 'Side', state: 'EMPTY' } },
  ]
}
