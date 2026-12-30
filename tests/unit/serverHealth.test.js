import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkFailure, serverHealth } from '../../src/lib/serverHealth'
import { useBackendHealth } from '../../src/composables/useBackendHealth'

vi.mock('../../src/api/client', () => ({ getMockMode: () => false, getBaseUrl: () => '/api', getToken: () => null }))
const ok = { status:'OK', services:{control:'OK',database:'OK',dispatch:'OK'} }

describe('server health', () => {
  afterEach(() => {
    useBackendHealth().stopPing()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('distinguishes slow responses from service failures including simultaneous faults', () => {
    expect(serverHealth(ok,1999)).toMatchObject({state:'online',reason:''})
    expect(serverHealth(ok,2000)).toMatchObject({state:'degraded',reason:expect.stringMatching(/Slow response/)})
    const data = {status:'DEGRADED',services:{...ok.services,database:'DOWN',dispatch:'DOWN'}}
    expect(serverHealth(data,5)).toMatchObject({state:'degraded',reason:'Database, Dispatch unavailable'})
    expect(serverHealth(data,2100).reason).toContain('Slow response')
  })

  it('does not infer service state from a gateway or an unknown value', () => {
    expect(serverHealth({status:'OK'},10).services).toEqual({control:'Unknown',database:'Unknown',dispatch:'Unknown'})
    expect(serverHealth({status:'DEGRADED',services:{dispatch:'other'}},10).reason).toBe('Server reported degraded service')
    expect(checkFailure(new DOMException('timeout','AbortError'))).toContain('timed out')
    expect(checkFailure(new TypeError('fetch failed'))).toContain('Cannot reach')
  })

  it('shares one loop, preserves the last successful check and recovers after three failures', async () => {
    vi.useFakeTimers()
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(ok))
      .mockResolvedValueOnce(new Response(null,{status:503}))
      .mockResolvedValueOnce(new Response('bad json'))
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(Response.json(ok))
    vi.stubGlobal('fetch',fetch)
    const health = useBackendHealth()
    health.startPing()
    useBackendHealth().startPing()
    await vi.advanceTimersByTimeAsync(0)
    const success = health.lastSuccessAt.value
    expect(health.state.value).toBe('online')
    await vi.advanceTimersByTimeAsync(3000)
    expect(health.reason.value).toContain('503')
    expect(health.services.value).toBeNull()
    await vi.advanceTimersByTimeAsync(3000)
    expect(health.state.value).toBe('degraded')
    await vi.advanceTimersByTimeAsync(3000)
    expect(health.state.value).toBe('offline')
    expect(health.lastSuccessAt.value).toBe(success)
    await vi.advanceTimersByTimeAsync(3000)
    expect(fetch).toHaveBeenCalledTimes(5)
    expect(health.state.value).toBe('online')
    expect(health.services.value.dispatch).toBe('Online')
    expect(health.lastSuccessAt.value).not.toBe(success)
    expect(health.reason.value).toBe('')
  })
})
