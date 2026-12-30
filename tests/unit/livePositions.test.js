import { describe, it, expect } from 'vitest'
import { livePositionsStatus, NO_DATA_MS, positionInfo, positionCounts, positionAge, stateIsFresh } from '../../src/lib/livePositions'

const base = { state: 'open', lastError: null, lastPoseAt: 1000, onlineRobots: 1, hasPassword: true, prefix: 'amr/v3', now: 2000 }
const status = (fields) => livePositionsStatus({ ...base, ...fields })

describe('livePositionsStatus — are robot positions really arriving', () => {
  it('poses are arriving — ok', () => {
    expect(status({})).toMatchObject({ level: 'ok', label: 'Online' })
  })

  it('mock mode or no mqttUrl — off', () => {
    expect(status({ state: 'disabled' })).toMatchObject({ level: 'off', label: 'Off' })
  })

  it('broker refused — error, the hint names the empty password', () => {
    const s = status({ state: 'error', lastError: 'Connection refused: Not authorized', hasPassword: false })
    expect(s).toMatchObject({ level: 'error', label: 'Offline' })
    expect(s.hint).toMatch(/Not authorized/)
    expect(s.hint).toMatch(/mqttPassword is empty/)
  })

  it('reconnecting after an error stays an error, not a blinking "connecting"', () => {
    expect(status({ state: 'connecting', lastError: 'x' }).level).toBe('error')
    expect(status({ state: 'connecting', lastError: null })).toMatchObject({ level: 'warn', label: 'Connecting…' })
  })

  it('connected but robots publish nothing on our topics — warn about interface / version', () => {
    const s = status({ lastPoseAt: null })
    expect(s).toMatchObject({ level: 'warn', label: 'No positions' })
    expect(s.hint).toMatch(/amr\/v3\/\+\/\+\/visualization/)
    expect(status({ now: 1000 + NO_DATA_MS + 1 }).level).toBe('warn')
  })

  it('no robot online — silence is fine', () => {
    expect(status({ lastPoseAt: null, onlineRobots: 0 }).level).toBe('ok')
  })
})

describe('individual positions', () => {
  const now = Date.parse('2026-12-28T15:00:00Z')
  const robot = { id:'R1', connection:'ONLINE', x:0, y:0, mapId:'A', positionInitialized:true, lastStateAt:new Date(now-12000).toISOString() }
  it('requires a current State independently of localization, MQTT or ONLINE', () => {
    const r = { ...robot, positionInitialized: false, lastStateAt: new Date(now).toISOString() }
    expect(stateIsFresh(r, now + 9999, 1)).toBe(true)
    expect(stateIsFresh(r, now + 10000, 5)).toBe(false)
    expect(stateIsFresh(r, now + 59999, 30)).toBe(true)
    expect(stateIsFresh(r, now + 60000, 30)).toBe(false)
    for (const patch of [{ lastStateAt: null }, { lastStateAt: 'bad' }, { lastStateAt: new Date(now + 1001).toISOString() },
      { connection: 'OFFLINE' }, { availability: { state: 'OFFLINE' } }, { stateAfter: now }]) {
      expect(stateIsFresh({ ...r, ...patch }, now, 5)).toBe(false)
    }
    expect(stateIsFresh({ ...robot, poseSource: 'MQTT', mqttPoseAt: now }, now, 5)).toBe(false)
  })
  it('measures age from state time and allows for a slow configured REST poll', () => {
    expect(positionInfo(robot,now,5)).toEqual({source:'REST',age:12000,stale:true})
    expect(positionInfo(robot,now,30).stale).toBe(false)
    expect(positionInfo(robot,now+48000,30).stale).toBe(true)
    expect(positionInfo({...robot,lastStateAt:null},now,1).age).toBeNull()
    expect(positionAge(0)).toBe('0 s ago')
    expect(positionAge(null)).toBe('Unknown')
    expect(positionAge(62000)).toBe('1 min ago')
  })
  it('uses the receive time of the displayed MQTT point, independently of REST', () => {
    const current = {...robot,poseSource:'MQTT',mqttPoseAt:now-500}
    expect(positionInfo(current,now,5)).toEqual({source:'MQTT',age:500,stale:false})
    expect(positionInfo(current,now+9500,30).stale).toBe(true)
    expect(positionInfo({...current,positionInitialized:false},now,1)).toBeNull()
  })
  it('counts unique online robots with recent positions in this broker session', () => {
    const fleet = [robot, {...robot,id:'R2',poseSource:'MQTT',mqttPoseAt:now-1},
      {...robot,id:'R3',positionInitialized:false}, {...robot,id:'R4',connection:'OFFLINE'}]
    expect(positionCounts(fleet,now,5,now-3000)).toEqual({online:3,live:1,stale:new Set(['R1']),missing:1})
    expect(positionCounts(fleet,now,5,now).live).toBe(0)
    expect(positionCounts(fleet,now,5,null).live).toBe(0)
    expect(status({liveRobots:1,onlineRobots:3})).toMatchObject({label:'Partial',level:'warn'})
    expect(status({liveRobots:1,onlineRobots:3,state:'disabled'}).label).toBe('Off')
  })
})
