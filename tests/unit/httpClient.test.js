import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getToken, request, setToken, setRefreshToken } from '../../src/api/client'
import { login, logout } from '../../src/api/auth'

const denied = () => new Response(null, { status: 401 })
const get = () => request('GET', '/fms/robots', { timeoutMs: 100 })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { __FLEET_CONFIG__: { apiBaseUrl: '/api', useMocks: false }, dispatchEvent: vi.fn() })
  const values = new Map()
  vi.stubGlobal('localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  })
  vi.stubGlobal('fetch', vi.fn())
  setToken(null)
  setRefreshToken(null)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function pendingBody(status) {
  return async (_, { signal }) => ({
    ok: status < 400, status,
    json: () => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('timeout', 'AbortError')))
    }),
  })
}

it.each([200, 503])('bounds a stalled %i body and lets the next poll run', async status => {
  fetch.mockImplementationOnce(pendingBody(status)).mockResolvedValueOnce(Response.json([]))
  const result = vi.fn()
  const poll = get().catch(result)
  await vi.advanceTimersByTimeAsync(101)
  expect(result).toHaveBeenCalledWith(expect.objectContaining({ code: 'TIMEOUT' }))
  await poll
  await expect(get()).resolves.toEqual([])
  expect(vi.getTimerCount()).toBe(0)
})

it('shares a single deadline with refresh and never repeats a denied retry', async () => {
  setRefreshToken('first')
  fetch.mockResolvedValueOnce(denied()).mockResolvedValueOnce(Response.json({ token: 'second' }))
    .mockResolvedValueOnce(denied()).mockResolvedValueOnce(denied())
  await expect(get()).rejects.toMatchObject({ status: 401 })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/fms/robots', '/api/auth/refresh', '/api/fms/robots'])
})

it('stops a hanging refresh and allows a later read', async () => {
  setRefreshToken('first')
  fetch.mockResolvedValueOnce(denied()).mockImplementationOnce(pendingBody(200))
  const result = vi.fn()
  get().catch(result)
  await vi.advanceTimersByTimeAsync(101)
  expect(result).toHaveBeenCalledWith(expect.objectContaining({ code: 'TIMEOUT' }))
  fetch.mockResolvedValueOnce(Response.json([]))
  await expect(get()).resolves.toEqual([])
})

it.each(['POST', 'PATCH', 'DELETE'])('does not redirect or replay %s', async method => {
  setRefreshToken('first')
  fetch.mockImplementation(async () => denied())
  await expect(request(method, '/fms/robots')).rejects.toMatchObject({ status: 401 })
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(fetch.mock.calls[0][1].redirect).toBe('error')
})

it('works without Web Storage and never writes bearer credentials to it', async () => {
  const write = vi.spyOn(localStorage, 'setItem')
  setToken('access')
  setRefreshToken('refresh')
  expect(write).not.toHaveBeenCalled()
  localStorage.getItem = () => { throw new DOMException('disabled', 'SecurityError') }
  fetch.mockResolvedValueOnce(Response.json([]))
  await expect(get()).resolves.toEqual([])
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer access')
  expect(fetch.mock.calls[0][1].cache).toBe('no-store')
  expect(fetch.mock.calls[0][1].redirect).toBe('error')
})

it('shares a refresh but observes each caller’s own deadline', async () => {
  let finish
  setRefreshToken('first')
  fetch.mockImplementation(async (url, { headers }) => {
    if (url === '/api/auth/refresh') return new Promise(resolve => { finish = resolve })
    return headers.Authorization === 'Bearer new' ? Response.json([]) : denied()
  })
  const first = get()
  const short = vi.fn()
  request('GET', '/fms/maps', {timeoutMs: 30}).catch(short)
  await vi.advanceTimersByTimeAsync(35)
  expect(short).toHaveBeenCalledWith(expect.objectContaining({code:'TIMEOUT'}))
  finish(Response.json({token:'new'}))
  await expect(first).resolves.toEqual([])
  expect(fetch).toHaveBeenCalledTimes(4)
})

it('does not restore credentials on a delayed refresh after logout', async () => {
  let finish
  setRefreshToken('first')
  fetch.mockResolvedValueOnce(denied()).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce(new Response(null, {status:204}))
  const pending = get()
  await vi.advanceTimersByTimeAsync(1)
  await logout()
  expect(window.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'fm-session-ended' }))
  finish(Response.json({token:'old'}))
  await expect(pending).rejects.toMatchObject({status:401})
  expect(getToken()).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('uses the same auth prefix for login and logout and rejects unverified sessions', async () => {
  window.__FLEET_CONFIG__.authMode = 'server'
  await expect(get()).rejects.toMatchObject({status:401})
  expect(fetch).not.toHaveBeenCalled()
  fetch.mockResolvedValueOnce(Response.json({
    token:'access', refreshToken:'refresh', expiresAt:'2035-01-01T00:00:00Z',
    user:{id:'1', email:'test@example.com', name:'Operator',role:'operator'},
  })).mockResolvedValueOnce(new Response(null, {status:204}))
  await login('test@example.com','test')
  await logout()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/auth/login','/api/auth/logout'])
  expect(getToken()).toBeNull()
})

it('rejects sending login credentials over an insecure network', async () => {
  window.__FLEET_CONFIG__ = { apiBaseUrl: 'http://control.local/api', authMode: 'server', useMocks: false }
  window.location = { href: 'https://ui.local/' }
  window.isSecureContext = true
  await expect(login('test@example.com','test')).rejects.toMatchObject({code:'SECURE_LOGIN_REQUIRED'})
  expect(fetch).not.toHaveBeenCalled()
})

it('rejects an old response even if the request completes after sign-out', async () => {
  let finish
  setToken('first')
  fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValueOnce(new Response(null, {status:204}))
  const pending = get()
  await logout()
  finish(Response.json([]))
  await expect(pending).rejects.toMatchObject({ code:'SESSION_CHANGED' })
})
