import { test, expect } from '@playwright/test'

const at = new Date(Date.now() - 180000).toISOString()
const map = { id: 'm1', name: 'Workshop', width: 200, height: 160, version: 1, meta: { resolution: 0.1, origin: [0, 0] } }
const mission = {
  id: 'M-2', robotId: 'AMR-02', name: 'Lift pallet', mapId: map.id, priority: 'HIGH', state: 'RUNNING',
  requestedRobotId: null, currentStep: 0, steps: [
    { nodeId: 'p1', afterDropMissionId: 'M-1', actions: [{ actionType: 'pick', actionParameters: [{ key: 'loadId', value: 'PL-1' }] }] },
    { nodeId: 'p2', actions: [{ actionType: 'drop' }] },
  ],
  stepStates: [{ state: 'RUNNING', startedAt: at, finishedAt: null, waitingForTraffic: true }],
  error: null, createdBy: null, createdAt: at, startedAt: at, assignedAt: at, finishedAt: null, updatedAt: at,
}
const button = (page, name) => page.getByRole('button', { name, exact: true })

function assignedPair({ current, queued, responses }) {
  Object.assign(queued[0], { state: 'ASSIGNED', robotId: current.robotId, assignedAt: at })
  responses['/api/fms/robots'] = [{
    id: current.robotId, name: 'Lift', manufacturer: 'KTC', serialNumber: '02', lifecycle: 'ACTIVE',
    availability: { state: 'BUSY' }, createdAt: at, updatedAt: at, graphPosition: null, info: null,
    status: {
      connection: 'ONLINE', operatingMode: 'AUTOMATIC', localized: true, pose: { mapId: map.id, x: 2, y: 1, theta: 0 },
      driving: false, paused: false, missionId: current.id, lastNodeId: 'p1', lastStateAt: new Date().toISOString(),
      power: { stateOfCharge: 70, charging: false }, safety: { emergencyStop: 'NONE', fieldViolation: false },
    },
  }]
  responses['/api/fms/routes'].items = [{ missionId: current.id, robotId: current.robotId, mapId: map.id, stepIndex: 0,
    released: { nodes: ['p1'], edges: [] }, planned: { nodes: [], edges: [] }, goals: ['p1','p2'], nextMissionId: queued[0].id }]
}

function executionPair(data) {
  data.queued[0].id = 'M-3'
  assignedPair(data)
}

async function open(page, { count = 0, loseResponse = false, extraMap = false, configure } = {}) {
  const commands = []
  const queries = []
  const queued = Array.from({ length: count }, (_, i) => ({
    ...mission, id: 'Q-' + i, name: 'Move ' + i, priority: 'NORMAL', state: 'QUEUED',
    currentStep: null, startedAt: null, assignedAt: null, stepStates: [], robotId: null,
  }))
  const current = structuredClone(mission)
  const past = { ...structuredClone(mission), id: 'M-9', name: 'Previous', state: 'CANCELED', currentStep: null, finishedAt: at }
  const responses = {
    '/api/health': { status: 'OK' }, '/api/fms/maps': [map], '/api/fms/maps/m1': { ...map,
      waypoints: [{ id: 'p1', name: 'Pickup', u: 1, v: 2 }], edges: [],
      stations: [{ id: 'p2', name: 'Dock', kind: 'loading', u: 50, v: 60, interactionNodeIds: ['p1'] }] },
    '/api/fms/routes': { items: [] }, '/api/fms/robots': [],
    '/api/fms/alarms': { items: [], nextCursor: null }, '/api/fms/missions/M-2': current, '/api/fms/missions/M-9': past,
    '/api/fms/missions/M-2/events': { items: [
      { id: 1, missionId: 'M-2', type: 'STATE', state: 'QUEUED', reason: 'Returned to queue', at, robotId: null },
      { id: 2, missionId: 'M-2', type: 'STEP', stepIndex: 0, state: 'RUNNING', at, robotId: 'AMR-02' },
    ] },
    '/api/fms/missions/M-9/events': { items: [
      { id: 3, missionId: 'M-9', type: 'STATE', state: 'CANCELED', reason: 'Operator request', at, robotId: 'AMR-02' },
    ] },
  }
  if (extraMap) {
    const other = { ...map, id:'other', name:'Annex', waypoints:[{id:'P3',u:25,v:35}], edges:[] }
    responses['/api/fms/maps'] = [map,other]
    responses['/api/fms/maps/other'] = other
  }
  configure?.({ queued, current, responses })
  for (const item of queued) responses['/api/fms/missions/' + item.id] = item
  await page.addInitScript(() => sessionStorage.setItem('fm.gateway.intro', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    if (req.method() === 'POST') {
      commands.push({ pathname, body: req.postDataJSON(), query: Object.fromEntries(searchParams) })
      if (pathname === '/api/fms/missions/M-2/cancel') {
        current.state = 'CANCELING'
        return route.fulfill({ status: 202, json: current })
      }
      if (pathname !== '/api/fms/missions') return route.fulfill({ status: 404 })
      const body = req.postDataJSON()
      const created = { ...current, ...body, state: 'QUEUED', robotId: null, currentStep: null, stepStates: [], startedAt: null, assignedAt: null }
      responses[pathname + '/' + body.id] = created
      if (loseResponse && commands.length === 1) return route.abort('failed')
      return route.fulfill({ status: loseResponse ? 200 : 201, json: created })
    }
    if (pathname === '/api/fms/events') {
      const history = responses['/api/fms/missions/' + searchParams.get('missionId') + '/events']
      const items = (history?.items || []).map(e => ({ source:'MISSION', alarmId:null, ...e })).reverse()
      return route.fulfill({ json:{ items, nextCursor:null } })
    }
    if (pathname === '/api/fms/missions') {
      queries.push(Object.fromEntries(searchParams))
      if (searchParams.get('state').includes('CANCELED')) {
        return route.fulfill({ json: searchParams.has('before') ? { items: [past], nextCursor: null }
          : { items: [{ ...past, id: 'M-8', name: 'Older' }], nextCursor: 'history-page' } })
      }
      const rows = [...queued, current]
      const start = Number(searchParams.get('before'))
      const end = start + Number(searchParams.get('limit'))
      return route.fulfill({ json: { items: rows.slice(start, end), nextCursor: rows.length > end ? String(end) : null } })
    }
    return Object.hasOwn(responses, pathname) ? route.fulfill({ json: responses[pathname] }) : route.fulfill({ status: 404 })
  })
  await page.goto('missions')
  return { commands, current, queries, published:responses['/api/fms/maps/m1'], responses }
}

function loadSupport({ responses }) {
  responses['/api/health'].capabilities = { missionLoadRequirements: true }
  responses['/api/fms/maps/m1'].stations[0].compassRequirements = {
    version: 1, station: { allowedActions: ['drop', 'pick'], allowedLoadTypes: ['EPAL'] },
    approaches: { p1: { maxLoadMassKg: 900 } },
  }
}

async function editVisit(page, node = 'p2') {
  await button(page, '+ Create mission').click()
  await page.locator('.mission-map [data-node="' + node + '"]').click()
  await button(page, '+ Actions').click()
  return page.locator('.builder .step .action')
}

const loadField = (action, label) => action.locator('label').filter({ hasText: label }).locator('input')

