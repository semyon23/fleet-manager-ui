const labels = {
  NO_COMMAND: 'No command', AWAITING_ACK: 'Awaiting acknowledgement', ACKNOWLEDGED: 'Acknowledged',
  SEND_UNCONFIRMED: 'Send unconfirmed', ACCEPTED_WITHOUT_TIMING: 'Accepted · timing unavailable',
  CANCELLED_BEFORE_SEND: 'Cancelled before sending', INSTALLED: 'Protection installed',
  AWAITING_CONFIRMATION: 'Awaiting State confirmation', RECOVERING: 'Recovering', UNKNOWN: 'Unknown',
  OCCUPIED: 'Occupied', CAPACITY: 'Capacity reached', OPPOSING: 'Opposing traffic',
  WAIT_CYCLE: 'Wait cycle', PENDING_COMMAND: 'Pending command', REQUIRED_EXIT: 'Protected exit',
  NO_COMPATIBLE_SCHEDULE: 'No compatible schedule', SEARCH_LIMIT_REACHED: 'Search limit reached',
}

export function statusLabel(value) {
  if (!value) return '—'
  if (Object.hasOwn(labels, value)) return labels[value]
  return value[0].toUpperCase() + value.slice(1).toLowerCase().replaceAll('_', ' ')
}
