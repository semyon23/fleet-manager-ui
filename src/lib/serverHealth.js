export const serviceNames = { control: 'Control', database: 'Database', dispatch: 'Dispatch' }
const slowMs = 2000

export function serverHealth(data, elapsed) {
  const services = {}
  const failed = []
  for (const [key, name] of Object.entries(serviceNames)) {
    const value = data.services?.[key]
    services[key] = value === 'OK' ? 'Online' : value === 'DOWN' ? 'Offline' : 'Unknown'
    if (value === 'DOWN') failed.push(name)
  }
  const reasons = []
  if (failed.length) reasons.push(failed.join(', ') + ' unavailable')
  else if (data.status === 'DEGRADED') reasons.push('Server reported degraded service')
  if (elapsed >= slowMs) reasons.push('Slow response (2 s or more)')
  return { services, reason: reasons.join(' · '), state: reasons.length ? 'degraded' : 'online' }
}

export function checkFailure(error) {
  if (error.name === 'AbortError') return 'Request timed out'
  if (error instanceof TypeError) return 'Cannot reach FMS Server'
  return error.message || 'Health check failed'
}
