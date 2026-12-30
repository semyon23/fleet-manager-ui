import { request, getMockMode, withMockDelay, getToken, ApiError } from './client'
import { clearSession, session } from './session'
import { LoginResponse } from './schemas'
import * as mocks from './mocks/auth.mock'

export async function login(email, password) {
  const current = session()
  if (!current.demo && window.location) {
    const url = new URL(current.base, window.location.href)
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (!window.isSecureContext || (url.protocol !== 'https:' && !loopback)) {
      throw new ApiError(0, 'SECURE_LOGIN_REQUIRED', 'Use HTTPS for the UI and FMS Server.')
    }
  }
  const result = getMockMode()
    ? await withMockDelay(mocks.login(email, password))
    : await request('POST', '/auth/login', { body: { email, password }, schema: LoginResponse, cache: 'no-store' })
  if (current !== session()) throw new ApiError(401, 'SESSION_CHANGED', 'Sign in again.')
  current.token = result.token
  current.refreshToken = result.refreshToken
  return result
}

export async function logout() {
  const current = session()
  try {
    if (!getMockMode()) await request('POST', '/auth/logout')
  } finally {
    if (current === session()) clearSession()
  }
}

export function me() {
  return getMockMode() ? withMockDelay(mocks.me()) : request('GET', '/auth/me')
}

export function isLoggedIn() { return !!getToken() }
