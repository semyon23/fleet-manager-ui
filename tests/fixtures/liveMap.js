export const map = {
  id: 'workshop', name: 'Workshop', version: 1,
  width: 200, height: 160, meta: { resolution: 0.1, origin: [0, 0] },
}

export function robot(id, state, x, theta) {
  const timestamp = new Date().toISOString()
  return {
    id, name: id, manufacturer: 'AMR', serialNumber: id, lifecycle: 'ACTIVE',
    createdAt: timestamp, updatedAt: timestamp, graphPosition: null, info: null,
    availability: { state },
    status: {
      connection: 'ONLINE', operatingMode: 'AUTOMATIC', localized: true,
      pose: { x, y: 8, mapId: map.id, theta }, lastNodeId: '',
      driving: false, paused: false, missionId: null,
      power: { stateOfCharge: 80, charging: state === 'CHARGING', voltage: null, range: null },
      safety: { emergencyStop: 'NONE', fieldViolation: false },
      lastStateAt: timestamp, factsheetReceivedAt: null,
    },
  }
}

export async function openLiveMap(page, fleet = [robot('AMR-07', 'IDLE', 4, Math.PI / 2), robot('AMR-12', 'CHARGING', 16, 0)],
                           { waypoints = [], edges = [], stations = [], zones = [], routes = [], missions = [], alarms = [], extraMaps = [], mqtt = false, fleetReady } = {}) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.__FLEET_CONFIG__ = ' + JSON.stringify({ apiBaseUrl: '/api', useMocks: false, mqttUrl: mqtt ? 'ws://127.0.0.1:18888/mqtt' : '' }),
  }))
  const responses = {
    '/api/health': { status: 'OK' },
    '/api/fms/maps': [map, ...extraMaps],
    '/api/fms/maps/workshop': { ...map, waypoints, edges, stations, zones, pgmDataUrl: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="200" height="160"%3E%3Crect width="200" height="160" fill="gray"/%3E%3C/svg%3E' },
    '/api/fms/robots': fleet,
    '/api/fms/missions': { items: missions, nextCursor: null },
    '/api/fms/routes': { items: routes },
  }
  for (const mission of missions) responses[`/api/fms/missions/${mission.id}`] = mission
  for (const extra of extraMaps) responses[`/api/fms/maps/${extra.id}`] = { ...responses['/api/fms/maps/workshop'], ...extra }
  await page.route('**/api/**', async route => {
    const { pathname: path, searchParams } = new URL(route.request().url())
    if (path === '/api/fms/robots' && fleetReady) await fleetReady
    if (path === '/api/fms/alarms') {
      const items = alarms.filter(alarm =>
        (!searchParams.has('active') || searchParams.get('active') === String(alarm.active)) &&
        (!searchParams.has('acknowledged') || searchParams.get('acknowledged') === String(!!alarm.acknowledgedAt)))
      return route.fulfill({ json: { items, nextCursor: null } })
    }
    return Object.hasOwn(responses, path)
      ? route.fulfill({ json: responses[path] })
      : route.fulfill({ status: 404 })
  })
  await page.addInitScript(() => {
    try { sessionStorage.setItem('fm.gateway.intro', '1') } catch { /* Let the intro run. */ }
  })
  await page.goto('live')
  return responses['/api/fms/robots']
}

export function trafficFixture() {
  const fleet = [robot('R1','BUSY',4,0), robot('R2','BUSY',16,0)]
  const missions = fleet.map((r,i) => {
    const at = r.status.lastStateAt
    r.status.missionId = 'M' + i
    return {
      id:r.status.missionId, robotId:r.id, name:'Transfer', mapId:map.id, priority:'NORMAL', state:'RUNNING',
      requestedRobotId:null, currentStep:0, steps:[{nodeId:'C'},{nodeId:'S'}],
      stepStates:[{state:'RUNNING',startedAt:at,finishedAt:null,waitingForTraffic:i===0}],
      createdBy:null, createdAt:at, updatedAt:at, startedAt:at, assignedAt:at, finishedAt:null, error:null,
    }
  })
  const waypoints = [{id:'A',u:25,v:80},{id:'B',u:85,v:80},{id:'C',u:125,v:80},{id:'D',u:85,v:30}]
  const stations = [{id:'S',name:'Dock 2',kind:'loading',u:145,v:40}]
  const edges = ['AB','BA','BC','BD'].map(id=>({id,from:id[0],to:id[1]}))
  const routes = [{
    mapId:map.id, robotId:'R1', missionId:'M0', stepIndex:0, progressSource:'mission_stream',
    released:{nodes:['A','B'],edges:['AB']}, planned:{nodes:['B','C'],edges:['BC']},
    goals:['C','S'], nextMissionId:null,
  }]
  return {fleet,missions,waypoints,stations,edges,routes}
}
