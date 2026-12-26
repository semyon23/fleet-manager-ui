import { test, expect } from '@playwright/test'

const at = '2026-01-01T10:00:00Z'
const map = { id: 'm1', name: 'Workshop', width: 200, height: 160, version: 1, meta: { resolution: 0.1, origin: [0, 0] } }
const robot = {
  id: 'AMR-02', name: 'Lift', manufacturer: 'KTC', serialNumber: '02', labels: { zone: 'A' },
  lifecycle: 'ACTIVE', availability: { state: 'BUSY' }, createdAt: at, updatedAt: at, graphPosition: null, info: null,
  status: {
    connection: 'ONLINE', operatingMode: 'AUTOMATIC', localized: true, pose: { mapId: map.id, x: 2, y: 1, theta: 0 },
    driving: false, paused: false, missionId: 'M-2', lastNodeId: 'p1', lastStateAt: at, factsheetReceivedAt: null,
    power: { stateOfCharge: 70.7, charging: false, voltage: null, range: null },
    safety: { emergencyStop: 'NONE', fieldViolation: false },
  },
}
const mission = {
  id: 'M-2', robotId: robot.id, name: 'Lift pallet', mapId: map.id, priority: 'NORMAL', state: 'RUNNING',
  requestedRobotId: null, currentStep: 0, steps: [{ nodeId: 'p2' }],
  stepStates: [{ state: 'RUNNING', startedAt: at, finishedAt: null, waitingForTraffic: true }],
  error: null, createdBy: null, createdAt: at, startedAt: at, assignedAt: at, finishedAt: null, updatedAt: at,
}
const alarm = {
  id: 'a1', title: 'Lift warning', detail: 'Load sensor', source: 'ROBOT', severity: 'WARNING', code: 'LIFT',
  robotId: robot.id, missionId: 'M-2', active: true, createdAt: at, clearedAt: null, acknowledgedAt: null, acknowledgedBy: null,
}

async function open(page) {
  const fleet = [structuredClone(robot), { ...robot, id: 'AMR-01', serialNumber: '01', name: 'New', status: null, availability: null }]
  const commands = []
  const responses = {
    '/api/health': { status: 'OK' }, '/api/fms/maps': [map], '/api/fms/maps/m1': map,
    '/api/fms/routes': { items: [] }, '/api/fms/robots': fleet, '/api/fms/robots/AMR-02': fleet[0],
    '/api/fms/alarms': { items: [alarm, { ...alarm, id: 'a2' }, { ...alarm, id: 'a3', robotId: null, title: 'System alarm' }], nextCursor: null },
    '/api/fms/events': { items: [], nextCursor: null }, '/api/fms/missions': { items: [mission], nextCursor: null },
    '/api/fms/missions/M-2': mission, '/api/fms/missions/M-2/events': { items: [] },
  }
  await page.addInitScript(() => sessionStorage.setItem('fm.demo.signedIn', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    if (req.method() === 'GET') return Object.hasOwn(responses, pathname)
      ? route.fulfill({ json: responses[pathname] }) : route.fulfill({ status: 404 })
    commands.push([req.method(), pathname, req.postDataJSON()])
    if (req.method() === 'PATCH') return route.fulfill({ json: Object.assign(fleet[0], req.postDataJSON()) })
    if (req.method() === 'DELETE') {
      if (!searchParams.has('force')) return route.fulfill({ status: 409, json: { code: 'ROBOT_BUSY', message: 'Mission in progress' } })
      return route.fulfill({ status: 202, json: fleet.shift() })
    }
    if (pathname === '/api/fms/robots') {
      const created = { ...fleet[1], ...req.postDataJSON() }
      fleet.push(created)
      return route.fulfill({ status: 201, json: created })
    }
    return route.fulfill({ status: 202, json: {} })
  })
  await page.goto('robots')
  await expect(page.locator('tbody tr')).toHaveCount(2)
  return { fleet, commands }
}

