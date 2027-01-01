import { test, expect } from '@playwright/test'

const at = '2026-01-01T10:00:00Z'
const map = { id: 'm1', name: 'Workshop', width: 200, height: 160, version: 1, meta: { resolution: 0.1, origin: [0, 0] } }
const robot = {
  id: 'AMR-02', name: 'Lift', manufacturer: 'KTC', serialNumber: '02', labels: { zone: 'A' },
  registrationId: 'reg-02', configRevision: 1,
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

async function open(page, configure) {
  const fleet = [structuredClone(robot), { ...robot, id: 'AMR-01', registrationId: 'reg-01',
    serialNumber: '01', name: 'New', status: null, availability: null }]
  fleet[0].status.lastStateAt = new Date().toISOString()
  const commands = []
  const receipts = new Map()
  const responses = {
    '/api/health': { status: 'OK' }, '/api/fms/maps': [map], '/api/fms/maps/m1': { ...map, waypoints: [], edges: [] },
    '/api/fms/routes': { items: [] }, '/api/fms/robots': fleet, '/api/fms/robots/AMR-02': fleet[0],
    '/api/fms/alarms': { items: [alarm, { ...alarm, id: 'a2' }, { ...alarm, id: 'a3', robotId: null, title: 'System alarm' }], nextCursor: null },
    '/api/fms/events': { items: [], nextCursor: null }, '/api/fms/missions': { items: [mission], nextCursor: null },
    '/api/fms/missions/M-2': mission, '/api/fms/missions/M-2/events': { items: [] },
  }
  configure?.(responses, fleet)
  await page.addInitScript(() => sessionStorage.setItem('fm.gateway.intro', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', route => {
    const req = route.request()
    const { pathname, searchParams } = new URL(req.url())
    if (req.method() === 'GET') {
      if (pathname.startsWith('/api/fms/commands')) {
        const key = searchParams.get('requestId')
        const receipt = key ? receipts.get(key) : [...receipts.values()].find(c => pathname.endsWith('/' + c.commandId))
        return receipt ? route.fulfill({ json: receipt }) : route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } })
      }
      if (pathname.endsWith('/recovery-assessment')) {
        const robot = fleet.find(r => pathname === '/api/fms/robots/' + r.id + '/recovery-assessment')
        if (!robot) return route.fulfill({ status: 404 })
        if (searchParams.get('expectedRegistrationId') !== robot.registrationId) return route.fulfill({ status: 409, json: { code: 'REGISTRATION_CHANGED' } })
        return route.fulfill({ json: assessmentFor(robot, responses) })
      }
      return Object.hasOwn(responses, pathname) ? route.fulfill({ json: responses[pathname] }) : route.fulfill({ status: 404 })
    }
    commands.push([req.method(), pathname, req.postDataJSON()])
    if (req.method() === 'PATCH') {
      if (searchParams.get('expectedRegistrationId') !== fleet[0].registrationId) return route.fulfill({ status: 409, json: { code: 'REGISTRATION_CHANGED' } })
      return route.fulfill({ json: Object.assign(fleet[0], req.postDataJSON(), { configRevision: fleet[0].configRevision + 1 }) })
    }
    if (req.method() === 'DELETE') {
      if (searchParams.get('expectedRegistrationId') !== fleet[0].registrationId) return route.fulfill({ status: 409, json: { code: 'REGISTRATION_CHANGED' } })
      if (fleet[0].status?.missionId) return route.fulfill({ status: 409, json: {
        code: 'ADDRESSED_MISSIONS', message: 'Mission in progress', details: { ids: [fleet[0].status.missionId] },
      } })
      return route.fulfill({ status: 202, json: fleet.shift() })
    }
    if (pathname === '/api/fms/robots') {
      const created = { ...fleet[1], ...req.postDataJSON(), registrationId: 'reg-created-' + fleet.length }
      fleet.push(created)
      return route.fulfill({ status: 201, json: created })
    }
    const operation = pathname.split('/').at(-1).toUpperCase()
    const requestId = req.headers()['idempotency-key']
    if (!requestId || !['PAUSE', 'RESUME', 'POSITION'].includes(operation)) return route.fulfill({ status: 404 })
    const receipt = { robotId: fleet[0].id, registrationId: fleet[0].registrationId,
      requestId, commandId: 'op-' + requestId, operation, commandStatus: 'SENT' }
    receipts.set(requestId, receipt)
    return route.fulfill({ status: 202, json: receipt })
  })
  await page.goto('robots')
  await expect(page.locator('tbody tr')).toHaveCount(2)
  return { fleet, commands, receipts }
}

