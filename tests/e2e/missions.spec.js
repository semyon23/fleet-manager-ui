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

async function open(page, { count = 0, loseResponse = false, extraMap = false } = {}) {
  const commands = []
  const queries = []
  const queued = Array.from({ length: count }, (_, i) => ({
    ...mission, id: 'Q-' + i, name: 'Move ' + i, priority: 'NORMAL', state: 'QUEUED',
    currentStep: null, startedAt: null, assignedAt: null, stepStates: [], robotId: null,
  }))
  const current = structuredClone(mission)
  const past = { ...mission, id: 'M-9', name: 'Previous', state: 'CANCELED', currentStep: null, finishedAt: at }
  const responses = {
    '/api/health': { status: 'OK' }, '/api/fms/maps': [map], '/api/fms/maps/m1': { ...map,
      waypoints: [{ id: 'p1', name: 'Pickup', u: 1, v: 2 }],
      stations: [{ id: 'p2', name: 'Dock', kind: 'loading', u: 50, v: 60, interactionNodeIds: ['p1'] }] },
    '/api/fms/routes': { items: [] }, '/api/fms/robots': [], '/api/fms/events': { items: [], nextCursor: null },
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
    const other = { ...map, id:'other', name:'Annex', waypoints:[{id:'P3',u:25,v:35}] }
    responses['/api/fms/maps'] = [map,other]
    responses['/api/fms/maps/other'] = other
  }
  await page.addInitScript(() => sessionStorage.setItem('fm.demo.signedIn', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    if (req.method() === 'POST') {
      commands.push({ pathname, body: req.postDataJSON() })
      if (pathname === '/api/fms/missions/M-2/cancel') {
        current.state = 'CANCELING'
        return route.fulfill({ status: 202, json: current })
      }
      if (pathname !== '/api/fms/missions') return route.fulfill({ status: 404 })
      const body = req.postDataJSON()
      const created = { ...current, ...body, state: 'QUEUED', robotId: null, currentStep: null, stepStates: [], startedAt: null, assignedAt: null }
      responses[pathname + '/' + body.id] = created
      if (loseResponse && commands.length === 1) return route.abort('failed')
      return route.fulfill({ json: created })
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
  return { commands, current, queries, published:responses['/api/fms/maps/m1'] }
}

test('Current follows cursors, filters and opens execution for the selected mission', async ({ page }) => {
  await open(page, { count: 200 })
  await expect(page.locator('tbody tr')).toHaveCount(201)
  await button(page, 'Priority').click()
  await expect(page.locator('tbody tr').first()).toContainText('M-2')
  await page.getByRole('button', { name: /Running 1/ }).click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.getByPlaceholder('Search by ID or name').fill('pallet')
  await button(page, 'M-2').click()
  const details = page.getByRole('dialog', { name: 'Mission details' })
  await expect(details).toContainText('Waiting for traffic clearance')
  await expect(details.getByText('Show on map')).toHaveAttribute('href', /robotId=AMR-02/)
  await expect(details.getByText('Robot details')).toHaveAttribute('href', /robots.*robotId=AMR-02/)
  await button(details, 'Execution').click()
  await page.locator('.n-tabs-tab').filter({ hasText: 'Steps' }).click()
  await expect(page.locator('.execution')).toContainText('PL-1')
  await expect(page.locator('.execution a')).toHaveText('M-1')
  await page.locator('.n-tabs-tab').filter({ hasText: 'Timeline' }).click()
  await expect(page.locator('.execution')).toContainText('Returned to queue')
  await page.keyboard.press('Escape')
  await details.getByText('Events', { exact: true }).click()
  await expect(page).toHaveURL(/events.*missionId=M-2/)
  await expect(page.getByText('Mission · M-2')).toBeVisible()
  await page.goBack()
  await expect(details).toContainText('Lift pallet')
  await expect(page.getByPlaceholder('Search by ID or name')).toHaveValue('pallet')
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
  await page.getByPlaceholder('Search loaded ID or name').fill('Previous')
  await button(page, 'Load more').click()
  await button(page, 'M-9').click()
  expect(queries.at(-1).before).toBe('history-page')
  await expect(page.getByRole('dialog')).toContainText('Operator request')
  await button(page, 'Create from mission').click()
  await page.getByPlaceholder('Mission name (optional)').fill('Repeat')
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
  const { commands } = await open(page, { loseResponse: true })
  await button(page, '+ Create mission').click()
  await button(page, 'Queue mission').click()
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
  await button(page, '+ loadId').click()
  await page.getByPlaceholder('Value').fill('001')
  await button(page, 'Queue mission').click()
  await expect(button(page, 'Retry request')).toBeVisible()
  await page.reload()
  await button(page, '+ Create mission').click()
  await button(page, 'Retry request').click()
  await expect.poll(() => commands.length).toBe(2)
  expect(commands[0].body.steps.map(s => s.nodeId)).toEqual(['p2', 'p1'])
  expect(commands[0].body.steps[0].actions[0].actionParameters[0].value).toBe('001')
  expect(commands[0].body.id).toMatch(/^m-[a-f0-9]+$/)
  expect(commands[1]).toEqual(commands[0])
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
  const send = button(page,'Queue mission')
  await expect(send).toBeEnabled()
  published.version++
  published.waypoints[0].compassNode = {version:1,usage:'waypoint',missionDestination:'forbidden'}
  await send.click()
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
  await expect(button(page,'Queue mission')).toBeDisabled()
  expect(commands).toHaveLength(0)
})