test('Fleet filters, integer charge, sorting, diagnostics and contextual navigation', async ({ page }) => {
  await open(page)
  const rows = page.locator('tbody tr')
  await expect(rows.first()).not.toContainText('0%')
  await page.getByRole('button', { name: 'Robot', exact: true }).click()
  await expect(rows.first()).toContainText('AMR-02')
  await page.getByRole('button', { name: 'With alarms (1)' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('71%')
  await expect(rows.locator('td').last()).toHaveText('2')
  await page.getByPlaceholder('Search by ID or name').fill('new')
  await expect(rows).toHaveCount(0)
  await page.getByPlaceholder('Search by ID or name').fill('LIFT')
  await rows.click()
  const details = page.getByRole('complementary', { name: 'Robot details' })
  await expect(details).toContainText('Waiting for traffic clearance')
  await details.getByText('Diagnostics').click()
  const dialog = page.getByRole('dialog')
  for (const [tab, text] of [['Connection', 'amr/v3/KTC/02'], ['Navigation', '2.00, 1.00 m'], ['Mission', 'Lift pallet'], ['Alarms', 'Load sensor']]) {
    await dialog.locator('.n-tabs-tab').filter({ hasText: tab }).click()
    await expect(dialog).toContainText(text)
  }
  await page.keyboard.press('Escape')
  await details.getByText('Show on map').click()
  await expect(page.locator('#live-map-robot-details h2')).toHaveText(robot.id)
  await page.goBack()
  await expect(page.getByPlaceholder('Search by ID or name')).toHaveValue('LIFT')
  await expect(page.locator('th').first()).toHaveAttribute('aria-sort', 'descending')
  await expect(rows).toHaveCount(1)
  await rows.getByRole('button', { name: robot.id }).press('Escape')
  await expect(details).toBeHidden()
  await rows.click()
  await details.getByText('Open mission').click()
  await expect(dialog).toContainText(mission.name)
  await page.goBack()
  await details.getByText('Alarms', { exact: true }).click()
  await expect(page.getByText(alarm.title, { exact: true })).toHaveCount(2)
  await expect(page.getByText('System alarm')).toHaveCount(0)
  await page.getByText('Robot · AMR-02').click()
  const request = page.waitForRequest(r => r.url().includes('/fms/events?'))
  await details.getByText('Journal').click()
  expect(new URL((await request).url()).searchParams.get('robotId')).toBe(robot.id)
})

test('Fleet sends commands only on request, preserves identity and confirms busy deletion', async ({ page }) => {
  const { commands } = await open(page)
  await page.getByText('AMR-01', { exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeDisabled()
  await page.locator('tbody').getByText('AMR-02').click()
  const button = name => page.getByRole('button', { name, exact: true })
  await button('Pause').click()
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0].slice(0, 2)).toEqual(['POST', '/api/fms/robots/AMR-02/pause'])
  await expect(button('Resume')).toHaveCount(0)
  await button('Configuration').click()
  await expect(page.getByRole('dialog').locator('input:disabled')).toHaveCount(3)
  await page.getByPlaceholder('Defaults to ID').fill('Transfer')
  await page.getByPlaceholder('Value', { exact: true }).fill('B')
  await button('Save').click()
  await expect(page.locator('tbody')).toContainText('Transfer')
  expect(commands[1]).toEqual(['PATCH', '/api/fms/robots/AMR-02', { name: 'Transfer', labels: { zone: 'B' } }])
  await button('Configuration').click()
  await button('Delete robot').click()
  await button('Delete').click()
  await expect(button('Delete and cancel mission')).toBeVisible()
  expect(commands).toHaveLength(3)
  await button('Delete and cancel mission').click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  expect(commands).toHaveLength(4)
})

test('Registration validates MQTT identity and duplicate label keys before posting', async ({ page }) => {
  const { commands } = await open(page)
  await page.getByText('+ Register robot').click()
  const modal = page.getByRole('dialog')
  const register = modal.getByRole('button', { name: 'Register', exact: true })
  await modal.getByPlaceholder('amr-01').fill('AMR-03')
  await modal.getByPlaceholder('ktc').fill('KTC')
  await modal.getByPlaceholder('amr1').fill('x/#')
  await register.click()
  await expect(modal.getByRole('alert')).toContainText('MQTT')
  await modal.getByPlaceholder('amr1').fill('03')
  for (let i = 0; i < 2; i++) {
    await modal.getByText('+ Add label').click()
    await modal.getByPlaceholder('Key', { exact: true }).nth(i).fill('zone')
  }
  await register.click()
  await expect(modal.getByRole('alert')).toContainText('unique')
  expect(commands).toHaveLength(0)
  await modal.getByRole('button', { name: 'Remove label 2' }).click()
  await register.click()
  await expect(page.locator('aside h2')).toHaveText('AMR-03')
  expect(commands).toEqual([['POST', '/api/fms/robots', { id: 'AMR-03', manufacturer: 'KTC', serialNumber: '03', labels: { zone: '' } }]])
})

test('Fleet combines selectors and follows changes in confirmed robot status', async ({ page }) => {
  const { fleet, commands } = await open(page)
  for (const [field, option] of [['All maps', 'Workshop'], ['All modes', 'AUTOMATIC'], ['All states', 'Busy']]) {
    await page.locator('.filters .n-select').filter({ hasText: field }).click()
    await page.locator('.n-base-select-option').filter({ hasText: option }).click()
    await page.keyboard.press('Escape')
  }
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.locator('tbody tr').click()
  fleet[0].status.paused = true
  fleet[0].availability.state = 'PAUSED'
  await expect(page.locator('tbody tr')).toHaveCount(0)
  await expect(page.locator('aside')).toContainText('Outside current filters')
  await page.getByRole('button', { name: 'Resume', exact: true }).click()
  await expect.poll(() => commands.length).toBe(1)
  expect(commands[0].slice(0, 2)).toEqual(['POST', '/api/fms/robots/AMR-02/resume'])
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
})

test('Fleet updates automatically and the browser remembers the interval from General settings', async ({ page }) => {
  const { fleet } = await open(page)
  await expect(page.getByRole('switch')).toHaveCount(0)
  await expect(page.getByText('Updates paused')).toHaveCount(0)
  await page.getByRole('link', { name: /Settings$/ }).click()
  await page.getByText('General', { exact: true }).click()
  const interval = page.locator('[aria-labelledby="fleet-interval"]')
  await expect(interval.getByRole('radio', { name: '5 s', exact: true })).toBeChecked()
  const fast = interval.getByRole('radio', { name: '1 s', exact: true })
  await interval.locator('label').filter({ hasText: /^1 s$/ }).click()
  await expect(fast).toBeChecked()
  await page.reload()
  await page.getByText('General', { exact: true }).click()
  await expect(fast).toBeChecked()
  await page.getByRole('navigation').getByRole('link', { name: 'Robots', exact: true }).click()
  await expect(page.locator('tbody')).toContainText('71%')
  fleet[0].status.power.stateOfCharge = 69
  await expect(page.locator('tbody')).toContainText('69%', { timeout: 3500 })
})