function carryingLoad(data) {
  assignedPair(data)
  const { current, queued, responses } = data
  const action = (actionType, value) => ({ actionType, blockingType: 'HARD', actionParameters: [{ key: 'loadId', value }] })
  current.steps = [
    { nodeId: 'p1', actions: [action('pick', 'PL-1')] },
    { nodeId: 'N-02', actions: [] },
    { nodeId: 'p2', actions: [action('drop', 'PL-1'), action('pick', 'PL-2')] },
    { nodeId: 'p1', actions: [action('drop', 'PL-2')] },
  ]
  current.currentStep = 1
  current.stepStates = [
    { state: 'COMPLETED', startedAt: at, finishedAt: at, actions: [{ actionId: 'load', actionType: 'pick', status: 'FINISHED' }] },
    { state: 'RUNNING', startedAt: at, finishedAt: null },
  ]
  queued[0].steps = [{ nodeId: 'p2', actions: [action('drop', 'PL-10')] }]
  responses['/api/fms/routes'].items[0].stepIndex = 1
  responses['/api/fms/robots'][0].status.loads = [
    { loadId: 'PL-1', loadType: 'EUR', massKg: 0, loadPosition: 'L' }, { loadId: 'BOX-12', loadType: 'Box' },
  ]
}

test('Cargo links preserve the exact load and selected mission across fleet, map and Back', async ({ page }) => {
  const now = new Date()
  await page.clock.setFixedTime(now)
  const { commands } = await open(page, { count: 1, configure(data) {
    carryingLoad(data)
    data.responses['/api/fms/robots'][0].status.lastStateAt = now.toISOString()
  } })
  await button(page, 'M-2').click()
  const card = page.getByRole('dialog', { name: 'Mission details' })
  await card.getByText('Loads and equipment').click()
  const trip = card.locator('.journey').first()
  await expect(trip).toContainText('Pick · p1 (step 1) → N-02 → Drop · p2 (step 3)')
  await trip.getByRole('link', { name: 'AMR-02' }).click()
  const loads = page.getByRole('region', { name: 'Robot loads' })
  await expect(loads).toContainText('Picked at p1 → Planned drop p2')
  await expect(loads).toContainText('BOX-12')
  await expect(loads.locator('.focused')).toContainText('PL-1')
  await loads.locator('.focused').getByRole('link', { name: 'Map' }).click()
  await expect(page.locator('.robot-marker[aria-pressed=true] .load-count')).toHaveText('2')
  await expect(loads.locator('.focused')).toContainText('PL-1')
  await loads.getByRole('link', { name: 'PL-1', exact: true }).click()
  await expect(card.locator('.journey.focused')).toContainText('On board · AMR-02')
  await expect(page.getByText('1 / 2 missions')).toBeVisible()
  await page.goBack()
  await expect(loads.locator('.focused')).toContainText('PL-1')
  await page.goBack()
  await expect(page).toHaveURL(/robots.*loadId=PL-1/)
  await expect(loads.locator('.focused')).toContainText('PL-1')
  await page.goBack()
  await expect(card).toContainText('M-2')
  expect(commands).toEqual([])
})

test('Cargo exchange shows reported Drop and Pick in request order and leaves the next operation planned', async ({ page }) => {
  const { commands } = await open(page, { count: 1, configure(data) {
    carryingLoad(data)
    const { current } = data
    current.currentStep = 2
    current.stepStates[1] = { state: 'COMPLETED', startedAt: at, finishedAt: at }
    current.stepStates.push({ state: 'RUNNING', startedAt: at, finishedAt: null, actions: [
      { actionId: 'in', actionType: 'pick', status: 'RUNNING' },
      { actionId: 'sensor', actionType: 'scan', status: 'FINISHED' },
      { actionId: 'out', actionType: 'drop', status: 'FINISHED' },
    ] })
  } })
  const execution = await openReport(page)
  await execution.getByText('Steps', { exact: true }).click()
  const step = execution.locator('li.current')
  await expect(step).toContainText('Exchange · Drop → Pick')
  await expect(step.locator('summary')).toHaveText([/Drop · PL-1.*Finished.*out/, /Pick · PL-2.*Running.*in/])
  await expect(step).toContainText('Reported · scan · sensor')
  await expect(execution.locator('li').last()).toContainText('Planned')
  expect(commands).toEqual([])
})

test('Cargo search never assigns a stale report or a similar ID to a mission', async ({ page }) => {
  const { commands } = await open(page, { count: 1, configure(data) {
    carryingLoad(data)
    const fleet = data.responses['/api/fms/robots']
    fleet[0].status.lastStateAt = at
    const other = structuredClone(fleet[0])
    other.id = 'AMR-03'
    other.status.loads = [{ loadId: 'PL-10', loadType: 'EUR' }]
    fleet.push(other)
  } })
  await button(page, 'M-2').click()
  const card = page.getByRole('dialog', { name: 'Mission details' })
  await card.getByText('Loads and equipment').click()
  await expect(card).not.toContainText('On board')
  await card.getByRole('link', { name: 'Find in fleet' }).first().click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.locator('tbody').getByText('AMR-02').click()
  const loads = page.getByRole('region', { name: 'Robot loads' })
  await expect(loads).toContainText('Last reported loads · 2')
  await expect(loads).not.toContainText('Planned drop')
  await loads.getByRole('link', { name: 'PL-1', exact: true }).click()
  await expect(page).toHaveURL(/missions\?loadId=PL-1$/)
  await expect(page.getByText('1 / 2 missions')).toBeVisible()
  await button(page, 'Load · PL-1 ×').click()
  await expect(page.getByText('2 / 2 missions')).toBeVisible()
  expect(commands).toEqual([])
})

test('Load exchange keeps one station, checks the order and retries the identical request', async ({ page }) => {
  const { commands, published } = await open(page, { configure: loadSupport, loseResponse: true })
  const original = structuredClone(published)
  const actions = await editVisit(page)
  const conditions = page.locator('.conditions')
  await conditions.locator('summary').click()
  await expect(conditions).toContainText('Allowed actions · drop, pick')
  await expect(conditions).toContainText('Approach p1')
  await expect(conditions).toContainText('Max load mass (kg) · 900')
  await expect(conditions.locator('input')).toHaveCount(0)
  await button(page, '+ Exchange').click()
  await expect(page.locator('.builder .step')).toHaveCount(1)
  await expect(actions).toHaveCount(2)
  await actions.first().getByPlaceholder('Required load ID').fill('001')
  await actions.last().getByPlaceholder('Required load ID').fill('002')
  await actions.last().getByText('Load details').click()
  await loadField(actions.last(), 'Load type').fill('EPAL')
  await loadField(actions.last(), 'Mass (kg)').fill('0')
  await loadField(actions.last(), 'Length (m)').fill('1,2')
  await loadField(actions.last(), 'Width (m)').fill('0.8')
  await loadField(actions.last(), 'Load position').fill('front')
  await button(actions.last(), 'Move action up').click()
  await expect(loadField(actions.first(), 'Mass (kg)')).toHaveValue('0')
  await button(actions.first(), 'Move action down').click()
  await page.locator('.equipment summary').click()
  await page.getByPlaceholder('Equipment codes, separated by commas').fill('lift, fork')
  await button(page, 'Review mission').click()
  const review = page.getByRole('region', { name: 'Mission summary' })
  await expect(review.locator('li')).toHaveCount(1)
  await expect(review).toContainText('One visit · Drop → Pick')
  await expect(review).toContainText('Drop · 001 · Mass not checked')
  await expect(review).toContainText('Pick · 002 · EPAL · 0 kg · 1.2 × 0.8 m · Position front')
  await expect(review).toContainText('lift, fork')
  await button(page, 'Queue mission').click()
  await expect(button(page, 'Retry request')).toBeVisible()
  await page.reload()
  await button(page, '+ Create mission').click()
  await button(page, 'Retry request').click()
  await expect.poll(() => commands.length).toBe(2)
  expect(commands[0]).toEqual(commands[1])
  expect(commands[0].body.requiredEquipment).toEqual(['lift', 'fork'])
  expect(commands[0].body.steps).toEqual([{ nodeId: 'p2', actions: [
    { actionType: 'drop', blockingType: 'HARD', actionParameters: [{ key: 'loadId', value: '001' }] },
    { actionType: 'pick', blockingType: 'HARD', actionParameters: [{ key: 'loadId', value: '002' }, { key: 'loadType', value: 'EPAL' }],
      loadRequirements: { massKg: 0, dimensions: { lengthM: 1.2, widthM: 0.8 }, position: 'front' } },
  ] }])
  expect(published).toEqual(original)
})

