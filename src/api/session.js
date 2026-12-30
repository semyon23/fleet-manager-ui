import { connections } from '../lib/connections'

// Credentials live only in this page. In-flight work keeps the original session object.
let active

export function session() {
  const { apiBaseUrl, useMocks } = connections()
  if (!active || active.base !== apiBaseUrl || active.demo !== useMocks) {
    active = { base: apiBaseUrl, demo: useMocks, token: null, refreshToken: null }
  }
  return active
}

export function clearSession() {
  active = undefined
  window.dispatchEvent(new Event('fm-session-ended'))
}

export const getToken = () => session().token
export const getRefreshToken = () => session().refreshToken
export function setToken(value) { session().token = value || null }
export function setRefreshToken(value) { session().refreshToken = value || null }
