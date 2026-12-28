import { describe, expect, it } from 'vitest'
import { executionSteps, mergeHistory, nextMission, timelineEntry } from '../../src/lib/missionExecution'

const at = '2026-12-28T07:15:00Z'
const mission = {
  id:'M', robotId:'R', mapId:'A', state:'RUNNING', currentStep:1,
  steps:[{nodeId:'Dock', actions:[]}, {nodeId:'Dock', actions:[{actionType:'pick'}]}],
  stepStates:[{state:'COMPLETED', startedAt:at, finishedAt:'2026-12-28T07:15:21Z'},
    {state:'RUNNING', startedAt:'2026-12-28T07:16:00Z', actions:[{actionType:'pick', actionId:'a', status:'RUNNING'}]}],
}
const event = id => ({ id, missionId:'M', source:'MISSION', type:'STATE', at, robotId:'R', state:'ASSIGNED' })
const page = (ids, nextCursor = null) => ({ items:ids.map(event), nextCursor })

describe('mission history', () => {
  it('keeps 1,001 distinct events, including the final state, across pages and polls', () => {
    let history = page([])
    for (let last=1001; last>0; last-=100) {
      const rows = Array.from({length:Math.min(100,last)}, (_,i)=>last-i)
      history = mergeHistory(history, page(rows,last>100 ? String(last-99) : null), 'M', last<1001)
    }
    expect(history.items).toHaveLength(1001)
    expect(history.nextCursor).toBeNull()
    history = mergeHistory(history, page([1002,1001,1000,1000],'1000'),'M')
    expect(history.items.map(e=>e.id)).toEqual(Array.from({length:1002},(_,i)=>i+1))
    expect(history.nextCursor).toBeNull()
  })
  it('rejects other missions and sorts by timestamp with ID as the tie-breaker', () => {
    const items = [event(1),event(1),{...event(3),at:'2026-12-28T07:14:00Z'}, {...event(4),missionId:'other'},event(2)]
    expect(mergeHistory(page([]),{items,nextCursor:null},'M').items.map(e=>e.id)).toEqual([3,1,2])
  })
  it('restarts pagination if a burst exceeds one page', () => {
    const refreshed = mergeHistory(page([2,1]),page([5,4],'4'),'M')
    expect(refreshed.nextCursor).toBe('4')
    expect(mergeHistory(refreshed,page([3,2,1]),'M',true).items.map(e=>e.id)).toEqual([1,2,3,4,5])
  })
  it('retains the robot recorded at assignment and release, independently of the current robot', () => {
    const row = {...event(1), robotId:'Old'}
    expect(timelineEntry(row,mission)).toMatchObject({title:'Assigned',robotId:'Old'})
    expect(timelineEntry({...row,state:'QUEUED',reason:'Busy'},mission))
      .toMatchObject({title:'Returned to queue',robotId:'Old',detail:'Busy'})
    expect(timelineEntry({...row,state:'QUEUED',robotId:null},mission).title).toBe('Queued')
  })
  it('shows the reported action without inventing a missing step', () => {
    const row = {...event(1),type:'ACTION',actionType:'pick',actionId:'p1',status:'FAILED'}
    expect(timelineEntry(row,mission).detail).toBe('p1')
    expect(timelineEntry({...row,stepIndex:1},mission).detail).toBe('Step 2 · Dock · p1')
    expect(timelineEntry({...row,type:'FUTURE_EVENT'},mission).title).toBe('FUTURE_EVENT')
  })
})

describe('mission execution', () => {
  const now = Date.parse('2026-12-28T07:16:42Z')
  it('distinguishes repeat visits and stops counting an incomplete step on termination', () => {
    const steps = executionSteps(mission,now)
    expect(steps[0]).toMatchObject({duration:'21 s',current:false})
    expect(steps[1]).toMatchObject({duration:'42 s',current:true})
    expect(steps[1].actions[0].result.actionId).toBe('a')
    expect(executionSteps({...mission,state:'CANCELED'},now)[1]).toMatchObject({duration:'—',current:false})
  })
  it('keeps ambiguous and additional map actions separate', () => {
    const copy = structuredClone(mission)
    copy.steps[1].actions.push({actionType:'pick'})
    copy.stepStates[1].actions.push({actionType:'lift',actionId:'b',status:'FINISHED'})
    const step = executionSteps(copy,now)[1]
    expect(step.actions.every(a=>!a.result)).toBe(true)
    expect(step.additional.map(a=>a.actionId)).toEqual(['a','b'])
    copy.steps[1].actions[1].actionId = 'a'
    expect(executionSteps(copy,now)[1].actions[1].result.status).toBe('RUNNING')
  })
  it('accepts a next mission only on a fresh matching route', () => {
    const route = {missionId:'M',mapId:'A',robotId:'R',stepIndex:1,nextMissionId:'N'}
    expect(nextMission([route],mission)).toBe('N')
    for (const change of [{missionId:'old'},{mapId:'B'},{robotId:'X'},{stepIndex:0},{progressSource:'last_known'},{nextMissionId:'M'}]) {
      expect(nextMission([{...route,...change}],mission)).toBeNull()
    }
    expect(nextMission([route],{...mission,state:'COMPLETED'})).toBeNull()
  })
})