test('Load exchange with IDs alone stays compatible with the standard mission API', async ({ page }) => {
  const { commands } = await open(page)
  const actions = await editVisit(page)
  await button(page, '+ Exchange').click()
  await actions.first().getByPlaceholder('Required load ID').fill('001')
  await actions.last().getByPlaceholder('Required load ID').fill('002')
  await button(page, 'Review mission').click()
  await button(page, 'Queue mission').click()
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0].body.steps).toEqual([{ nodeId: 'p2', actions: [
    { actionType: 'drop', blockingType: 'HARD', actionParameters: [{ key: 'loadId', value: '001' }] },
    { actionType: 'pick', blockingType: 'HARD', actionParameters: [{ key: 'loadId', value: '002' }] },
  ] }])
})

test('Load suggestions reuse an earlier pickup and allow a legacy ID-only request', async ({ page }) => {
  const { commands } = await open(page)
  const actions = await editVisit(page, 'p1')
  await button(page, '+ Pick').click()
  await actions.first().getByPlaceholder('Optional load ID').fill('007')
  await page.locator('.mission-map [data-node="p2"]').click()
  await button(page, '+ Actions').click()
  await button(page, '+ Drop').click()
  await page.getByPlaceholder('Optional load ID').click()
  await page.locator('.n-base-select-option:visible').getByText('007').click()
  await expect(actions.last()).toContainText('From Pick · step 1')
  await button(page, 'Review mission').click()
  await expect(page.locator('.review')).toContainText('Drop · 007 · From step 1')
  await button(page, 'Queue mission').click()
  await expect.poll(() => commands.length).toBe(1)
  for (const step of commands[0].body.steps) {
    expect(step.actions[0].actionParameters).toEqual([{ key: 'loadId', value: '007' }])
    expect(step.actions[0]).not.toHaveProperty('loadRequirements')
  }
})

test('Load requirements stay visible on legacy Control and cannot be silently ignored', async ({ page }) => {
  const { commands } = await open(page)
  const action = await editVisit(page)
  await expect(page.locator('.conditions')).toHaveCount(0)
  await button(page, '+ Pick').click()
  await action.getByText('Load details').click()
  await loadField(action, 'Mass (kg)').fill('-1')
  await button(page, 'Review mission').click()
  await expect(page.locator('.step')).toContainText('non-negative mass')
  await loadField(action, 'Mass (kg)').fill('120')
  await button(page, 'Review mission').click()
  await expect(page.locator('.review')).toContainText('120 kg')
  await expect(page.locator('.builder')).toContainText('FMS has not confirmed support')
  await expect(button(page, 'Queue mission')).toBeDisabled()
  await button(page, 'Edit mission').click()
  await action.getByText('Load details').click()
  await expect(loadField(action, 'Mass (kg)')).toHaveValue('120')
  await loadField(action, 'Mass (kg)').clear()
  await button(page, 'Review mission').click()
  await expect(button(page, 'Queue mission')).toBeEnabled()
  expect(commands).toEqual([])
})

test('Load submission rechecks station requirements and server support after review', async ({ page }) => {
  const { commands, published, responses } = await open(page, { configure: loadSupport })
  await editVisit(page)
  await button(page, '+ Exchange').click()
  await page.getByPlaceholder('Required load ID').first().fill('A')
  await page.getByPlaceholder('Required load ID').last().fill('A')
  await button(page, 'Review mission').click()
  await expect(page.locator('.builder')).toContainText('two different load IDs')
  await page.getByPlaceholder('Required load ID').last().fill('B')
  await page.locator('.equipment summary').click()
  await page.getByPlaceholder('Equipment codes, separated by commas').fill('lift')
  await button(page, 'Review mission').click()
  published.stations[0].compassRequirements.approaches.p1.maxLoadMassKg = 200
  await button(page, 'Queue mission').click()
  await expect(page.locator('.builder')).toContainText('Map or steps changed')
  await button(page, 'Review mission').click()
  responses['/api/health'].capabilities.missionLoadRequirements = 'true'
  await button(page, 'Queue mission').click()
  await expect(page.locator('.builder')).toContainText('FMS has not confirmed support')
  expect(commands).toEqual([])
})

test('Load details show only reported exclusions and copy constraints without assignment history', async ({ page }) => {
  const { commands } = await open(page, { configure: data => {
    loadSupport(data)
    const past = data.responses['/api/fms/missions/M-9']
    past.requiredEquipment = ['lift']
    past.steps[0].actions[0].loadRequirements = { massKg: 900, position: 'L' }
    past.assignmentDiagnostics = { missionId: past.id, exclusions: [
      { robotId: 'R1', stepIndex: 0, position: 'L', classification: 'INCOMPATIBLE', reason: 'ProfileMassLimit', detail: '800 kg' },
      { robotId: 'R2', classification: 'TEMPORARY', reason: 'Busy' },
    ], missingMasses: [{ stepIndex: 1, operationIndex: 0 }] }
  } })
  await button(page, 'M-2').click()
  await expect(page.getByText(/FMS assignment report/)).toHaveCount(0)
  await button(page, 'Close mission details').click()
  await button(page, 'History').click()
  await button(page, 'Load more').click()
  await button(page, 'M-9').click()
  const card = page.getByRole('dialog', { name: 'Mission details' })
  await card.getByText('Loads and equipment').click()
  await expect(card).toContainText('PL-1 · 900 kg · Position L')
  await card.getByText(/FMS assignment report/).click()
  await expect(card).toContainText('R1 · Incompatible · Step 1 · p1 · Position L · ProfileMassLimit · 800 kg')
  await expect(card).toContainText('R2 · Temporarily unavailable · Busy')
  await expect(card).toContainText('Step 2 · p2 · drop · Mass not checked')
  await button(card, 'Execution').click()
  await page.locator('.execution').getByText('Steps', { exact: true }).click()
  const pick = page.locator('.execution .action').first()
  await expect(pick.locator('summary')).toContainText('Pick · PL-1 · Not reported')
  await pick.locator('summary').click()
  await expect(pick.getByText('Request · Pick · PL-1 · 900 kg · Position L')).toBeVisible()
  await page.keyboard.press('Escape')
  await button(page, 'Create from mission').click()
  await button(page, 'Review mission').click()
  await expect(page.locator('.review')).toContainText('900 kg')
  await button(page, 'Queue mission').click()
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0].body.requiredEquipment).toEqual(['lift'])
  expect(commands[0].body.steps[0].actions[0].loadRequirements).toEqual({ massKg: 900, position: 'L' })
  expect(commands[0].body).not.toHaveProperty('assignmentDiagnostics')
})