function assessmentFor(robot, responses) {
  const map = responses['/api/fms/maps/' + robot.assignedMapId]
  const status = robot.status
  const fresh = status?.connection === 'ONLINE'
  const permit = allowed => ({ allowed: !!allowed, reasonCode: allowed ? null : 'INVALID_STATE' })
  return {
    robotId: robot.id, registrationId: robot.registrationId, stage: fresh ? 'READY' : 'AWAITING_STATE', fresh,
    assessmentId: [robot.registrationId, robot.assignedMapId, map?.version, status?.paused, status?.missionId].join('/'),
    mapId: map?.id ?? null, mapVersion: map?.version ?? null, mapInstanceId: map?.mapInstanceId ?? null,
    actions: { pause: permit(fresh && !status.paused), resume: permit(fresh && status.paused),
      position: permit(fresh && map && !status.driving && !status.missionId) },
  }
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
  await page.getByPlaceholder('Robot, serial, label or load ID').fill('new')
  await expect(rows).toHaveCount(0)
  await page.getByPlaceholder('Robot, serial, label or load ID').fill('LIFT')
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
  await expect(page.getByPlaceholder('Robot, serial, label or load ID')).toHaveValue('LIFT')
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

test('Fleet sends explicit commands, keeps identity and shows missions blocking deletion', async ({ page }) => {
  const { commands, fleet } = await open(page)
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
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('addressed missions')
  await expect(page.getByRole('dialog').getByRole('link', { name: 'M-2' })).toBeVisible()
  expect(commands).toHaveLength(3)
  fleet[0].status.missionId = null
  await button('Delete robot').click()
  await button('Delete').click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  expect(commands).toHaveLength(4)
})

test('Registration stays disabled without confirmed work map support', async ({ page }) => {
  const { commands } = await open(page)
  await page.getByText('+ Register robot').click()
  const modal = page.getByRole('dialog')
  await expect(modal).toContainText('Map assignment is unavailable on this server')
  await expect(modal.getByRole('button', { name: 'Register', exact: true })).toBeDisabled()
  expect(commands).toHaveLength(0)
})

test('Registration validates MQTT identity and duplicate label keys before posting', async ({ page }) => {
  const { commands } = await open(page, enableMaps)
  await page.getByText('+ Register robot').click()
  const modal = page.getByRole('dialog')
  const register = modal.getByRole('button', { name: 'Register', exact: true })
  await selectMap(page, 'Annex')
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
  expect(commands).toEqual([['POST', '/api/fms/robots',
    { id: 'AMR-03', manufacturer: 'KTC', serialNumber: '03', labels: { zone: '' }, assignedMapId: 'm2' }]])
})

test('Fleet combines selectors and follows changes in confirmed robot status', async ({ page }) => {
  const now = new Date()
  await page.clock.setFixedTime(now)
  const { fleet, commands } = await open(page, (_, robots) => {
    robots[0].status.lastStateAt = now.toISOString()
  })
  for (const [field, option] of [['All maps', 'Workshop'], ['All modes', 'AUTOMATIC'], ['All states', 'Busy']]) {
    const filter = page.locator('.filters .n-select').filter({ hasText: field })
    await filter.locator('[tabindex="0"]').press('ArrowDown')
    const choice = page.locator('.n-base-select-option:visible').getByText(option, { exact: true })
    await expect(choice).toBeVisible()
    await choice.click()
    if (field === 'All states') await page.keyboard.press('Escape')
    await expect(choice).toBeHidden()
  }
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.locator('tbody tr').click()
  fleet[0].status.paused = true
  fleet[0].availability.state = 'PAUSED'
  now.setSeconds(now.getSeconds() + 1)
  fleet[0].status.lastStateAt = now.toISOString()
  await page.clock.setFixedTime(now)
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

const passport = {
  manufacturer: 'KTC', serialNumber: '02', version: '3.0.0',
  typeSpecification: {
    seriesName: 'Carrier 800', mobileRobotClass: 'CARRIER', mobileRobotKinematics: 'DIFF',
    localizationTypes: ['NATURAL'], navigationTypes: ['AUTONOMOUS'], supportedZones: ['SPEED_LIMIT'], maximumLoadMass: 800,
  },
  physicalParameters: {
    length: 1.24, width: 0.84, minimumHeight: 0.28, maximumHeight: 0.51,
    minimumSpeed: 0, maximumSpeed: 1.6, minimumAngularSpeed: 0, maximumAngularSpeed: 1.2,
    maximumAcceleration: 0.9, maximumDeceleration: 1.1,
  },
  loadSpecification: { loadPositions: ['deck'], loadSets: [{
    setName: 'DEFAULT', loadType: 'Euro pallet', maximumWeight: 720, pickTime: 6, dropTime: 4,
    minimumLoadhandlingHeight: 0.1, maximumLoadhandlingHeight: 0.8,
    minimumLoadhandlingDepth: 0.2, maximumLoadhandlingDepth: 0.6,
    minimumLoadhandlingTilt: -0.15, maximumLoadhandlingTilt: 0.25,
    maximumSpeed: 1.2, maximumAcceleration: 0.6, maximumDeceleration: 0.8,
    loadDimensions: { length: 1.2, width: 0.8, height: 1.1 },
    boundingBoxReference: { x: -0.1, y: 0, z: 0.35, theta: 0 },
  }] },
  mobileRobotGeometry: { envelopes2d: [{ envelope2dId: 'mechanical', description: 'Unloaded chassis',
    vertices: [{ x: -0.5, y: -0.42 }, { x: 0.64, y: -0.42 }, { x: 0.74, y: -0.32 },
      { x: 0.74, y: 0.32 }, { x: 0.64, y: 0.42 }, { x: -0.5, y: 0.42 }] }] },
  mobileRobotConfiguration: {
    versions: [{ key: 'softwareVersion', value: '1.4.2' }],
    batteryCharging: { criticalLowChargingLevel: 10, minimumDesiredChargingLevel: 25.2, maximumDesiredChargingLevel: 89.9 },
  },
  protocolFeatures: {
    optionalParameters: [
      { parameter: 'order.edges.maximumSpeed', support: 'SUPPORTED' },
      { parameter: 'order.nodes.nodePosition', support: 'REQUIRED' },
    ],
    mobileRobotActions: [{
      actionType: 'pick', actionDescription: 'Pick a pallet', actionScopes: ['NODE'], blockingTypes: ['HARD'],
      pauseAllowed: true, cancelAllowed: false, actionResult: 'Picked load ID',
      actionParameters: [{ key: 'loadId', valueDataType: 'STRING', isOptional: false }],
    }, { actionType: 'startCharging', actionScopes: ['INSTANT', 'NODE'] }],
  },
}

for (const theme of ['light', 'dark']) {
  test('Robot factsheet, power and read-only actions · ' + theme, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.addInitScript(mode => {
      localStorage.setItem('fm.theme', mode)
      localStorage.setItem('fm.fleet.pollSeconds', '1')
    }, theme)
    const { fleet, commands } = await open(page)
    let count = 0
    const data = structuredClone(passport)
    await page.route('**/robots/AMR-02/factsheet', route => {
      count++
      return route.fulfill({ json: data })
    })
    Object.assign(fleet[0].status.power, { voltage: 48.6, range: 3420 })
    fleet[0].status.factsheetReceivedAt = at
    fleet[0].status.loads = [{ loadId: 'PAL-42', loadType: 'EPAL' }]
    await page.getByPlaceholder('Robot, serial, label or load ID').fill('pal-42')
    await page.locator('tbody').getByText('AMR-02').click()
    await page.getByRole('button', { name: 'Diagnostics' }).click()
    const dialog = page.getByRole('dialog')
    const tab = name => dialog.locator('.n-tabs-tab').filter({ hasText: name }).click()
    await expect(dialog).toContainText('48.6 V')
    await expect(dialog).toContainText('3420 m')
    expect(count).toBe(0)
    await tab('Specifications')
    await expect(dialog).toContainText('Carrier 800')
    await expect(dialog).toContainText('1.4.2')
    const handling = dialog.getByRole('region', { name: 'Load handling' })
    await expect(handling).toContainText('800 kg')
    await expect(handling.locator('summary')).toContainText('720 kg')
    await expect(handling).toContainText('0.1 – 0.8 m')
    await expect(handling).toContainText('0.2 – 0.6 m')
    await expect(handling).toContainText('-0.15 – 0.25 rad')
    await expect(handling).toContainText('1.2 m/s')
    await expect(handling).toContainText('1.2 × 0.8 × 1.1 m')
    await expect(handling).toContainText('-0.1 / 0 / 0.35 m')
    await expect(dialog).toContainText('0 – 1.2 rad/s')
    await expect(dialog.getByRole('img', { name: /Top view/ })).toHaveAccessibleName(/1.24 × 0.84 m/)
    await expect(dialog).toContainText('6 s / 4 s')
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight)).toBe(true)
    await tab('Capabilities')
    await expect(dialog).toContainText('SPEED_LIMIT')
    const motion = dialog.getByRole('region', { name: 'Motion parameters' })
    await expect(motion).toContainText(/Edge speed limit\s*Supported/)
    await expect(motion).toContainText(/Node coordinates\s*Required/)
    await dialog.locator('summary').filter({ hasText: 'pick' }).click()
    await expect(dialog).toContainText('Picked load ID')
    await expect(dialog).toContainText('STRING · Required')
    await tab('Overview')
    await expect(dialog).toContainText('90%')
    await expect(dialog).toContainText('25%')
    await expect(dialog.getByRole('region', { name: 'Power' })).toContainText('Minimum charging timeNot reported')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await page.getByText('Show on map').click()
    await page.locator('#live-map-robot-details').getByRole('button', { name: 'Diagnostics' }).click()
    await tab('Specifications')
    await expect(dialog).toContainText('Carrier 800')
    expect(count).toBe(1)
    data.typeSpecification.seriesName = 'Updated series'
    data.loadSpecification.loadSets[0].maximumWeight = 0
    fleet[0].status.factsheetReceivedAt = '2026-01-01T10:42:00Z'
    await expect(dialog).toContainText('Updated series')
    await expect(handling.locator('summary strong')).toHaveText('0 kg')
    await expect(handling).not.toContainText('720 kg')
    expect(count).toBe(2)
    await dialog.getByRole('button', { name: 'Refresh' }).click()
    await expect.poll(() => count).toBe(3)
    expect(commands).toEqual([])
  })
}

