const prefix = 'fm.robotCommand/'

export function commandScope(base, mock) {
  try {
    const url = new URL(base, window.location.href)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    return JSON.stringify([url.origin + url.pathname.replace(/\/$/, ''), mock])
  } catch { return null }
}

export function commandRequestId() {
  // randomUUID is only available in a secure context. The isolated test gateway also serves HTTP.
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function commandKey(server, robot) {
  return prefix + JSON.stringify([server, robot.id, robot.registrationId])
}

export function savedCommand(server, robot) {
  if (!server) return null
  try {
    const record = JSON.parse(localStorage.getItem(commandKey(server, robot)))
    if (record?.id === robot.id && record.registrationId === robot.registrationId &&
        typeof record.requestId === 'string' && /^[\w-]{1,64}$/.test(record.requestId) &&
        ['pause', 'resume', 'position'].includes(record.kind)) return record
  } catch { /* Corrupt or unavailable browser storage. */ }
  return null
}

export function saveCommand(server, record) {
  if (!server) throw new Error('Unverified command server')
  const { id, registrationId, kind, command, mapVersion, mapInstanceId, requestId, commandId, sentAt, expected, previousState } = record
  localStorage.setItem(commandKey(server, record), JSON.stringify({
    id, registrationId, kind, command, mapVersion, mapInstanceId, requestId, commandId, sentAt, expected, previousState,
  }))
}

export function forgetCommand(server, record) {
  if (savedCommand(server, record)?.requestId === record.requestId) localStorage.removeItem(commandKey(server, record))
}