test('Current follows cursors, filters and opens execution for the selected mission', async ({ page }) => {
  await open(page, { count: 200 })
  await expect(page.locator('tbody tr')).toHaveCount(201)
  await button(page, 'Priority').click()
  await expect(page.locator('tbody tr').first()).toContainText('M-2')
  await page.getByRole('button', { name: /Running 1/ }).click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.getByRole('textbox', { name: /Search missions by ID/ }).fill('pallet')
  await button(page, 'M-2').click()
  const details = page.getByRole('dialog', { name: 'Mission details' })
  await expect(details).toContainText('Waiting for traffic clearance')
  await expect(details.getByText('Show on map')).toHaveAttribute('href', /robotId=AMR-02/)
  await expect(details.getByText('Robot details')).toHaveAttribute('href', /robots.*robotId=AMR-02/)
  await button(details, 'Execution').click()
  await page.locator('.n-tabs-tab').filter({ hasText: 'Steps' }).click()
  await expect(page.locator('.execution')).toContainText('PL-1')
  await expect(page.locator('.execution').getByRole('link', {name:'M-1'})).toHaveAttribute('href', /missionId=M-1/)
  await page.locator('.n-tabs-tab').filter({ hasText: 'Timeline' }).click()
  await expect(page.locator('.execution')).toContainText('Returned to queue')
  await page.keyboard.press('Escape')
  await details.getByText('Events', { exact: true }).click()
  await expect(page).toHaveURL(/events.*missionId=M-2/)
  await expect(page.getByText('Mission · M-2')).toBeVisible()
  await page.goBack()
  await expect(details).toContainText('Lift pallet')
  await expect(page.getByRole('textbox', { name: /Search missions by ID/ })).toHaveValue('pallet')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await button(page, 'M-2').press('Escape')
  await expect(details).toBeHidden()
})

test('Cancel requires confirmation and waits for the server to finish', async ({ page }) => {
  const { commands, current } = await open(page)
  await button(page, 'M-2').click()
  await button(page, 'Cancel mission').click()
  await button(page, 'Keep').click()
  expect(commands).toHaveLength(0)
  const details = page.getByRole('dialog', { name: 'Mission details' })
  await button(details, 'Cancel mission').click()
  await button(page.locator('.n-popconfirm'), 'Cancel mission').click()
  await expect(details).toContainText('Canceling')
  await expect(button(details, 'Cancel mission')).toHaveCount(0)
  current.state = 'CANCELED'
  current.finishedAt = new Date().toISOString()
  await expect(details).toContainText('Canceled', { timeout: 7000 })
  expect(commands.map(c => c.pathname)).toEqual(['/api/fms/missions/M-2/cancel'])
})

test('History loads more rows and copies a completed request with a fresh ID', async ({ page }) => {
  const { commands, queries } = await open(page)
  await button(page, 'History').click()
  await page.getByPlaceholder('Search loaded missions').fill('Previous')
  await button(page, 'Load more').click()
  await button(page, 'M-9').click()
  expect(queries.at(-1).before).toBe('history-page')
  await expect(page.getByRole('dialog')).toContainText('Operator request')
  await button(page, 'Create from mission').click()
  await page.getByPlaceholder('Mission name (optional)').fill('Repeat')
  await button(page, 'Review mission').click()
  await button(page, 'Queue mission').click()
  await expect.poll(() => commands.length).toBe(1)
  const { body } = commands[0]
  expect(body.id).not.toBe('M-9')
  expect(body.name).toBe('Repeat')
  expect(body.steps[0].afterDropMissionId).toBe('M-1')
  expect(body).not.toHaveProperty('requestedRobotId')
  await expect(page.getByRole('dialog', { name: 'Mission details' })).toContainText(body.id)
})

test('Builder validates destinations, moves steps and retries an unknown result after reload', async ({ page }) => {
  const { commands } = await open(page, { loseResponse: true, configure({ responses }) {
    responses['/api/fms/maps/m1'].mapInstanceId = 'workshop-1'
  } })
  await button(page, '+ Create mission').click()
  await button(page, 'Review mission').click()
  await expect(page.locator('.builder')).toContainText('Select a destination')
  await page.locator('.destination').first().click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: 'Pickup' }).click()
  await expect(page.locator('.n-base-select-option:visible')).toHaveCount(0)
  await button(page, '+ Add step').click()
  await page.locator('.destination').last().click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: 'Dock' }).click()
  await page.getByTitle('Move up').last().click()
  await button(page, '+ Actions').first().click()
  await button(page, '+ Add action').click()
  await page.getByPlaceholder('Action type').fill('pick')
  await page.locator('.n-base-select-option:visible').filter({ hasText: /^pick$/ }).click()
  await page.getByPlaceholder('Optional load ID').fill('001')
  await button(page, 'Review mission').click()
  await button(page, 'Queue mission').click()
  await expect(button(page, 'Retry request')).toBeVisible()
  await expect(page.getByRole('region',{name:'Mission summary'})).toContainText('001')
  await expect(button(page,'Edit mission')).toHaveCount(0)
  await page.reload()
  await button(page, '+ Create mission').click()
  await button(page, 'Retry request').click()
  await expect.poll(() => commands.length).toBe(2)
  expect(commands[0].body.steps.map(s => s.nodeId)).toEqual(['p2', 'p1'])
  expect(commands[0].body.steps[0].actions[0].actionParameters[0].value).toBe('001')
  expect(commands[0].body.id).toMatch(/^m-[a-f0-9]+$/)
  expect(commands[0].body.source).toBe('UI')
  expect(commands[0].query).toEqual({ expectedMapInstanceId: 'workshop-1', expectedMapVersion: '1' })
  expect(commands[1]).toEqual(commands[0])
})

