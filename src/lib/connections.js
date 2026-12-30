const key = 'fm.connection'
const config = () => window.__FLEET_CONFIG__ || {}

// Keep each tab on one server for its lifetime, even when another tab saves changes.
function readOverrides() {
  try {
    const saved = JSON.parse(localStorage.getItem(key))
    if (saved && typeof saved === 'object') return saved
  } catch { /* No local configuration. */ }
  return {}
}
const overrides = readOverrides()

export function deployment() {
  const { apiBaseUrl, mqttUrl, useMocks } = config()
  return {
    apiBaseUrl: apiBaseUrl?.trim() || import.meta.env.VITE_API_BASE_URL || '/api',
    mqttUrl: mqttUrl?.trim() || '',
    useMocks: useMocks ?? !['false', '0'].includes(import.meta.env.VITE_USE_MOCKS),
  }
}

export function connections() {
  const defaults = deployment()
  // Credentials are accepted only by the API selected by the deployment.
  if (managedConnections()) return defaults
  // Keep the existing demo preference until the first Connection save.
  let legacy
  try { legacy = localStorage.getItem('fm.api.useMocks') } catch { /* Storage disabled. */ }
  return {
    apiBaseUrl: overrides.apiBaseUrl ?? defaults.apiBaseUrl,
    mqttUrl: overrides.mqttUrl ?? defaults.mqttUrl,
    useMocks: overrides.useMocks ?? (legacy == null ? defaults.useMocks : ['true', '1'].includes(legacy)),
  }
}

export function saveConnections(values) {
  const defaults = deployment()
  const changed = {}
  for (const field of Object.keys(defaults)) {
    if (values[field] !== defaults[field]) changed[field] = values[field]
  }
  localStorage.setItem(key, JSON.stringify(changed))
  localStorage.removeItem('fm.api.useMocks')
}

// Credentials supplied by the deployment belong only to its own broker.
export function brokerOptions(url) {
  const { mqttUrl, mqttUser, mqttPassword } = config()
  if (!url || !mqttUrl) return {}
  try {
    if (new URL(url).href !== new URL(mqttUrl).href) return {}
  } catch { return {} }
  return { username: mqttUser || undefined, password: mqttPassword || undefined }
}

export function splitEndpoint(url, broker = false) {
  if (!url && broker) return { protocol: window.location.protocol === 'https:' ? 'wss' : 'ws', host: '', port: '', path: '/mqtt' }
  let value
  try { value = new URL(url, window.location.origin) }
  catch { return { protocol: broker ? 'ws' : 'http', host: '', port: '', path: broker ? '/mqtt' : '/api' } }
  return {
    protocol: value.protocol.slice(0, -1), host: value.hostname,
    port: value.port || (['https:', 'wss:'].includes(value.protocol) ? '443' : '80'),
    path: value.pathname,
  }
}

export function endpoint({ protocol, host, port, path }, broker = false) {
  host = host.trim()
  path = path.trim()
  if (!(broker ? ['ws', 'wss'] : ['http', 'https']).includes(protocol)) throw new Error('Invalid protocol.')
  if (window.location.protocol === 'https:' && ['http', 'ws'].includes(protocol)) throw new Error('Use HTTPS and WSS on a secure page.')
  if (!host || /[\s/@?#\\%]/.test(host)) throw new Error('Enter a host name or IP address.')
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('Use a port from 1 to 65535.')
  if (!path.startsWith('/') || path.startsWith('//') || /[\s?#\\]/.test(path)) throw new Error('Enter a path starting with a single slash.')
  if (host.includes(':') && !host.startsWith('[')) host = '[' + host + ']'
  let url
  try { url = new URL(protocol + '://' + host + ':' + port + path) }
  catch { throw new Error('Enter a valid host name or IP address.') }
  if (url.pathname.startsWith('//')) throw new Error('Invalid path.')
  if (broker) return url.href
  const base = url.origin === window.location.origin ? '' : url.origin
  return base + (url.pathname.replace(/\/+$/, '') || '/')
}

export async function readHealth(base, signal, token) {
  const authorized = token && requiresLogin() && base === deployment().apiBaseUrl
  const response = await fetch(base.replace(/\/$/, '') + '/health', {
    signal, cache: 'no-store', redirect: 'error',
    headers: authorized ? { Authorization: 'Bearer ' + token } : {},
  })
  if (!response.ok) throw new Error('HTTP ' + response.status)
  const data = await response.json().catch(() => null)
  if (!['OK', 'DEGRADED'].includes(data?.status)) throw new Error('Invalid health response.')
  return data
}

export async function checkServer(base, signal) {
  return (await readHealth(base, signal)).status
}

// Older installations use an external gateway. Never accept a local demo flag for managed access.
export function managedConnections() {
  return (config().authMode ?? 'gateway') !== 'gateway'
}

export function requiresLogin() {
  return managedConnections() && !deployment().useMocks
}