test('Passport follows revision and registration and separates a rejected update from the accepted document', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const { fleet } = await open(page, (_responses, fleet) => {
    Object.assign(fleet[0].status, { factsheetRevision: '9007199254740992', factsheetReceivedAt: at })
  })
  const reporting = fleet[0].status
  const data = structuredClone(passport)
  let registration = 'previous-registration'
  let reads = 0
  await page.route('**/robots/AMR-02/factsheet', route => {
    reads++
    return route.fulfill({ json: data, headers: {
      'X-Registration-Id': registration, 'X-Factsheet-Revision': reporting.factsheetRevision,
    } })
  })
  await page.locator('tbody').getByText('AMR-02').click()
  await page.getByRole('button', { name: 'Diagnostics' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Specifications', { exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('Factsheet registration or revision changed')
  await expect(dialog).not.toContainText('Carrier 800')
  registration = fleet[0].registrationId
  await dialog.getByRole('button', { name: 'Refresh' }).click()
  await expect(dialog).toContainText('Revision · 9007199254740992')
  await expect(dialog).toContainText('Carrier 800')
  data.typeSpecification.seriesName = 'Updated after verification'
  reporting.factsheetRevision = '9007199254740993'
  await expect(dialog).toContainText('Revision · 9007199254740993')
  await expect(dialog).toContainText('Updated after verification')
  Object.assign(reporting, {
    factsheetAttemptAt: '2026-01-01T10:42:00Z', factsheetError: 'INVALID_PROFILE', factsheetErrorField: 'loadSpecification',
  })
  await expect(dialog).toContainText('INVALID_PROFILE · loadSpecification')
  await expect(dialog).toContainText('Updated after verification')
  expect(reads).toBe(3)
})

test('Load sets stay separate and read-only with partial or invalid data on a narrow screen', async ({ page }) => {
  const { commands } = await open(page)
  const data = structuredClone(passport)
  data.loadSpecification = {
    loadPositions: ['front', 'rear'],
    loadSets: [
      { ...passport.loadSpecification.loadSets[0], loadPositions: ['rear'] },
      { setName: 'BIN-2', loadType: 'Bin', loadPositions: [], minimumLoadhandlingHeight: 0, maximumLoadhandlingDepth: 0.35 },
      { setName: 'RACK', loadType: 'Rack', maximumWeight: -10, minimumLoadhandlingTilt: 1, maximumLoadhandlingTilt: 0 },
    ],
  }
  await page.route('**/robots/AMR-02/factsheet', route => route.fulfill({ json: data }))
  await page.locator('tbody').getByText('AMR-02').click()
  await page.getByRole('button', { name: 'Diagnostics' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Specifications', { exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  const handling = dialog.getByRole('region', { name: 'Load handling' })
  await expect(handling.locator('summary strong')).toHaveText(['720 kg', 'Not reported', 'Invalid value'])
  const sets = handling.locator('details')
  await expect(handling.locator('details[open]')).toHaveCount(0)
  await sets.first().locator('summary').click()
  await expect(sets.first().getByText('rear', { exact: true })).toBeVisible()
  await sets.nth(1).locator('summary').click()
  await expect(sets.nth(1)).toContainText('All · front, rear')
  await expect(sets.nth(1)).toContainText('Min 0 m')
  await expect(sets.nth(1)).toContainText('Max 0.35 m')
  await sets.last().locator('summary').click()
  await expect(sets.last().getByText('Invalid range')).toBeVisible()
  await expect(handling.locator('input, textarea, select')).toHaveCount(0)
  await expect(dialog).not.toContainText(/undefined|NaN/)
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true)
  data.loadSpecification = { loadPositions: [] }
  await dialog.getByRole('button', { name: 'Refresh' }).click()
  await expect(handling).toContainText('No handling device')
  await expect(sets).toHaveCount(0)
  expect(commands).toEqual([])
})

test('Charging limits are per registration, update on demand and never activate stale telemetry', async ({ page }) => {
  const time = Date.now()
  await page.clock.setFixedTime(new Date(time))
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const reads = []
  const limits = { criticalLowChargingLevel: 10, minimumDesiredChargingLevel: 25.2, minimumChargingTime: 0 }
  page.on('request', request => {
    if (request.url().endsWith('/factsheet')) reads.push(request.url().split('/').at(-2))
  })
  const { fleet, commands } = await open(page, (_, robots) => {
    const state = robots[0].status
    state.lastStateAt = new Date(time).toISOString()
    state.factsheetReceivedAt = at
    state.power = { stateOfCharge: 9.9, charging: true, range: 0, voltage: 48.6 }
    robots[1].status = structuredClone(state)
  })
  await page.route('**/robots/*/factsheet', route =>
    route.fulfill({ json: { mobileRobotConfiguration: { batteryCharging: limits } } }))
  const battery = id => page.locator('tbody tr').filter({ hasText: id }).locator('.battery')
  const current = battery('AMR-02')
  await expect(current).toHaveAccessibleName('Battery 10% · Charging now')
  await current.click()
  await page.getByRole('button', { name: 'Diagnostics' }).click()
  const power = page.getByRole('region', { name: 'Power' })
  await expect(power).toContainText('ChargingYes')
  await expect(power).toContainText('Remaining range0 m')
  expect(reads).toEqual([])
  await power.getByRole('button', { name: 'Load charging limits' }).click()
  await expect(power).toContainText('Minimum charging time0 s')
  await expect(power).toContainText('Maximum desiredNot reported')
  await expect(current).toHaveAccessibleName(/Below critical level/)
  await expect(battery('AMR-01')).toHaveAccessibleName('Battery 10% · Charging now')
  limits.minimumChargingTime = 300
  limits.criticalLowChargingLevel = 5
  fleet[0].status.factsheetReceivedAt = '2026-01-01T10:42:00Z'
  await expect(power).toContainText('Minimum charging time300 s')
  await expect(current).toHaveAccessibleName(/Below minimum desired level/)
  await page.keyboard.press('Escape')
  await page.getByText('Show on map').click()
  const details = page.locator('#live-map-robot-details .battery')
  await expect(details).toHaveAccessibleName(/Below minimum desired level/)
  await page.clock.setFixedTime(new Date(time + 12000))
  await expect(details).toHaveAccessibleName('Last reported · Battery 10%')
  await expect(details.locator('.charging')).toHaveCount(0)
  await page.goBack()
  await expect(current).toHaveAccessibleName('Last reported · Battery 10%')
  fleet[0].createdAt = new Date(time + 11000).toISOString()
  fleet[0].status.lastStateAt = new Date(time + 12000).toISOString()
  await expect(current).toHaveAccessibleName('Battery 10% · Charging now')
  expect(reads).toEqual(['AMR-02', 'AMR-02'])
  expect(commands).toEqual([])
})

test('Load filter, missing passport, partial data and failed refresh', async ({ page }) => {
  await open(page)
  await page.locator('[aria-label="Load filter"]').click()
  await page.getByText('No telemetry', { exact: true }).click()
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await page.locator('tbody').getByText('AMR-01').click()
  await page.getByRole('button', { name: 'Diagnostics' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).not.toContainText('0%')
  await dialog.getByText('Specifications', { exact: true }).click()
  await expect(dialog).toContainText('Factsheet not received')
  const refresh = dialog.getByRole('button', { name: 'Refresh' })
  await page.route('**/robots/AMR-01/factsheet', r => r.fulfill({ json: { physicalParameters: { length: 1.1, width: 0.7 } } }))
  await refresh.click()
  await expect(dialog).toContainText('Schematic')
  await page.route('**/robots/AMR-01/factsheet', r => r.fulfill({ status: 503, json: { code: 'UNAVAILABLE' } }))
  await refresh.click()
  await expect(dialog.getByRole('alert')).toContainText('Last known data')
  await expect(dialog).toContainText('Schematic')
})

function enableMaps(data, fleet) {
  data['/api/health'].capabilities = { robotMapAssignment: true }
  data['/api/fms/maps/m1'] = {
    ...map, waypoints: [{ id: 'p1', u: 60, v: 80 }, { id: 'p2', u: 150, v: 80 }],
    edges: [{ id: 'e', from: 'p1', to: 'p2' }], assignedRobots: ['legacy'], extension: { dock: 3 },
  }
  const other = { ...map, id: 'm2', name: 'Annex' }
  data['/api/fms/maps'] = [map, other]
  data['/api/fms/maps/m2'] = { ...other, waypoints: [], edges: [] }
  Object.assign(fleet[0], { assignedMapId: 'm1', availability: { state: 'IDLE' } })
  fleet[0].status.missionId = null
}

async function selectMap(page, name) {
  await page.locator('.assignment .n-select').click()
  await page.locator('.n-base-select-option').filter({ hasText: name }).click()
}

test('Work map is required on registration and assignment never initializes a pose', async ({ page }) => {
  const { commands } = await open(page, enableMaps)
  await page.getByText('+ Register robot').click()
  const modal = page.getByRole('dialog')
  await modal.getByPlaceholder('amr-01').fill('AMR-03')
  await modal.getByPlaceholder('ktc').fill('KTC')
  await modal.getByPlaceholder('amr1').fill('03')
  const register = modal.getByRole('button', { name: 'Register', exact: true })
  await register.click()
  await expect(modal.getByRole('alert')).toContainText('Select an assigned map')
  expect(commands).toHaveLength(0)
  await selectMap(page, 'Annex')
  await register.click()
  await expect(page.locator('aside h2')).toHaveText('AMR-03')
  await expect(page.locator('aside')).toContainText('m2')
  await expect(page.locator('aside')).not.toContainText('Map mismatch')
  expect(commands).toEqual([['POST', '/api/fms/robots',
    { id: 'AMR-03', serialNumber: '03', manufacturer: 'KTC', labels: {}, assignedMapId: 'm2' }]])
})

test('Work map changes only the robot and a mismatch excludes it from mission selection', async ({ page }) => {
  const { commands } = await open(page, enableMaps)
  const row = page.locator('tbody tr').filter({ hasText: 'AMR-02' })
  await expect(page.locator('thead th').filter({ hasText: /map/i })).toHaveText(['Map'])
  await row.click()
  const details = page.locator('aside')
  await expect(details.getByText('Map', { exact: true })).toBeVisible()
  await expect(details.getByText(/^(Assigned|Current) map$/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Configuration' }).click()
  await selectMap(page, 'Annex')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(row).toContainText('Annex')
  await expect(row).not.toContainText('Workshop')
  await expect(row).toContainText('Map mismatch')
  await expect(details).toContainText('Map mismatch')
  await expect(details.locator('.line').filter({ hasText: 'Assigned map' })).toContainText('m2')
  await expect(details.locator('.line').filter({ hasText: 'Current map' })).toContainText('m1')
  await page.goto('maps')
  const annex = page.locator('tbody tr').filter({ hasText: 'Annex' })
  await expect(annex).toContainText('AMR-02')
  await annex.getByRole('button', { name: 'Actions for Annex' }).click()
  await page.getByText('Delete', { exact: true }).click()
  await expect(page.getByText(/Reassign the robots/)).toBeVisible()
  await page.goto('missions')
  await page.getByRole('button', { name: '+ Create mission' }).click()
  await page.locator('.n-select').filter({ hasText: 'Automatic · FMS selects' }).click()
  await expect(page.locator('.n-base-select-menu')).toBeVisible()
  await expect(page.locator('.n-base-select-option')).toHaveCount(0)
  expect(commands).toEqual([['PATCH', '/api/fms/robots/AMR-02', { assignedMapId: 'm2' }]])
})

test('Work map placement rechecks the publication and waits for the command receipt', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  let published
  const { fleet, commands, receipts } = await open(page, (data, robots) => {
    enableMaps(data, robots)
    published = data['/api/fms/maps/m1']
  })
  await page.locator('tbody').getByText('AMR-02').click()
  await page.getByRole('button', { name: 'Place on node' }).click()
  const modal = page.getByRole('dialog')
  const point = modal.locator('[data-node="p1"]')
  const place = modal.getByRole('button', { name: 'Place', exact: true })
  await point.click()
  published.version++
  await place.click()
  await expect(modal.getByRole('alert')).toContainText('Map changed')
  await expect(place).toBeDisabled()
  expect(commands).toHaveLength(0)
  await page.keyboard.press('Escape')
  const assessed = page.waitForResponse('**/robots/AMR-02/recovery-assessment?**')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await assessed
  await page.getByRole('button', { name: 'Place on node' }).click()
  await point.click()
  await modal.getByText('Set heading on map').click()
  const box = await point.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y - 90)
  await expect(modal).toContainText('p1 · 90°')
  await place.click()
  const receipt = modal.locator('.command-status')
  await expect(receipt).toContainText('Sent to Dispatch')
  expect(commands[0].slice(0, 2)).toEqual(['POST', '/api/fms/robots/AMR-02/position'])
  expect(commands[0][2]).toMatchObject({ mapId: 'm1', nodeId: 'p1', theta: Math.PI / 2,
    expectedMapVersion: published.version, expectedRegistrationId: 'reg-02' })
  Object.assign(fleet[0].status, { lastStateAt: new Date().toISOString(), pose: { mapId: 'm1', x: 6, y: 8, theta: Math.PI / 2 } })
  await expect(receipt).toContainText('Observed State · Localized at p1 · Offset 0.00 m', { timeout: 8000 })
  await expect(receipt).toContainText('Sent to Dispatch')
  receipts.values().next().value.commandStatus = 'SUCCEEDED'
  await expect(receipt).toContainText('Succeeded')
  expect(commands).toHaveLength(1)
})

test('ONLINE and successful REST reads cannot resume a stale robot or repeat a command', async ({ page }) => {
  const time = Date.now()
  await page.clock.setFixedTime(new Date(time))
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const { fleet, commands, receipts } = await open(page, (data, robots) => {
    enableMaps(data, robots)
    Object.assign(robots[0].status, { paused: true, lastStateAt: new Date(time - 120000).toISOString() })
  })
  await page.locator('tbody').getByText('AMR-02').click()
  const resume = page.getByRole('button', { name: 'Resume', exact: true })
  const place = page.getByRole('button', { name: 'Place on node' })
  await expect(resume).toBeDisabled()
  await expect(place).toBeDisabled()
  await expect(page.locator('aside')).toContainText('Robot telemetry is stale')
  const state = fleet[0].status
  state.lastStateAt = new Date(time - 500).toISOString()
  await expect(resume).toBeEnabled()
  const fail = route => route.fulfill({ status: 503, json: {} })
  await page.route('**/api/fms/robots', fail)
  await expect(resume).toBeDisabled()
  await page.unroute('**/api/fms/robots', fail)
  await expect(page.locator('aside')).toContainText('Robot telemetry is stale')
  await expect(resume).toBeDisabled()
  expect(commands).toHaveLength(0)
  state.lastStateAt = new Date(time).toISOString()
  await resume.click()
  await page.waitForResponse('**/api/fms/robots')
  await expect(resume).toBeVisible()
  expect(commands.map(c => c[1])).toEqual(['/api/fms/robots/AMR-02/resume'])
  receipts.values().next().value.commandStatus = 'SUCCEEDED'
  state.paused = false
  await page.clock.setFixedTime(new Date(time + 12000))
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeEnabled()
  await expect(place).toBeDisabled()
})

test('Placement expires inside the dialog and rechecks the REST State before POST without requiring a pose', async ({ page }) => {
  const time = Date.now()
  await page.clock.setFixedTime(new Date(time))
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const { fleet, commands } = await open(page, (data, robots) => {
    enableMaps(data, robots)
    Object.assign(robots[0].status, { localized: false, pose: null, lastStateAt: new Date(time).toISOString() })
  })
  await page.locator('tbody').getByText('AMR-02').click()
  await page.getByRole('button', { name: 'Place on node' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('[data-node="p1"]').click()
  const place = dialog.getByRole('button', { name: 'Place', exact: true })
  await expect(place).toBeEnabled()
  await page.clock.setFixedTime(new Date(time + 10000))
  await expect(place).toBeDisabled()
  await expect(dialog).toContainText('Waiting for a new robot state')
  fleet[0].status.lastStateAt = new Date(time + 10000).toISOString()
  await expect(place).toBeEnabled()
  await page.route('**/api/fms/robots/AMR-02', route => route.fulfill({ json: {
    ...fleet[0], status: { ...fleet[0].status, lastStateAt: new Date(time).toISOString() },
  } }))
  await place.click()
  await expect(dialog.getByRole('alert')).toContainText('Waiting for a new robot state')
  expect(commands).toHaveLength(0)
})

for (const theme of ['light', 'dark']) {
  test('The command receipt follows its robot across screens · ' + theme, async ({ page }) => {
    const time = Date.now()
    await page.clock.setFixedTime(new Date(time))
    await page.setViewportSize({ width: theme === 'light' ? 1366 : 1100, height: 768 })
    await page.addInitScript(mode => {
      localStorage.setItem('fm.theme', mode)
      localStorage.setItem('fm.fleet.pollSeconds', '1')
    }, theme)
    const { fleet, commands, receipts } = await open(page, (data, bots) => {
      enableMaps(data, bots)
      bots[0].status.lastStateAt = new Date(time - 500).toISOString()
    })
    await page.locator('tbody').getByText('AMR-02').click()
    const button = name => page.getByRole('button', { name, exact: true })
    const notice = page.locator('.command-status')
    await button('Pause').click()
    await expect(notice).toContainText('Pause · Sent to Dispatch')
    await expect(button('Pause')).toBeDisabled()
    await expect(button('Place on node')).toBeDisabled()
    await page.getByText('Show on map').click()
    await expect(page.locator('#live-map-robot-details .command-status')).toContainText('Pause · Sent to Dispatch')
    fleet[0].status.paused = true
    await page.waitForResponse('**/api/fms/robots')
    await expect(notice).toContainText('Sent to Dispatch')
    await page.goBack()
    await expect(button('Resume')).toBeDisabled()
    await page.clock.setFixedTime(new Date(time + 1200))
    fleet[0].status.lastStateAt = new Date(time + 1100).toISOString()
    await expect(notice).toContainText('Observed State · Robot reports paused')
    await expect(button('Resume')).toBeDisabled()
    receipts.values().next().value.commandStatus = 'SUCCEEDED'
    await expect(notice).toContainText('Succeeded')
    await button('Resume').click()
    await expect(notice).toContainText('Resume · Sent to Dispatch')
    await expect(button('Resume')).toBeDisabled()
    await page.clock.setFixedTime(new Date(time + 2400))
    Object.assign(fleet[0].status, { paused: false, lastStateAt: new Date(time + 2300).toISOString() })
    await expect(notice).toContainText('Robot reports pause cleared')
    const resumed = [...receipts.values()].at(-1)
    resumed.commandStatus = 'SUCCEEDED'
    await expect(button('Pause')).toBeEnabled()
    expect(commands.map(row => row[1])).toEqual(['/api/fms/robots/AMR-02/pause', '/api/fms/robots/AMR-02/resume'])
    expect(await notice.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  })
}

test('Closing the placement dialog keeps the pending target and prevents a duplicate POST', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const { fleet, commands, receipts } = await open(page, enableMaps)
  await page.locator('tbody').getByText('AMR-02').click()
  const place = page.getByRole('button', { name: 'Place on node' })
  await place.click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('[data-node="p1"]').click()
  await dialog.getByRole('button', { name: 'Place', exact: true }).click()
  await expect(dialog.locator('.command-status')).toContainText('Sent to Dispatch')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(place).toBeDisabled()
  await page.getByText('Show on map').click()
  await expect(place).toBeDisabled()
  const notice = page.locator('#live-map-robot-details .command-status')
  Object.assign(fleet[0].status, { lastNodeId: 'p2', lastStateAt: new Date().toISOString() })
  await expect(notice).toContainText('Reported location differs')
  await expect(place).toBeDisabled()
  Object.assign(fleet[0].status, { lastNodeId: 'p1', lastStateAt: new Date().toISOString(),
    pose: { mapId: 'm1', x: 6, y: 8, theta: 0 } })
  await expect(notice).toContainText('Localized at p1 · Offset 0.00 m')
  await expect(place).toBeDisabled()
  receipts.values().next().value.commandStatus = 'SUCCEEDED'
  await expect(place).toBeEnabled()
  expect(commands).toHaveLength(1)
})

test('Lost POST response restores the same command after reload without another POST', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  await open(page, enableMaps)
  await page.locator('tbody').getByText('AMR-02').click()
  const pause = page.getByRole('button', { name: 'Pause', exact: true })
  const notice = page.locator('.command-status')
  const attempts = []
  await page.route('**/robots/AMR-02/pause', route => {
    attempts.push(route.request().headers()['idempotency-key'])
    return attempts.length === 1
      ? route.fulfill({ status: 409, json: { code: 'INVALID_STATE', message: 'Robot unavailable' } })
      : route.abort('failed')
  })
  await pause.click()
  await expect(notice).toContainText('Rejected')
  await expect(notice).toContainText('Robot unavailable')
  await pause.click()
  await expect(notice).toContainText('Result unknown')
  await expect(pause).toBeDisabled()
  const key = attempts.at(-1)
  expect(key).not.toBe(attempts[0])
  const reads = []
  await page.route('**/api/fms/commands?**', route => {
    const requestId = new URL(route.request().url()).searchParams.get('requestId')
    reads.push(requestId)
    return route.fulfill({ json: { requestId, commandId: 'op-recovered', robotId: 'AMR-02',
      registrationId: 'reg-02', operation: 'PAUSE', commandStatus: 'SUCCEEDED' } })
  })
  await page.reload()
  await expect(notice).toContainText('Succeeded')
  expect(reads.length).toBeGreaterThan(0)
  expect(reads.every(requestId => requestId === key)).toBe(true)
  expect(attempts).toHaveLength(2)
})

test('A 401 response cannot replay a command, even when a refresh token exists', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.auth.refreshToken./api', 'test-only'))
  await open(page, enableMaps)
  const calls = []
  await page.route('**/api/auth/refresh', route => {
    calls.push('refresh')
    return route.fulfill({ json: { token: 'test-only' } })
  })
  await page.route('**/robots/AMR-02/pause', route => {
    calls.push('pause')
    return route.fulfill({ status: calls.length === 1 ? 401 : 202, json: {} })
  })
  await page.locator('tbody').getByText('AMR-02').click()
  await page.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(page.locator('.command-status')).toContainText('Rejected')
  expect(calls).toEqual(['pause'])
})

test('Work map stays unassigned if a server silently ignores the assignment', async ({ page }) => {
  await open(page, (data, fleet) => {
    enableMaps(data, fleet)
    fleet[0].assignedMapId = null
  })
  await page.route('**/api/fms/robots/AMR-02?**', route => route.request().method() === 'PATCH'
    ? route.fulfill({ json: { ...robot, assignedMapId: null } }) : route.fallback())
  await page.locator('tbody').getByText('AMR-02').click()
  await page.getByRole('button', { name: 'Configuration' }).click()
  await selectMap(page, 'Annex')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/FMS did not confirm/)).toBeVisible()
  await expect(page.locator('aside')).toContainText('Not assigned')
})

test('Work map cannot change during a mission or initialize a busy robot', async ({ page }) => {
  const { commands } = await open(page, (data, fleet) => {
    enableMaps(data, fleet)
    fleet[0].status.missionId = 'M-2'
  })
  await page.locator('tbody').getByText('AMR-02').click()
  await expect(page.getByRole('button', { name: 'Place on node' })).toBeDisabled()
  await page.getByRole('button', { name: 'Configuration' }).click()
  await expect(page.locator('.assignment .n-base-selection--disabled')).toBeVisible()
  expect(commands).toHaveLength(0)
})

test('Work map is checked again after reviewing a mission', async ({ page }) => {
  const { fleet, commands } = await open(page, enableMaps)
  await page.goto('missions')
  await page.getByRole('button', { name: '+ Create mission' }).click()
  await page.locator('.n-select').filter({ hasText: 'Automatic · FMS selects' }).click()
  await page.locator('.n-base-select-option').filter({ hasText: 'AMR-02' }).click()
  await page.locator('[data-node="p2"]').click()
  await page.getByRole('button', { name: 'Review mission' }).click()
  await page.route('**/api/fms/robots/AMR-02', route => route.fulfill({ json: { ...fleet[0], assignedMapId: 'm2' } }))
  await page.getByRole('button', { name: 'Queue mission' }).click()
  await expect(page.getByText(/Robot map changed/)).toBeVisible()
  expect(commands).toHaveLength(0)
})

for (const action of ['Configuration', 'Place on node']) {
  test(action + ' closes on a new registration with the same robot ID', async ({ page }) => {
    const now = new Date()
    await page.clock.setFixedTime(now)
    await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
    const { fleet, commands } = await open(page, (data, robots) => {
      enableMaps(data, robots)
      robots[0].registrationId = 'original'
      robots[0].status.lastStateAt = now.toISOString()
    })
    await page.locator('tbody').getByText('AMR-02').click()
    await page.getByRole('button', { name: action, exact: true }).click()
    const dialog = page.getByRole('dialog')
    if (action === 'Configuration') {
      const field = dialog.locator('.fields input').nth(1)
      await field.fill('Unsaved edit')
      await page.waitForResponse('**/api/fms/robots')
      await expect(field).toHaveValue('Unsaved edit')
    } else await dialog.locator('[data-node="p1"]').click()

    fleet[0].registrationId = 'replacement'
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('complementary', { name: 'Robot details' })).toHaveCount(0)
    await expect(page).not.toHaveURL(/robotId=/)
    expect(commands).toHaveLength(0)
  })
}

test('Replacement closes the outstanding map change confirmation', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const { fleet, commands } = await open(page, enableMaps)
  await page.route('**/api/fms/robots/AMR-02?**', route => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    commands.push(['PATCH', 'AMR-02', route.request().postDataJSON()])
    return route.fulfill({ status: 409, json: { code: 'CONFIRMATION_REQUIRED', details: {
      robotId: 'AMR-02', registrationId: 'reg-02', configRevision: 1, from: 'm1', to: 'm2', missionIds: ['M-2'], count: 1,
    } } })
  })
  const button = name => page.getByRole('button', { name, exact: true })
  await page.locator('tbody').getByText('AMR-02').click()
  await button('Configuration').click()
  await selectMap(page, 'Annex')
  await button('Save').click()
  const confirm = button('Confirm map change')
  await expect(confirm).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText('M-2')
  fleet[0].registrationId = 'replacement'
  await expect(page.locator('aside')).toHaveCount(0)
  await expect(confirm).toHaveCount(0)
  expect(commands.map(c => c[0])).toEqual(['PATCH'])
})