test('an addressed mission carries the reviewed map and registration and shows server rejection details', async ({ page }) => {
  const { commands } = await open(page, { count: 1, configure(data) {
    assignedPair(data)
    const { responses } = data
    const robot = responses['/api/fms/robots'][0]
    Object.assign(robot, { assignedMapId: map.id, registrationId: 'reg-02' })
    responses['/api/fms/robots/' + robot.id] = robot
    responses['/api/health'] = { status: 'OK', capabilities: { robotMapAssignment: true } }
    responses['/api/fms/maps/m1'].mapInstanceId = 'workshop-1'
  } })
  const requests = []
  await page.route('**/api/fms/missions?**', route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const req = route.request()
    requests.push({ query: Object.fromEntries(new URL(req.url()).searchParams), body: req.postDataJSON() })
    if (requests.length === 1) return route.fulfill({ status: 400, json: {
      code: 'INVALID_INPUT', message: 'Invalid input', details: { 'steps[0].nodeId': 'Approach closed' },
    } })
    return route.fulfill({ status: 409, json: { code: 'ALREADY_EXISTS', message: 'Mission ID already in use' } })
  })
  await button(page, '+ Create mission').click()
  await page.locator('.mission-map [data-node="p1"]').click()
  await page.getByRole('textbox', { name: /^Robot Automatic/ }).click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: /^AMR-02$/ }).click()
  await button(page, 'Review mission').click()
  await button(page, 'Queue mission').click()
  await expect(page.getByText('nodeId: Approach closed')).toBeVisible()
  expect(requests[0].query).toEqual({ expectedMapInstanceId: 'workshop-1', expectedMapVersion: '1', expectedRegistrationId: 'reg-02' })
  expect(requests[0].body).toMatchObject({ requestedRobotId: 'AMR-02', source: 'UI' })
  await button(page, 'Review mission').click()
  await button(page, 'Queue mission').click()
  await expect(page.getByText('Mission ID already in use')).toBeVisible()
  await expect(button(page, 'Retry request')).toHaveCount(0)
  expect(requests).toHaveLength(2)
  expect(commands).toHaveLength(0)
})

test('assignment diagnostics match the mission revision and distinguish a lower bound from no estimate', async ({ page }) => {
  const { current, responses } = await open(page, { configure({ current, responses }) {
    Object.assign(current, { missionRevision: 7, source: 'MES', externalOrderId: '000394', kind: 'PRODUCTION',
      assignmentMode: 'AUTOMATIC', assignmentAttemptId: 'assignment-5', registrationId: 'reg-02' })
    responses['/api/fms/missions/M-2/assignment'] = {
      missionId: current.id, mapId: current.mapId, missionRevision: 6, robotId: current.robotId,
      requestedRobotId: null, registrationId: current.registrationId, assignmentAttemptId: current.assignmentAttemptId,
      assignment: { decision: 'ASSIGNED', reasonCode: 'GROUP_ASSIGNMENT', partial: true,
        evaluatedAt: at, arrivalNodeId: 'p1', arrivalMs: 0, emptyDistanceM: 0 },
      candidates: [
        { robotId: 'AMR-02', status: 'WITH_TRAFFIC', arrivalMs: 0, emptyDistanceM: 0 },
        { robotId: 'AMR-03', status: 'LOWER_BOUND', lowerBoundMs: 750 },
        { robotId: 'AMR-04', status: 'EXCLUDED', reasonCode: 'ROBOT_BUSY' },
      ],
    }
  } })
  const reads = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/\/M-2(?:\/assignment)?$/.test(path)) reads.push(path)
  })
  await button(page, 'M-2').click()
  const panel = page.getByRole('dialog', { name: 'Mission details' })
  await expect(panel).toContainText('000394')
  await panel.getByText('Assignment details', { exact: true }).click()
  await expect(panel).toContainText('Assignment and mission revisions differ.')
  await expect(panel.getByRole('table', { name: 'Assignment candidates' })).toHaveCount(0)
  expect(reads.filter(path => path.endsWith('/M-2')).length).toBeGreaterThanOrEqual(2)
  expect(reads.filter(path => path.endsWith('/assignment')).length).toBeGreaterThanOrEqual(2)
  responses['/api/fms/missions/M-2/assignment'].missionRevision = current.missionRevision
  await button(panel, 'Retry').click()
  const table = panel.getByRole('table', { name: 'Assignment candidates' })
  await expect(table.getByRole('row', { name: 'AMR-02 With traffic 0 0' })).toBeVisible()
  await expect(table.getByRole('row', { name: 'AMR-03 Lower bound 750 —' })).toBeVisible()
  await expect(table.getByRole('row', { name: 'AMR-04 Excluded Robot busy — —' })).toBeVisible()
  await expect(panel).toContainText('Partial evaluation')
  await expect(panel.getByRole('link', { name: 'Robot journal' })).toHaveAttribute('href', /robotId=AMR-02/)
})

test('Mission interval persists independently of robot polling', async ({ page }) => {
  const { current } = await open(page)
  await page.getByRole('link', { name: /Settings$/ }).click()
  await page.getByText('General', { exact: true }).click()
  const group = page.locator('[aria-labelledby="mission-interval"]')
  await expect(group.getByRole('radio', { name: '3 s' })).toBeChecked()
  await group.locator('label').filter({ hasText: /^1 s$/ }).click()
  await page.reload()
  await page.getByText('General', { exact: true }).click()
  await expect(group.getByRole('radio', { name: '1 s', exact: true })).toBeChecked()
  await expect(page.locator('[aria-labelledby="fleet-interval"]').getByRole('radio', { name: '5 s' })).toBeChecked()
  await page.getByRole('navigation').getByRole('link', { name: 'Missions', exact: true }).click()
  await expect(page.locator('tbody')).toContainText('Lift pallet')
  current.name = 'Second pallet'
  await expect(page.locator('tbody')).toContainText('Second pallet', { timeout: 3500 })
})

test('Back restores the queue position after fresh data arrives', async ({ page }) => {
  await open(page, { count: 60 })
  const list = page.locator('.missions .scroll')
  await expect(list.locator('tbody tr')).toHaveCount(61)
  await list.evaluate(el => { el.scrollTop = 500 })
  await page.getByRole('navigation').getByText('Events').click()
  await expect(page.getByPlaceholder('Find alarm or code')).toBeVisible()
  await page.goBack()
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBe(500)
})

test('An open cancellation prompt cannot submit after the mission goes stale', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.missions.pollSeconds', '1'))
  const { commands } = await open(page)
  await button(page, 'M-2').click()
  const details = page.getByRole('dialog', { name: 'Mission details' })
  await button(details, 'Cancel mission').click()
  const confirm = button(page.locator('.n-popconfirm'), 'Cancel mission')
  await expect(confirm).toBeVisible()
  await page.route('**/api/fms/missions/M-2', r => r.fulfill({ status: 503 }))
  await expect(details.getByRole('alert')).toBeVisible()
  await expect(button(details, 'Cancel mission')).toBeDisabled()
  await expect(confirm).toBeDisabled({ timeout: 1500 })
  expect(commands).toHaveLength(0)
})

test('Builder rechecks published traffic rules, keeps the old step and blocks submission', async ({page}) => {
  const {commands, published} = await open(page)
  await button(page, 'History').click()
  await button(page, 'Load more').click()
  await button(page, 'M-9').click()
  await button(page, 'Create from mission').click()
  const send = button(page,'Review mission')
  await expect(send).toBeEnabled()
  published.version++
  published.waypoints[0].compassNode = {version:1,usage:'waypoint',missionDestination:'forbidden'}
  await send.click()
  await button(page, 'Queue mission').click()
  await expect(page.locator('.step').first()).toContainText('p1 · Mission destination forbidden')
  await expect(page.locator('.step').last()).toContainText('Station has no valid approach · p2')
  await expect(send).toBeDisabled()
  await expect(page.locator('.step').first()).toContainText('pick')
  expect(commands).toHaveLength(0)
})

