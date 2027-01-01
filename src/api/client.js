import { connections, requiresLogin } from '../lib/connections'
import { clearSession, session } from './session'

export { getToken, setToken, getRefreshToken, setRefreshToken } from './session'
export const getBaseUrl = () => connections().apiBaseUrl
export const getMockMode = () => connections().useMocks

export class ApiError extends Error {
  constructor(status, code, message, details, result) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.result = result
  }
}

function buildUrl(base, path, query) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query || {})) {
    if (value != null) params.set(key, value)
  }
  return base.replace(/\/$/, '') + '/' + path.replace(/^\//, '') + (params.size ? '?' + params : '')
}

async function send(url, method, options, token, signal) {
  const headers = { Accept: 'application/json', ...options.headers }
  if (token) headers.Authorization = 'Bearer ' + token
  if (options.body != null) headers['Content-Type'] = 'application/json'
  const response = await fetch(url, {
    method, headers, signal, cache: options.cache ?? 'no-store',
    redirect: method === 'GET' && !token && !options.singleAttempt ? 'follow' : 'error',
    body: options.body != null ? JSON.stringify(options.body) : undefined,
  })
  if (!response.ok) {
    let error
    try { error = await response.json() }
    catch (cause) { if (signal.aborted || cause.name === 'AbortError') throw cause }
    const parsed = options.errorSchema?.safeParse(error)
    throw new ApiError(response.status, error?.code || 'HTTP_' + response.status,
      error?.message || response.statusText, error?.details, parsed?.success ? parsed.data : undefined)
  }
  if (response.status === 204) return null
  const metadata = options.readHeaders?.(response.headers)
  const body = await response.json()
  const parsed = options.schema?.safeParse(body)
  if (parsed && !parsed.success) {
    throw new ApiError(500, 'SCHEMA_MISMATCH', 'Backend response does not match schema', parsed.error.issues)
  }
  const data = parsed ? parsed.data : body
  return options.readHeaders ? { data, metadata } : data
}

async function refresh(current, signal) {
  const { refreshToken } = current
  const data = await send(buildUrl(current.base, '/auth/refresh'), 'POST', {
    body: { refreshToken }, cache: 'no-store',
  }, null, signal)
  if (current !== session() || refreshToken !== current.refreshToken || signal.aborted) return false
  if (typeof data?.token !== 'string' || !data.token.trim()) return false
  current.token = data.token
  if (typeof data.refreshToken === 'string' && data.refreshToken) current.refreshToken = data.refreshToken
  return true
}

function refreshOnce(current, signal) {
  if (!current.refreshing) {
    current.refreshing = refresh(current, signal).finally(() => { current.refreshing = null })
  }
  return current.refreshing
}

async function readOrSend(current, method, path, options, signal) {
  const url = buildUrl(current.base, path, options.query)
  const { token } = current
  const signingIn = path === '/auth/login'
  if (requiresLogin() && !token && !signingIn) {
    throw new ApiError(401, 'LOGIN_REQUIRED', 'Sign in to FMS Control.')
  }
  try {
    return await send(url, method, options, signingIn ? null : token, signal)
  } catch (error) {
    if (error.status !== 401 || method !== 'GET' || options.singleAttempt || path === '/auth/refresh'
      || current !== session() || !current.refreshToken) throw error
    // A concurrent read may already have rotated the credential for this session.
    if (token === current.token && !await refreshOnce(current, signal)) throw error
    if (current !== session() || signal.aborted) throw error
    return send(url, method, options, current.token, signal)
  }
}

// One deadline covers headers, JSON, any shared refresh and the single permitted GET retry.
export async function request(method, path, options = {}) {
  const current = session()
  const controller = new AbortController()
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new ApiError(0, 'TIMEOUT', 'Request timed out'))
    }, options.timeoutMs ?? 15000)
  })
  try {
    const result = await Promise.race([readOrSend(current, method, path, options, controller.signal), deadline])
    if (current !== session()) throw new ApiError(401, 'SESSION_CHANGED', 'The session has ended.')
    return result
  } catch (error) {
    if (controller.signal.aborted || error.name === 'AbortError') throw new ApiError(0, 'TIMEOUT', 'Request timed out')
    if (error.status === 401 && current === session() && current.token && requiresLogin()) {
      clearSession()
    }
    if (error instanceof ApiError) throw error
    if (error instanceof SyntaxError) throw new ApiError(502, 'INVALID_JSON', 'Invalid JSON response')
    throw new ApiError(0, 'NETWORK', error.message)
  } finally {
    clearTimeout(timer)
  }
}

export function withMockDelay(value, minMs = 80, maxMs = 250) {
  const ms = minMs + Math.floor(Math.random() * (maxMs - minMs))
  return new Promise(resolve => setTimeout(() => resolve(value), ms))
}
