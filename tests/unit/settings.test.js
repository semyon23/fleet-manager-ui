// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { endpoint, splitEndpoint, connections, saveConnections, brokerOptions, checkServer } from '../../src/lib/connections'
import { getToken, setToken, getRefreshToken, setRefreshToken } from '../../src/api/client'
import { newAlarms } from '../../src/composables/useAlarmNotifications'

beforeEach(() => {
  localStorage.clear()
  window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: 'ws://broker:9001/mqtt', mqttUser: 'reader', mqttPassword: 'local' }
})

describe('Connection', () => {
  it('round-trips the gateway path, host names, IPv4, IPv6 and secure WebSockets', () => {
    for (const url of ['/api', 'http://control:8080/api', 'https://192.168.0.5/api', 'http://[::1]:8080/api']) {
      expect(endpoint(splitEndpoint(url))).toBe(url)
    }
    expect(endpoint(splitEndpoint('wss://host/mqtt', true), true)).toBe('wss://host/mqtt')
    expect(endpoint({ protocol: 'ws', host: '::1', port: '9001', path: '/' }, true)).toBe('ws://[::1]:9001/')
  })

  it('rejects credentials, invalid protocols, ambiguous paths and invalid ports', () => {
    const server = splitEndpoint('/api')
    for (const host of ['', 'name:pass@host', 'host:123', 'https://host', 'host?x', '127.0.0.999']) {
      expect(() => endpoint({ ...server, host })).toThrow()
    }
    for (const port of ['-2', '', 0, '1.0', '65536']) expect(() => endpoint({ ...server, port })).toThrow()
    for (const path of ['api', '//host', '/api#hash', '/api?key=x', '/a/..//other']) expect(() => endpoint({ ...server, path })).toThrow()
    expect(() => endpoint(server, true)).toThrow()
    expect(() => endpoint({ ...server, protocol: 'file' })).toThrow()
  })

  it('keeps unsaved addresses out of active requests and restores deployment defaults', () => {
    const current = connections()
    const changed = { ...current, apiBaseUrl: '/other', mqttUrl: '', useMocks: true }
    saveConnections(changed)
    expect(JSON.parse(localStorage.getItem('fm.connection'))).toEqual(changed)
    expect(connections()).toEqual(current)
    saveConnections(current)
    expect(localStorage.getItem('fm.connection')).toEqual('{}')
  })

  it('never sends configured credentials to a different broker or API', () => {
    expect(brokerOptions('ws://broker:9001/mqtt')).toEqual({ username: 'reader', password: 'local' })
    expect(brokerOptions('ws://broker:9001/other')).toEqual({})
    expect(brokerOptions('ws://other:9001/mqtt')).toEqual({})
    setToken('session')
    setRefreshToken('refresh')
    expect(getToken()).toBe('session')
    window.__FLEET_CONFIG__.apiBaseUrl = '/other'
    expect(getToken()).toBeNull()
    expect(getRefreshToken()).toBeNull()
  })

  it('requires a valid health response and preserves degraded status', async () => {
    const fetch = vi.spyOn(window, 'fetch')
    try {
      fetch.mockResolvedValueOnce(new Response('{"status":"DEGRADED"}'))
      await expect(checkServer('/api/')).resolves.toBe('DEGRADED')
      expect(fetch.mock.calls[0][0]).toBe('/api/health')
      fetch.mockResolvedValueOnce(new Response('<html>'))
      await expect(checkServer('/api')).rejects.toThrow('Invalid health')
      fetch.mockResolvedValueOnce(new Response(null, { status: 503 }))
      await expect(checkServer('/api')).rejects.toThrow('503')
    } finally { fetch.mockRestore() }
  })
})

describe('Alarm notifications', () => {
  const critical = { id: 'a', severity: 'CRITICAL' }
  const warning = { id: 'b', severity: 'WARNING' }
  const error = { id: 'c', severity: 'ERROR' }

  it('skips the initial snapshot and existing alarms, including acknowledged updates', () => {
    expect(newAlarms([critical], undefined, 'ERROR')).toEqual([])
    expect(newAlarms([{ ...critical, acknowledgedAt: 'now' }], [critical], 'ERROR')).toEqual([])
  })
  it('groups new alarms by update, highest severity first', () => {
    expect(newAlarms([warning, error, critical], [], 'ERROR')).toEqual([critical, error])
    expect(newAlarms([warning, error], [critical], 'CRITICAL')).toEqual([])
  })
})

it('keeps authenticated deployments on their configured API and broker despite browser overrides', async () => {
  localStorage.setItem('fm.connection', JSON.stringify({ apiBaseUrl:'/other', useMocks:true, mqttUrl:'ws://other:9001' }))
  localStorage.setItem('fm.api.useMocks', '1')
  window.__FLEET_CONFIG__.authMode = 'server'
  vi.resetModules()
  const { connections, requiresLogin, readHealth } = await import('../../src/lib/connections')
  expect(connections()).toEqual({ apiBaseUrl:'/api', useMocks:false, mqttUrl:'ws://broker:9001/mqtt' })
  expect(requiresLogin()).toBe(true)
  const fetch = vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json({status:'OK'}))
  try {
    await readHealth('/api', undefined, 'mock')
    await readHealth('/other', undefined, 'mock')
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer mock')
    expect(fetch.mock.calls[1][1].headers.Authorization).toBeUndefined()
  } finally { fetch.mockRestore() }
})