test('Changing the published map preserves mission steps and actions for review', async ({page}) => {
  const {commands} = await open(page,{extraMap:true})
  await button(page,'History').click()
  await button(page,'Load more').click()
  await button(page,'M-9').click()
  await button(page,'Create from mission').click()
  await page.locator('.builder .fields .n-select').filter({hasText:'Workshop'}).click()
  await page.locator('.n-base-select-option:visible').filter({hasText:'Annex'}).click()
  await expect(page.locator('.step')).toHaveCount(2)
  await expect(page.locator('.step').first()).toContainText('Point no longer exists · p1')
  await expect(page.locator('.step').first()).toContainText('pick')
  await expect(button(page,'Review mission')).toBeDisabled()
  expect(commands).toHaveLength(0)
})

async function openReport(page) {
  await button(page, 'M-2').click()
  await button(page, 'Execution').click()
  return page.locator('.execution')
}

test('Execution joins assignments, returns, actions and alarms without extra journal polls', async ({page}) => {
  await page.setViewportSize({width:1366,height:768})
  await page.addInitScript(()=>localStorage.setItem('fm.missions.pollSeconds','30'))
  const { current, responses, commands } = await open(page, { count: 1, configure: executionPair })
  const requests = []
  page.on('request',req=>{
    if (req.url().includes('/fms/events?') || req.url().endsWith('/M-2/events')) requests.push(req.url())
  })
  current.steps[1].inferredDropMissionId = 'M-8'
  current.stepStates[0].actions = [{ actionId:'pick-1', actionType:'pick', status:'RUNNING' }]
  responses['/api/fms/missions/M-2/events'].items = [
    { type:'STATE',state:'ASSIGNED',robotId:'R-1' },
    { type:'STATE',state:'QUEUED',robotId:'R-1',reason:'Charger required' },
    { type:'STATE',state:'ASSIGNED',robotId:'AMR-02' },
    { type:'STEP',stepIndex:0,state:'RUNNING' },
    { type:'ACTION',stepIndex:0,actionType:'pick',actionId:'pick-1',status:'RUNNING' },
    { source:'ALARM',type:'RAISED',alarmId:'A-42',code:'E42',title:'Lift fault' },
    { source:'ROBOT',type:'ERROR',errorType:'Sensor failure' },
    { type:'STATE',state:'FAILED',missionId:'foreign' },
  ].map((e,i)=>({missionId:current.id,at,id:i+1,robotId:current.robotId,...e}))
  const report = await openReport(page)
  const lines = report.getByRole('list',{name:'Execution history'}).locator('li')
  await expect(lines).toHaveCount(7)
  await expect(lines.nth(0)).toContainText('R-1')
  await expect(lines.nth(1)).toContainText('Charger required')
  await expect(lines.nth(2)).toContainText('AMR-02')
  await expect(lines.nth(4)).toContainText('pick-1')
  await expect(lines.nth(5).getByRole('link')).toHaveAttribute('href',/alarmId=A-42/)
  await expect(report.getByText('M-3')).toHaveAttribute('href',/missionId=M-3/)
  await report.getByText('Events',{exact:true}).click()
  await expect(lines).toHaveCount(2)
  await report.getByText('Steps',{exact:true}).click()
  await expect(report.getByText('M-8')).toHaveAttribute('href',/missionId=M-8/)
  await report.locator('summary').first().click()
  await expect(report.getByText('loadId = PL-1')).toBeVisible()
  expect(requests).toHaveLength(1)
  await report.getByRole('link',{name:'Show on map'}).last().click()
  await expect(page).toHaveURL(/live.*mapId=m1.*nodeId=p2/)
  await expect(page.getByRole('complementary',{name:'Map object'})).toContainText('Dock')
  await expect(page.locator('.object-focus circle')).toBeVisible()
  expect(commands).toEqual([])
})

test('Execution paginates 1001 events, retries a failed page and stops on a repeated cursor', async ({page}) => {
  const { current } = await open(page)
  Object.assign(current, { state:'COMPLETED', finishedAt:at })
  let fail = true
  const cursors = []
  await page.route('**/api/fms/events?**', r=>{
    const params = new URL(r.request().url()).searchParams
    const before = params.get('before')
    cursors.push(before)
    if (before && fail) {
      fail = false
      return r.fulfill({status:503,json:{}})
    }
    const last = before ? Number(before)-1 : 1001
    const items = Array.from({length:Math.min(last,Number(params.get('limit')))},(_,i)=>({
      id:last-i,missionId:'M-2',robotId:'AMR-02',alarmId:null,at,source:'MISSION',type:'STATE',
      state:last-i===1001?'COMPLETED':'RUNNING',reason:'Record '+(last-i),
    }))
    const nextCursor = last > items.length ? String(items.at(-1).id) : null
    return r.fulfill({json:{items,nextCursor}})
  })
  // Completed missions have already left the active queue.
  await page.goto('missions?missionId=M-2')
  await button(page,'Execution').click()
  const report = page.locator('.execution')
  const more = button(report,'Load earlier events')
  const rows = report.locator('ol li')
  await expect(rows.last()).toContainText('Record 1001')
  await more.click()
  await expect(report.getByRole('alert')).toBeVisible()
  await expect(rows).toHaveCount(100)
  await button(report,'Retry').click()
  await expect(rows).toHaveCount(200)
  await page.route('**/api/fms/events?**',r=>r.fulfill({json:{items:[],nextCursor:'802'}}),{times:1})
  await more.click()
  await expect(report).toContainText('Repeated journal cursor')
  for (let n=3;n<=11;n++) {
    await more.click()
    await expect(rows).toHaveCount(Math.min(1001,n*100))
  }
  await expect(rows.first()).toContainText('Record 1')
  await expect(rows.last()).toContainText('Record 1001')
  await expect(more).toHaveCount(0)
  expect(cursors.slice(0,3)).toEqual([null,'902','902'])
})

test('Execution keeps legacy history and identifies missing targets on a modified published map', async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('fm.theme','light'))
  const { published, responses } = await open(page)
  published.waypoints = []
  responses['/api/fms/missions/M-2/events'].items = Array.from({length:1000},(_,i)=>({
    id:i+1,missionId:'M-2',robotId:null,at,type:'STATE',state:'QUEUED',
  }))
  await page.route('**/api/fms/events?**',r=>r.fulfill({status:404,json:{}}))
  const report = await openReport(page)
  await expect(report).toContainText('History may be incomplete')
  await report.getByText('Steps',{exact:true}).click()
  await expect(report).toContainText('Not on the published map')
  await expect(report.getByRole('link',{name:'Show on map'})).toHaveCount(1)
  await expect(report).toContainText('p1')
})

test('Execution receives late order and wait events for a finished mission', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.missions.pollSeconds', '1'))
  const { current, responses, commands } = await open(page)
  Object.assign(current, { state: 'COMPLETED', finishedAt: at })
  await page.goto('missions?missionId=M-2')
  await button(page, 'Execution').click()
  const report = page.locator('.execution')
  const lines = report.getByRole('list', { name: 'Execution history' })
  await expect(lines.locator('li')).toHaveCount(2)
  responses['/api/fms/missions/M-2/events'].items.push(
    { id: 3, at, missionId: current.id, robotId: current.robotId, type: 'WAIT_ENDED', waitId: 'w-5', reasonCode: 'TRAFFIC' },
    { id: 4, at, missionId: current.id, robotId: current.robotId, type: 'ORDER_ACCEPTED',
      commandId: 'cmd-8', orderId: 'order-2', orderUpdateId: 0, assignmentAttemptId: 'assignment-5' },
  )
  await expect(lines.getByText('Wait ended', { exact: true })).toBeVisible()
  await expect(lines.getByText(/Assignment assignment-5 · Command cmd-8 · Order order-2 · Update 0/)).toBeVisible()
  await expect(lines.locator('li')).toHaveCount(4)
  expect(commands).toHaveLength(0)
})

test('Execution marks interrupted updates and removes stale traffic and next mission hints', async ({page})=>{
  await page.addInitScript(()=>localStorage.setItem('fm.missions.pollSeconds','1'))
  const { current } = await open(page, { count: 1, configure: executionPair })
  const report = await openReport(page)
  await expect(report).toContainText('Returned to queue')
  await expect(report).toContainText('Waiting for traffic clearance')
  await expect(report.getByText('M-3')).toBeVisible()
  const fail = r=>r.fulfill({status:503,json:{}})
  await page.route('**/api/fms/missions/M-2',fail)
  await page.route('**/api/fms/events?**',fail)
  await expect(report).toContainText('Last known mission data')
  await expect(report).toContainText('Showing last known events')
  await expect(report).toContainText('Returned to queue')
  await expect(report).not.toContainText('Waiting for traffic clearance')
  await expect(report.getByText('M-3')).toHaveCount(0)
  current.currentStep = 1
  await page.unroute('**/api/fms/missions/M-2',fail)
  await page.unroute('**/api/fms/events?**',fail)
  await expect(report).toContainText('Step 2 / 2')
  await expect(report).not.toContainText('Showing last known events')
  await expect(report.getByText('M-3')).toHaveCount(0)
})

test('Execution opens the exact map for a shared node ID and releases focus on manual map change', async ({page})=>{
  const { current, responses } = await open(page,{extraMap:true})
  const other = responses['/api/fms/maps/other']
  other.waypoints = [{id:'p1',name:'Annex pickup',u:85,v:52}]
  current.mapId = other.id
  const report = await openReport(page)
  await report.getByText('Steps',{exact:true}).click()
  await expect(report).toContainText('Annex pickup')
  await report.getByRole('link',{name:'Show on map'}).click()
  const card = page.getByRole('complementary',{name:'Map object'})
  await expect(card).toContainText('Annex pickup')
  await page.locator('.map-picker').click()
  await page.locator('.n-base-select-option:visible').filter({hasText:'Workshop'}).click()
  await expect(page).not.toHaveURL(/nodeId=/)
  await expect(page.locator('.map-picker')).toContainText('Workshop')
  await expect(card).toHaveCount(0)
  await expect(page.locator('.object-focus')).toHaveCount(0)
})

test('Destination map builds an ordered mission without changing the map or sending before review', async ({page}) => {
  const {commands, published} = await open(page)
  published.waypoints[0].u = 40
  published.waypoints[0].v = 50
  published.stations[0].u = 145
  published.stations[0].v = 105
  published.waypoints.push({id:'B', name:'Buffer', u:95, v:50})
  published.edges = [{id:'AB', from:'p1', to:'B'}]
  published.stations[0].interactionNodeIds.push('B')
  const writes = []
  page.on('request', req => { if (req.method() !== 'GET') writes.push(req.url()) })
  await button(page, '+ Create mission').click()
  const canvas = page.locator('.mission-map')
  const target = id => canvas.locator('[data-node="' + id + '"]')
  const steps = page.locator('.builder .step')
  await target('p1').click()
  await button(page, '+ Actions').click()
  await button(page, '+ Pick').click()
  await page.getByPlaceholder('Optional load ID').fill('001')
  await target('p2').click()
  await button(page, '+ Actions').click()
  await button(page, '+ Drop').click()
  await page.getByPlaceholder('Optional load ID').fill('001')
  await target('p1').click()
  await expect(steps).toHaveCount(3)
  await expect(canvas.locator('.pin')).toHaveCount(2)
  await expect(button(canvas, 'Select step 3')).toHaveAttribute('aria-pressed','true')
  await button(canvas, 'Select step 1').click()
  await expect(steps.first()).toHaveClass(/selected/)
  await steps.first().getByTitle('Move down').click()
  await expect(button(canvas, 'Select step 2')).toHaveAttribute('aria-pressed','true')
  await steps.first().getByTitle('Move down').click()
  await steps.last().getByRole('button', {name:'Replace on map'}).click()
  await target('B').click()
  await expect(steps.last()).toContainText('Buffer')
  await expect(steps).toHaveCount(3)
  await expect(canvas.locator('.pin')).toHaveCount(3)
  await button(page, 'Review mission').click()
  const summary = page.getByRole('region',{name:'Mission summary'})
  await expect(summary).toContainText('Pickup')
  await expect(summary).toContainText('Dock')
  await expect(summary).toContainText('001')
  await expect(summary.locator('li')).toHaveCount(3)
  await button(page,'Edit mission').click()
  await expect(steps.first()).toContainText('pick')
  await steps.last().getByTitle('Remove step').click()
  await button(page, 'Review mission').click()
  expect(writes).toEqual([])
  await button(page,'Queue mission').click()
  await expect.poll(() => commands.length).toBe(1)
  expect(writes.map(url => new URL(url).pathname)).toEqual(['/api/fms/missions'])
  expect(commands[0].body.steps).toEqual(['pick','drop'].map((actionType,i) => ({
    nodeId: i ? 'p2' : 'p1', actions:[{actionType, blockingType:'HARD', actionParameters:[{key:'loadId',value:'001'}]}],
  })))
})

test('Destination map handles zoom, dragging, ambiguous hits and forbidden points', async ({page}) => {
  const {published,commands} = await open(page)
  published.waypoints.push({id:'A',u:50,v:60}, {id:'T',u:105,v:68,compassNode:{version:1,usage:'transit'}})
  await button(page, '+ Create mission').click()
  const canvas = page.locator('.mission-map')
  const svg = canvas.locator('svg.surface')
  const blocked = canvas.locator('[data-node="T"]')
  await blocked.click()
  await expect(canvas.locator('.choices')).toContainText('Transit point')
  await button(canvas,'Dismiss selection').click()
  // The first render precedes ResizeObserver. Capture the fitted viewport after layout.
  const start = await svg.getAttribute('viewBox')
  const box = await blocked.boundingBox()
  await page.mouse.move(box.x+7,box.y+7)
  await page.mouse.down()
  await page.mouse.move(box.x+70,box.y+37,{steps:5})
  await page.mouse.up()
  await expect(svg).not.toHaveAttribute('viewBox', start)
  const panned = await svg.getAttribute('viewBox')
  await page.mouse.wheel(0,-130)
  await expect(svg).not.toHaveAttribute('viewBox', panned)
  await button(canvas,'Fit map').click()
  await expect(svg).toHaveAttribute('viewBox', start)
  await expect(canvas.locator('.pin')).toHaveCount(0)
  await canvas.locator('[data-node="A"]').click()
  await expect(canvas.locator('.choices button')).toHaveCount(3)
  await canvas.locator('.choices div').filter({hasText:'Dock'}).getByRole('button').click()
  await expect(page.locator('.step')).toContainText('Dock')
  await canvas.locator('.n-select').click()
  await page.keyboard.type('Pickup')
  await page.locator('.n-base-select-option:visible').filter({hasText:'Pickup'}).click()
  await expect(page.locator('.step')).toHaveCount(1)
  await button(canvas,'Add step 2').click()
  await expect(page.locator('.step').last()).toContainText('Pickup')
  expect(commands).toHaveLength(0)
})

test('Destination map keeps legacy points and the list usable at narrow widths', async ({page}) => {
  await page.setViewportSize({width:360,height:720})
  const {published,commands} = await open(page)
  published.stations = []
  await button(page,'+ Create mission').click()
  const canvas = page.locator('.mission-map')
  const initial = await canvas.boundingBox()
  await button(canvas, 'Expand map').click()
  await expect(page.locator('.panel')).toBeHidden()
  expect((await canvas.boundingBox()).height).toBeGreaterThan(initial.height)
  await canvas.locator('[data-node="p1"]').click()
  await button(canvas, 'Show steps').click()
  await expect(page.locator('.step')).toContainText('Pickup')
  await expect(canvas.locator('.pin')).toHaveCount(1)
  expect(await page.locator('.builder').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  await button(page,'Review mission').click()
  await expect(page.getByRole('region',{name:'Mission summary'})).toContainText('Pickup')
  expect(commands).toHaveLength(0)
})

test('Destination map requires a new review when the published version changes', async ({page}) => {
  const {published,commands} = await open(page)
  await button(page, '+ Create mission').click()
  await page.locator('[data-node="p1"]').click()
  await button(page, 'Review mission').click()
  await expect(page.getByRole('region',{name:'Mission summary'})).toContainText('v1')
  published.version = 2
  published.waypoints[0].name = 'Renamed station approach'
  await button(page, 'Queue mission').click()
  await expect(page.locator('.builder')).toContainText('Map or steps changed')
  await expect(page.locator('.step')).toContainText('Renamed station approach')
  expect(commands).toHaveLength(0)
  await button(page, 'Review mission').click()
  await expect(page.getByRole('region',{name:'Mission summary'})).toContainText('v2')
  await button(page, 'Queue mission').click()
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0].body.steps).toEqual([{nodeId:'p1',actions:[]}])
})

test('Monitor filters 1000 missions without fetching individual jobs or routes', async ({ page }) => {
  // Keep the queue past its two-minute limit and the running step below five,
  // regardless of the duration of earlier scenarios in this worker.
  await page.clock.setFixedTime(new Date(Date.parse(at) + 180_000))
  await page.addInitScript(() => localStorage.setItem('fm.missions.pollSeconds', '30'))
  const reads = []
  page.on('request', req => {
    const path = new URL(req.url()).pathname
    if (/^\/api\/fms\/(missions\/|routes)/.test(path)) reads.push(path)
  })
  const { commands, queries } = await open(page, { count: 999, configure({ queued }) {
    queued[42].steps = [{ nodeId: 'p1' }, { nodeId: 'middle-42' }, { nodeId: 'p2' }]
  } })
  const filters = page.getByRole('group', { name: 'Mission monitoring' })
  await expect(page.locator('tbody tr')).toHaveCount(1000)
  expect(queries).toHaveLength(5)
  expect(reads).toEqual([])
  await button(filters, 'Unassigned 999').click()
  await expect(page.locator('tbody tr')).toHaveCount(999)
  await expect(button(filters, 'Attention 999')).toBeVisible()
  await page.getByRole('textbox', { name: /Search missions by ID/ }).fill('MIDDLE-42')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await button(page, 'Q-42').click()
  const details = page.getByRole('dialog', { name: 'Mission details' })
  await expect(details).toContainText('Waiting for assignment')
  await expect(details.getByText('Show on map')).toHaveCount(0)
  await details.getByRole('link', { name: 'Show destination' }).click()
  await expect(page).toHaveURL(/mapId=m1&nodeId=p1/)
  await expect(page.getByRole('complementary', { name: 'Map object' })).toContainText('Pickup')
  expect(commands).toEqual([])
})

test('Monitor links a confirmed pair, tracks requeue and suppresses stale warnings', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('fm.missions.pollSeconds', '1')
    localStorage.setItem('fm.theme', 'light')
  })
  const { commands, responses } = await open(page, { count: 1, configure({ current, queued, responses }) {
    assignedPair({ current, queued, responses })
    current.yieldFrom = 'p0'
    current.transitYield = { waitingMissionId: 'M-84' }
    current.startedAt = current.createdAt = current.assignedAt = new Date(Date.now() - 960000).toISOString()
  } })
  const filters = page.getByRole('group', { name: 'Mission monitoring' })
  const details = page.getByRole('dialog', { name: 'Mission details' })
  await expect(page.locator('tbody')).toContainText('System move')
  await expect(page.locator('tbody')).toContainText('Next · after M-2')
  await expect(button(filters, 'Long running 1')).toBeVisible()
  await expect(button(filters, 'Traffic wait 1')).toBeVisible()
  await button(filters, 'Waiting to start 1').click()
  await button(page, 'Q-0').click()
  await expect(details).toContainText('Waiting for previous mission')
  await details.getByRole('link', { name: 'M-2' }).click()
  await expect(details).toContainText('Next mission')
  await expect(details).toContainText('Clearing route for M-84')
  await expect(details).toContainText('Current step')
  Object.assign(responses['/api/fms/missions/Q-0'], { state: 'QUEUED', robotId: null, assignedAt: null })
  await expect(button(filters, 'Unassigned 1')).toBeVisible()
  await expect(details).not.toContainText('Next mission')
  await button(filters, 'Traffic wait 1').click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.locator('tbody .late')).toContainText('Execution time')
  await page.route('**/api/fms/missions?**', r => r.fulfill({ status: 503, json: {} }))
  await expect(page.getByText(/Showing the last known queue/)).toBeVisible()
  await expect(filters.getByText(/Attention/)).toBeDisabled()
  await expect(page.locator('tbody .late')).toHaveCount(0)
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(details).not.toContainText('Waiting for traffic clearance')
  await page.unroute('**/api/fms/missions?**')
  await expect(button(filters, 'Traffic wait 1')).toBeEnabled()
  await expect(details).toContainText('Waiting for traffic clearance')
  expect(commands).toEqual([])
})

test('Monitor persists independent warning limits and restores defaults', async ({ page }) => {
  // Keep the queued mission overdue while the running step is below its five-minute limit.
  await page.clock.setFixedTime(new Date(Date.parse(at) + 180_000))
  await page.addInitScript(() => localStorage.setItem('fm.theme', 'dark'))
  const { commands } = await open(page, { count: 1 })
  await expect(button(page, 'Attention 1')).toBeVisible()
  await page.getByRole('link', { name: 'Warning limits' }).click()
  const limit = page.getByLabel('Unassigned age', { exact: true })
  await expect(limit).toHaveValue('2')
  await limit.fill('0')
  await limit.blur()
  await expect(page.getByText('Off', { exact: true })).toBeVisible()
  await page.reload()
  await expect(limit).toHaveValue('0')
  await expect(page.getByLabel('Current step', { exact: true })).toHaveValue('5')
  await page.goto('missions')
  await expect(button(page, 'Attention 0')).toBeVisible()
  await page.getByRole('link', { name: 'Warning limits' }).click()
  await button(page, 'Restore defaults').click()
  await expect(limit).toHaveValue('2')
  expect(commands).toEqual([])
})
