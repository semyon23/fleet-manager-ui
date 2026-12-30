import { expect, test } from '@playwright/test'

const map = {
  id: 'workshop', name: 'Workshop', version: 1,
  width: 200, height: 160, meta: { resolution: 0.1, origin: [0, 0] },
}

function robot(id, state, x, theta) {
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

async function openLiveMap(page, fleet = [robot('AMR-07', 'IDLE', 4, Math.PI / 2), robot('AMR-12', 'CHARGING', 16, 0)],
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
  await page.goto('live')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  return responses['/api/fms/robots']
}

test('Live Map selects an oriented chassis independently of hover and robot names', async ({ page }) => {
  await openLiveMap(page)
  const idle = page.getByRole('button', { name: 'AMR-07 · Idle', exact: true })
  const charging = page.getByRole('button', { name: 'AMR-12 · Charging', exact: true })
  const details = page.getByRole('button', { name: 'Robot details', exact: true })
  const mapWidth = () => idle.evaluate(marker => marker.ownerSVGElement.getBoundingClientRect().width)
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  const fullWidth = await mapWidth()
  await idle.click()
  const panel = page.locator('#live-map-robot-details')
  await expect(panel.getByRole('img')).toHaveCount(0)
  await expect(details).toHaveAttribute('aria-expanded', 'true')
  expect(await mapWidth()).toBeLessThan(fullWidth)
  await expect(idle.locator('.bearing')).toHaveCSS('transform', 'matrix(0, -1, 1, 0, 0, 0)')
  await expect(panel.getByText('90.0°')).toBeVisible()
  await expect(idle.locator('.robot-chassis path[fill="#305df4"]')).toBeVisible()
  await expect(idle.locator('.robot-status-light')).toHaveAttribute('fill', '#22c55e')
  await expect(charging.locator('.robot-status-light')).toHaveAttribute('fill', '#eab308')
  await expect(idle.locator('.robot-hub')).toBeVisible()
  await expect(idle.locator('.robot-heading')).toHaveAttribute('fill', '#f7f8f9')
  await expect(idle.locator('.robot-mission')).toHaveCount(0)

  await charging.hover()
  await expect(idle).toHaveAttribute('aria-pressed', 'true')
  await expect(charging).toHaveAttribute('aria-pressed', 'false')
  await expect(idle.locator('.selection-corners')).toBeVisible()
  await expect(charging.locator('.selection-corners')).toHaveCount(0)
  await expect(panel).toBeVisible()

  await details.click()
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toBeHidden()
  await expect(idle).toHaveAttribute('aria-pressed', 'true')
  expect(await mapWidth()).toBe(fullWidth)
  await details.click()
  await expect(panel).toBeVisible()
  await page.getByRole('button', { name: 'Hide robot details' }).click()
  await expect(details).toBeFocused()
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await charging.press('Enter')
  await expect(details).toHaveAttribute('aria-expanded', 'true')
  await expect(charging).toHaveAttribute('aria-pressed', 'true')
  await expect(idle).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('#live-map-robot-details h2')).toHaveText('AMR-12')

  await charging.press('Escape')
  await expect(panel).toBeHidden()
  await expect(charging).toHaveAttribute('aria-pressed', 'true')

  const name = charging.getByText('AMR-12', { exact: true })
  await expect(name).toBeVisible()
  await page.getByRole('button', { name: /^Layers/ }).click()
  const names = page.getByRole('checkbox', { name: 'Robot names' })
  await names.click()
  await expect(name).toBeHidden()
  await expect(charging).toBeVisible()
  await names.click()
  await expect(name).toBeVisible()
})

test('Live Map shows reported loads independently of missions and updates diagnostics without a second robot image', async ({ page }) => {
  const loaded = robot('AMR-07', 'OFFLINE', 4, 0)
  // Driving in the last offline snapshot must not show current movement.
  Object.assign(loaded.status, { connection: 'OFFLINE', driving: true, loads: [{ loadId: '', loadType: '' }] })
  const busy = robot('AMR-12', 'BUSY', 16, 0)
  Object.assign(busy.status, { missionId: 'M-102', loads: [] })
  await openLiveMap(page, [loaded, busy])

  const offline = page.getByRole('button', { name: 'AMR-07 · Offline', exact: true })
  const onMission = page.getByRole('button', { name: 'AMR-12 · Busy', exact: true })
  const details = page.locator('#live-map-robot-details')
  await expect(offline.locator('.robot-load')).toBeVisible()
  await expect(offline.locator('.robot-hub')).toHaveCount(0)
  await expect(offline.locator('.robot-heading')).toHaveAttribute('fill', '#f7f8f9')
  await expect(onMission.locator('.robot-load')).toHaveCount(0)
  await expect(onMission.locator('.robot-heading')).toHaveAttribute('fill', '#f7f8f9')
  await expect(onMission.locator('.robot-mission text')).toHaveText('M-102')
  const roster = page.getByRole('button', { name: 'Robots (2)', exact: true })
  await roster.click()
  const search = page.getByRole('searchbox', { name: 'Search robots by ID' })
  await search.fill('amr-07')
  const results = page.getByRole('list', { name: 'Fleet robots' })
  await expect(results.getByRole('button')).toHaveCount(1)
  await results.getByRole('button').click()
  await expect(offline).toHaveAttribute('aria-pressed', 'true')
  await search.press('Escape')
  await expect(roster).toHaveAttribute('aria-expanded', 'false')
  await expect(details.locator('.robot-chassis')).toHaveCount(0)
  const report = page.getByRole('dialog')
  const openReport = () => details.getByRole('button', { name: 'Diagnostics' }).click()
  await openReport()
  await expect(report.getByText('Last reported load', { exact: true })).toBeVisible()
  await expect(report.getByText('Load reported', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(report).toBeHidden()

  await onMission.press('Enter')
  await expect(onMission.locator('.robot-mission text')).toHaveText('M-102')
  await page.getByRole('button', { name: /^Layers/ }).click()
  await page.getByRole('checkbox', { name: 'Mission labels' }).click()
  await expect(page.locator('.robot-mission')).toHaveCount(0)
  await page.getByRole('button', { name: /^Layers/ }).click()
  await openReport()
  await expect(report.getByText('No load reported')).toBeVisible()
  await expect(offline.locator('.robot-load')).toBeVisible()

  busy.status.driving = true
  busy.status.lastStateAt = new Date().toISOString()
  busy.status.loads = [{ loadId: 'PAL-41', loadType: 'EUR' }, { loadId: 'BOX-12', loadType: '' }]
  await expect(onMission.locator('.robot-load')).toBeVisible()
  await expect(onMission.locator('.robot-hub')).toHaveCount(0)
  await expect(onMission.locator('.robot-heading')).toHaveAttribute('fill', '#94e87d')
  await expect(report.getByText('ID · PAL-41')).toBeVisible()
  await expect(report.getByText('Type · EUR')).toBeVisible()
  await expect(report.getByText('ID · BOX-12')).toBeVisible()
  busy.status.loads = []
  await expect(onMission.locator('.robot-load')).toHaveCount(0)
  await expect(report.getByText('No load reported')).toBeVisible()
  await expect(onMission.locator('.robot-hub')).toBeVisible()
})

test('Live Map status counters filter the roster, map markers and routes as telemetry changes', async ({ page }) => {
  const busy = robot('AMR-01', 'BUSY', 4, 0)
  busy.status.missionId = 'M-81'
  const offline = robot('AMR-02', 'OFFLINE', 8, 0)
  offline.status.connection = 'OFFLINE'
  const charging = robot('AMR-03', 'CHARGING', 12, 0)
  await openLiveMap(page, [busy, offline, charging], {
    waypoints: [{ id: 'A', u: 20, v: 80 }, { id: 'B', u: 120, v: 85 }],
    edges: [{ id: 'AB', from: 'A', to: 'B' }],
    routes: [{
      robotId: busy.id, mapId: map.id, missionId: busy.status.missionId, stepIndex: 0,
      released: { nodes: ['A', 'B'], edges: ['AB'] }, planned: { nodes: [], edges: [] },
      goals: ['B'], nextMissionId: null,
    }],
  })
  const filters = page.getByRole('group', { name: 'Fleet status filters' })
  const all = filters.getByRole('button', { name: 'All robots (3)', exact: true })
  const route = page.locator('.fleet-route[data-robot-id="AMR-01"]')
  const list = page.getByRole('list', { name: 'Fleet robots' })
  const buttons = list.getByRole('button')
  const markers = page.locator('.robot-marker')
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect(route).toBeVisible()
  await expect(markers).toHaveCount(3)

  await filters.getByRole('button', { name: 'Offline (1)', exact: true }).click()
  await expect(buttons).toHaveCount(1)
  await expect(buttons).toContainText(offline.id)
  await expect(markers).toHaveCount(1)
  await expect(route).toHaveCount(0)
  await buttons.click()
  await expect(page.getByRole('button', { name: 'AMR-02 · Offline', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#live-map-robot-details h2')).toHaveText('AMR-02')

  await expect(filters.getByRole('button', { name: 'Charging (1)', exact: true })).toBeVisible()
  offline.availability.state = 'CHARGING'
  offline.status.connection = 'ONLINE'
  offline.status.power.charging = true
  const emptyGroup = filters.getByRole('button', { name: 'Offline (0)', exact: true })
  await expect(emptyGroup).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 })
  await expect(page.getByRole('button', { name: 'Robot details', exact: true })).toHaveAttribute('aria-expanded', 'false')
  await expect(page).not.toHaveURL(/robotId=/)
  await expect(page.getByText('No robots in this group', { exact: true })).toBeVisible()
  await expect(markers).toHaveCount(0)

  await filters.getByRole('button', { name: 'Charging (2)', exact: true }).click()
  await expect(buttons).toHaveCount(2)
  await expect(markers).toHaveCount(2)
  const search = page.getByRole('searchbox', { name: 'Search robots by ID' })
  await search.fill(charging.id)
  await expect(buttons).toHaveCount(1)
  await expect(buttons).toContainText(charging.id)
  await search.fill(busy.id)
  await expect(buttons).toHaveCount(0)
  await search.fill('')
  await all.click()
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await expect(buttons).toHaveCount(3)
  await expect(markers).toHaveCount(3)
  await expect(route).toBeVisible()
})

test('Live Map alarm counter includes each registered robot with an active alarm once', async ({ page }) => {
  const fleet = [robot('AMR-01', 'IDLE', 4, 0), robot('AMR-02', 'IDLE', 8, 0), robot('AMR-03', 'IDLE', 12, 0)]
  fleet[1].status.pose = null
  fleet[1].assignedMapId = map.id
  fleet[1].status.localized = false
  const createdAt = '2026-01-01T12:00:00Z'
  const handledAt = '2026-01-01T12:01:00Z'
  const alarm = {
    id: 'a1', severity: 'ERROR', source: 'ROBOT', code: 'LIFT', title: 'Lift blocked', detail: '',
    robotId: fleet[0].id, missionId: null, active: true, createdAt,
    clearedAt: null, acknowledgedAt: null, acknowledgedBy: null,
  }
  await openLiveMap(page, fleet, { alarms: [
    alarm, { ...alarm, id: 'a2' },
    { ...alarm, id: 'a3', robotId: fleet[1].id, acknowledgedAt: handledAt, acknowledgedBy: 'operator' },
    { ...alarm, id: 'a4', robotId: fleet[2].id, active: false, clearedAt: handledAt },
    { ...alarm, id: 'a5', robotId: null, source: 'SYSTEM' },
    { ...alarm, id: 'a6', robotId: 'removed-robot' },
  ] })
  const filters = page.getByRole('group', { name: 'Fleet status filters' })
  await filters.getByRole('button', { name: 'With alarms (2)', exact: true }).click()
  const rows = page.getByRole('list', { name: 'Fleet robots' }).getByRole('button')
  await expect(rows).toHaveCount(2)
  await expect(rows.filter({ hasText: fleet[0].id })).toBeVisible()
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'AMR-01 · Idle', exact: true })).toBeVisible()
  await rows.filter({ hasText: fleet[1].id }).click()
  const details = page.locator('#live-map-robot-details')
  await expect(details).toContainText(fleet[1].id)
  await expect(details).toContainText('Active alarms · 1')
  await expect(details).toContainText('Lift blocked')
  await expect(details).toContainText(/position unavailable/i)
  await expect(page.getByRole('button', { name: /^AMR-02 ·/ })).toHaveCount(0)
})

test('Live Map diagnoses the selected robot from its current mission and hides stale error hints', async ({ page }) => {
  const waiting = robot('AMR-07', 'BUSY', 4, 0)
  waiting.status.missionId = 'M-184'
  const stateAt = waiting.status.lastStateAt
  const missionAt = new Date(Date.parse(stateAt) + 3000).toISOString()
  const mission = {
    id: 'M-184', name: 'Deliver to dock', mapId: map.id, priority: 'NORMAL', state: 'RUNNING',
    requestedRobotId: null, robotId: waiting.id, currentStep: 1, steps: [{ nodeId: 'N-11' }, { nodeId: 'N-23' }],
    stepStates: [
      { state: 'COMPLETED', startedAt: stateAt, finishedAt: stateAt, waitingForTraffic: false },
      { state: 'RUNNING', startedAt: stateAt, finishedAt: null, waitingForTraffic: true },
    ],
    error: null, createdBy: null, createdAt: stateAt, assignedAt: stateAt, startedAt: stateAt,
    updatedAt: missionAt, finishedAt: null,
  }
  const faulted = robot('AMR-12', 'ERROR', 16, 0)
  const error = { errorType: 'LIFT_ENCODER', level: 'CRITICAL', description: 'Lift encoder signal lost',
    hint: 'Inspect the encoder connector.' }
  faulted.status.errors = [error]
  await openLiveMap(page, [waiting, faulted], { missions: [mission] })

  const diagnostics = page.getByRole('region', { name: 'Robot diagnostics' })
  const traffic = diagnostics.getByText('Waiting for traffic clearance', { exact: true })
  await page.getByRole('button', { name: 'AMR-07 · Busy', exact: true }).press('Enter')
  const summary = page.locator('#live-map-robot-details')
  await expect(summary).toContainText('Waiting for traffic clearance')
  await expect(summary).toContainText('2 / 2')
  await expect(summary).toContainText('N-23')
  await expect(page.locator('.robot-marker').getByText('Waiting', { exact: true })).toBeVisible()
  await summary.getByRole('button', { name: 'Diagnostics' }).click()
  await expect(traffic).toBeVisible()
  await expect(diagnostics).toContainText('M-184')
  await expect(diagnostics).toContainText('N-23')
  await expect(diagnostics.locator(`time[datetime="${stateAt}"]`)).toBeVisible()
  await expect(diagnostics.locator(`time[datetime="${missionAt}"]`)).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(diagnostics).toBeHidden()
  await page.getByRole('button', { name: 'AMR-12 · Error', exact: true }).press('Enter')
  await summary.getByRole('button', { name: 'Diagnostics' }).click()
  await expect(diagnostics).toContainText(error.errorType)
  await expect(diagnostics).toContainText(error.description)
  await expect(diagnostics).toContainText(error.hint)
  await expect(traffic).toHaveCount(0)
  await expect(diagnostics).not.toContainText('M-184')

  faulted.availability.state = 'OFFLINE'
  faulted.status.connection = 'OFFLINE'
  await expect(diagnostics.getByText('Robot connection lost', { exact: true })).toBeVisible()
  await expect(diagnostics).not.toContainText(error.hint)
  await expect(diagnostics.locator(`time[datetime="${faulted.status.lastStateAt}"]`)).toBeVisible()
})

test('Live Map distinguishes road directions and released and planned routes for each robot', async ({ page }) => {
  const fleet = [robot('AMR-07', 'BUSY', 4, 0), robot('AMR-12', 'BUSY', 5, 0)]
  fleet[0].status.missionId = 'M-184'
  fleet[1].status.missionId = 'M-191'
  const waypoints = [
    { id: 'A', u: 20, v: 80 }, { id: 'B', u: 95, v: 105 }, { id: 'C', u: 165, v: 70 },
  ]
  const edges = [
    { id: 'ab', from: 'A', to: 'B' }, { id: 'ba', from: 'B', to: 'A' }, { id: 'bc', from: 'B', to: 'C' },
  ]
  const routes = fleet.map(r => ({
    robotId: r.id, mapId: map.id, missionId: r.status.missionId, stepIndex: 0,
    released: { nodes: ['A', 'B'], edges: ['ab'] }, planned: { nodes: ['B', 'C'], edges: ['bc'] },
    goals: ['C'], nextMissionId: null,
  }))
  await openLiveMap(page, fleet, { waypoints, edges, routes })

  await expect(page.locator('.map-road[data-two-way="true"]')).toHaveCount(1)
  await expect(page.locator('.map-road[data-two-way="false"]')).toHaveCount(1)
  await expect(page.locator('.road-direction').first()).toBeVisible()
  const first = page.locator('.fleet-route[data-robot-id="AMR-07"]')
  const second = page.locator('.fleet-route[data-robot-id="AMR-12"]')
  const released = first.locator('.route-released')
  const planned = first.locator('.route-planned')
  await expect(released).toBeVisible()
  await expect(planned).toBeVisible()
  await expect(released).toHaveCSS('stroke-dasharray', 'none')
  await expect(planned).not.toHaveCSS('stroke-dasharray', 'none')
  const color = await released.evaluate(line => getComputedStyle(line).stroke)
  await expect(planned).toHaveCSS('stroke', color)
  await expect(second.locator('.route-released')).not.toHaveCSS('stroke', color)
  const releasedEnd = (await released.getAttribute('points')).trim().split(/\s+/).at(-1)
  expect((await planned.getAttribute('points')).trim().split(/\s+/)[0]).toBe(releasedEnd)

  await page.getByRole('button', { name: 'AMR-07 · Busy', exact: true }).press('Enter')
  await expect(page.locator('.fleet-route').last()).toHaveAttribute('data-robot-id', 'AMR-07')
  const routeOpacity = element => element.evaluate(group => Number(getComputedStyle(group).opacity))
  expect(await routeOpacity(first)).toBeGreaterThan(await routeOpacity(second))
  // A new availability state changes the robot status indicator, independently of its route color.
  fleet[0].availability.state = 'PAUSED'
  await expect(page.getByRole('button', { name: 'AMR-07 · Paused', exact: true })).toBeVisible()
  await expect(released).toHaveCSS('stroke', color)

  await page.getByRole('button', { name: /^Layers/ }).click()
  await page.getByRole('checkbox', { name: 'Planned route · pending release' }).click()
  await expect(planned).toHaveCount(0)
  await expect(released).toBeVisible()
  await page.getByRole('checkbox', { name: 'Roads', exact: true }).click()
  await expect(page.locator('.map-road')).toHaveCount(0)
  await expect(released).toBeVisible()
  await page.getByRole('checkbox', { name: 'Released route' }).click()
  await expect(released).toHaveCount(0)
})

test('Live Map covers the viewport with its grid and follows a moving robot', async ({ page }) => {
  const fleet = await openLiveMap(page)
  const first = page.getByRole('button', { name: 'AMR-07 · Idle', exact: true })
  const second = page.getByRole('button', { name: 'AMR-12 · Charging', exact: true })
  const grid = page.locator('rect[fill="url(#live-map-grid)"]')
  const image = page.locator('svg image').first()

  const centerOffset = marker => marker.evaluate(node => {
    const box = node.ownerSVGElement.getBoundingClientRect()
    const { e: x, f: y } = node.getScreenCTM()
    return Math.hypot(x - box.left - box.width / 2, y - box.top - box.height / 2)
  })
  const expectGridCoverage = () => expect.poll(() => grid.evaluate(node => {
    const viewport = node.ownerSVGElement.getBoundingClientRect()
    const bounds = node.getBoundingClientRect()
    return Math.max(bounds.left - viewport.left, viewport.right - bounds.right,
      bounds.top - viewport.top, viewport.bottom - bounds.bottom)
  })).toBeLessThan(1)
  const imageLeft = () => image.evaluate(node => node.getBoundingClientRect().left)

  await expect(first).toBeVisible()
  await expectGridCoverage()
  expect(await grid.evaluate(node => Boolean(
    node.ownerSVGElement.querySelector('image').compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING,
  ))).toBe(true)

  await first.click()
  await expect.poll(() => centerOffset(first)).toBeLessThan(2)
  await page.getByTitle('Zoom in', { exact: true }).click()
  await expect.poll(() => centerOffset(first)).toBeLessThan(2)
  await expectGridCoverage()
  const details = page.getByRole('button', { name: 'Robot details', exact: true })
  await details.click()
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(() => centerOffset(first)).toBeLessThan(2)
  await details.click()
  await expect(details).toHaveAttribute('aria-expanded', 'true')

  const beforeMove = await imageLeft()
  Object.assign(fleet[0].status.pose, { x: 7, y: 11 })
  await expect(page.getByText('7.00, 11.00 m', { exact: true })).toBeVisible()
  await expect.poll(() => centerOffset(first)).toBeLessThan(2)
  await expect.poll(imageLeft).toBeLessThan(beforeMove - 10)
  await expectGridCoverage()

  const start = await first.evaluate(node => {
    const { left, top } = node.ownerSVGElement.getBoundingClientRect()
    return { x: left + 16, y: top + 50 }
  })
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 64, start.y + 36, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => centerOffset(first)).toBeGreaterThan(40)
  const afterPan = await imageLeft()
  fleet[0].status.pose.x = 9
  fleet[0].status.lastStateAt = new Date().toISOString()
  await expect(page.getByText('9.00, 11.00 m', { exact: true })).toBeVisible()
  expect(await imageLeft()).toBeCloseTo(afterPan, 0)
  await expectGridCoverage()

  const follow = page.getByRole('button', { name: 'Follow selected robot' })
  await expect(follow).toHaveAttribute('aria-pressed', 'false')
  await follow.click()
  await expect.poll(() => centerOffset(first)).toBeLessThan(2)
  await expect(follow).toHaveAttribute('aria-pressed', 'true')
  await page.getByTitle('Center map').click()
  await expect(follow).toHaveAttribute('aria-pressed', 'false')
  await expect.poll(() => centerOffset(first)).toBeGreaterThan(10)
  await second.press('Enter')
  await expect.poll(() => centerOffset(second)).toBeLessThan(2)
  await page.getByTitle('Fit to map', { exact: true }).click()
  await expect.poll(() => centerOffset(second)).toBeGreaterThan(20)
  await expectGridCoverage()
})

test('Live Map shows metric scale, stations and speed limits and remembers individual layers', async ({ page }) => {
  const stations = [{ id: 'park', kind: 'parking', u: 35, v: 50 }, { id: 'dock', kind: 'charge', u: 90, v: 100 }]
  const zones = [{ id: 'Z1', name: 'Dock', type: 'SPEED_LIMIT', maximumSpeed: .6,
    vertices: [{ u: 10, v: 10 }, { u: 60, v: 10 }, { u: 60, v: 60 }] }]
  await openLiveMap(page, [], { stations, zones })
  const svg = page.locator('svg.map')
  await expect(svg.locator('.station')).toHaveCount(2)
  await expect(svg.getByText('Dock · 0.6 m/s')).toBeVisible()
  await expect(page.getByText(/Large cell/)).toBeVisible()
  const size = () => page.locator('pattern#live-map-grid').evaluate(el =>
    Number(el.getAttribute('width')) * el.ownerSVGElement.getScreenCTM().a)
  expect(await size()).toBeCloseTo((await page.locator('.scale i').boundingBox()).width, 1)
  await page.getByTitle('Zoom in').click()
  expect(await size()).toBeCloseTo((await page.locator('.scale i').boundingBox()).width, 1)
  await page.getByRole('button', { name: 'Layers' }).click()
  for (const name of ['Metric grid', 'Stations', 'Intermediate path']) {
    await page.getByRole('checkbox', { name, exact: true }).click()
  }
  await page.reload()
  await expect(svg.getByText('Dock · 0.6 m/s')).toBeVisible()
  await expect(svg.locator('.station, #live-map-grid')).toHaveCount(0)
  await expect(page.getByText(/Large cell/)).toHaveCount(0)
  await page.getByRole('button', { name: 'Layers' }).click()
  await expect(page.getByRole('checkbox', { name: 'Intermediate path' })).not.toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Path planned by the robot' })).toBeChecked()
})

test('wheel zoom keeps the map point under the cursor and the readout uses map metres', async ({ page }) => {
  await openLiveMap(page, [])
  const svg = page.locator('svg.map')
  const image = svg.locator('image')
  const readout = page.locator('.coordinates')
  await expect(image).toBeVisible()
  const original = await image.boundingBox()
  const x = Math.round(original.x + original.width * .35)
  const y = Math.round(original.y + original.height * .25)
  const world = box => ({
    x: (x - box.x) * 20 / box.width,
    y: (box.y + box.height - y) * 16 / box.height,
  })
  const point = world(original)
  const expected = 'X ' + point.x.toFixed(2) + ' m Y ' + point.y.toFixed(2) + ' m'
  await page.mouse.move(x, y)
  await expect(readout).toHaveText(expected)
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await image.boundingBox()).width / original.width).toBeCloseTo(1.12, 3)
  const zoomed = world(await image.boundingBox())
  expect(zoomed.x).toBeCloseTo(point.x, 3)
  expect(zoomed.y).toBeCloseTo(point.y, 3)
  await expect(readout).toHaveText(expected)
  await page.mouse.wheel(0, 100)
  await expect.poll(async () => (await image.boundingBox()).width).toBeCloseTo(original.width, 1)
  await page.mouse.down()
  await page.mouse.move(x + 60, y - 25, { steps: 4 })
  await page.mouse.up()
  await expect(readout).toHaveText(expected)
  await page.mouse.move(10, 10)
  await expect(readout).toHaveCount(0)
  await page.getByRole('button', { name: 'Layers' }).click()
  await page.getByRole('checkbox', { name: 'Metric grid' }).click()
  await page.mouse.click(x + 60, y - 25)
  await expect(page.locator('.scale')).toHaveCount(0)
  await expect(readout).toHaveText(expected)
})

test('wheel events animate together, stop at fit and keep a followed robot centered', async ({ page }) => {
  await openLiveMap(page)
  const svg = page.locator('svg.map')
  const first = page.getByRole('button', { name: 'AMR-07 · Idle', exact: true })
  await expect(first).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const initial = await svg.evaluate(el => el.viewBox.baseVal.width)
  const frames = await svg.evaluate(async el => {
    const box = el.getBoundingClientRect()
    const wheel = () => el.dispatchEvent(new WheelEvent('wheel', {
      deltaY: -100, clientX: box.left + 100, clientY: box.top + 100,
    }))
    wheel()
    wheel()
    const widths = [el.viewBox.baseVal.width]
    const end = performance.now() + 500
    while (performance.now() < end) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      widths.push(el.viewBox.baseVal.width)
    }
    return widths
  })
  expect(frames[0]).toBe(initial)
  expect(frames.some(width => width < initial && width > frames.at(-1))).toBe(true)
  expect(initial / frames.at(-1)).toBeCloseTo(1.12 ** 2, 3)
  await svg.dispatchEvent('wheel', { deltaY: 100 })
  await page.getByTitle('Fit to map').click()
  await expect.poll(() => svg.evaluate(el => el.viewBox.baseVal.width)).toBe(initial)
  await first.click()
  await expect(page.getByTitle('Stop following')).toBeVisible()
  const before = await svg.evaluate(el => el.viewBox.baseVal.width)
  await svg.dispatchEvent('wheel', { deltaY: -100, clientX: 50, clientY: 50 })
  await expect.poll(() => svg.evaluate(el => el.viewBox.baseVal.width)).toBeCloseTo(before / 1.12, 2)
  const offset = await first.evaluate(node => {
    const box = node.ownerSVGElement.getBoundingClientRect()
    const { e, f } = node.getScreenCTM()
    return Math.hypot(e - box.left - box.width / 2, f - box.top - box.height / 2)
  })
  expect(offset).toBeLessThan(2)
})

test('Live Map separates storage, equipment, interaction points and names from legacy stations',async({page})=>{
  const profile={version:1,width:1.2,length:1,angle:30,side:'bottom',clearance:.5}
  const stations=[
    {id:'Old',u:20,v:50,kind:'parking'},
    {id:'A01',u:60,v:50,kind:'custom',compassStation:{...profile,type:'storage'},interactionNodeIds:['p']},
    {id:'CV01',u:120,v:50,kind:'custom',compassStation:{...profile,type:'conveyor'}},
  ]
  await openLiveMap(page,[],{stations,waypoints:[{id:'p',u:60,v:70,theta:1}]})
  const svg=page.locator('svg.map')
  await expect(svg.locator('.station')).toHaveCount(3)
  await expect(svg.locator('.station-footprint')).toHaveCount(2)
  await page.getByRole('button',{name:'Layers'}).click()
  const toggle=name=>page.getByRole('checkbox',{name,exact:true}).click()
  await toggle('Interaction points')
  await expect(svg.locator('.interaction-point')).toHaveCount(1)
  await toggle('Station names')
  await expect(svg.locator('.station text')).toHaveCount(0)
  await toggle('Equipment')
  await expect(svg.locator('[data-station-type="conveyor"]')).toHaveCount(0)
  await toggle('Storage locations')
  await expect(svg.locator('.interaction-point, .station-footprint')).toHaveCount(0)
  await expect(svg.locator('.station')).toHaveCount(1)
})

test('zone layers persist visibility and opacity independently of roads and station labels',async({page})=>{
  const vertices=[{u:30,v:30},{u:80,v:30},{u:80,v:75},{u:30,v:75}]
  await openLiveMap(page,[],{zones:[{id:'gate',type:'RELEASE',releaseLossBehavior:'STOP',vertices},
    {id:'slow',name:'Ramp',type:'SPEED_LIMIT',maximumSpeed:.4,vertices}]})
  const svg=page.locator('svg.map')
  await expect(svg.locator('.map-zone')).toHaveCount(2)
  await page.getByRole('button',{name:'Layers'}).click()
  const toggle=name=>page.getByRole('checkbox',{name,exact:true}).click()
  await toggle('Permission zones')
  await expect(svg.locator('[data-zone="gate"]')).toHaveCount(0)
  await toggle('Zone names')
  await expect(svg.locator('[data-zone="slow"] text')).toHaveCount(0)
  await page.getByLabel('Zone opacity').fill('30')
  await page.reload()
  await expect(svg.locator('.map-zone')).toHaveCount(1)
  await expect(svg.locator('.map-zone')).toHaveAttribute('fill-opacity','0.3')
  await expect(svg.locator('[data-zone="slow"] text')).toHaveCount(0)
})

function trafficFixture() {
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

test('Map version check hides old routes and reloads the graph without losing the operator view', async ({ page }) => {
  const data = trafficFixture()
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.clock.setFixedTime(new Date(data.fleet[0].status.lastStateAt))
  const reads = []
  page.on('request', request => {
    if (request.url().endsWith('/api/fms/maps/workshop')) reads.push(request.method())
  })
  await openLiveMap(page, data.fleet, data)
  const version = page.getByRole('button', { name: 'Map version 1', exact: true })
  const notice = page.locator('.map-notice')
  const line = page.locator('.route-released')
  const svg = page.locator('svg.map')
  await expect(version).toHaveAttribute('title', /Last checked \d\d:\d\d:\d\d/)
  await page.getByRole('button', { name: 'Busy (2)' }).click()
  const search = page.getByRole('searchbox', { name: /Search robots/ })
  await search.fill('R1')
  await page.locator('.robot-marker').click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const camera = () => svg.evaluate(el => [el.getAttribute('viewBox'), el.querySelector('image').parentElement.style.transform])
  const before = await camera()
  const path = await line.getAttribute('points')
  const updated = { ...map, version: 2, meta: { ...map.meta, origin: [0, 0, 0] } }
  await page.route('**/api/fms/maps', route => route.fulfill({ json: [updated] }))
  await version.click()
  await expect(page.getByText('Published in database · v1')).toBeVisible()
  await page.getByRole('button', { name: 'Check now' }).click()
  await expect(notice).toContainText('v1 → v2')
  await expect(page.getByRole('button', { name: 'Check now' })).toBeHidden()
  await expect(page.locator('.fleet-route, .route-goal')).toHaveCount(0)
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  await expect(svg.locator('image')).toBeAttached()
  expect(reads).toEqual(['GET'])
  await page.route('**/api/fms/maps/workshop', route => route.fulfill({ status: 503 }), { times: 1 })
  await notice.getByRole('button', { name: 'Reload map' }).click()
  await expect(notice).toContainText('Could not reload')
  await expect(version).toBeVisible()
  expect(await camera()).toEqual(before)
  data.waypoints.find(p => p.id === 'B').u = 114
  await page.route('**/api/fms/maps/workshop', route => route.fulfill({ json: {
    ...updated, waypoints: data.waypoints, edges: data.edges, pgmDataUrl: 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
  } }))
  await notice.getByRole('button', { name: 'Reload map' }).click()
  await expect(page.getByRole('button', { name: 'Map version 2' })).toBeVisible()
  await expect(notice).toHaveCount(0)
  await expect(line).toBeAttached()
  await expect(line).not.toHaveAttribute('points', path)
  await expect(search).toHaveValue('R1')
  await expect(page.locator('.robot-marker')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Busy (2)' })).toHaveAttribute('aria-pressed', 'true')
  expect(await camera()).toEqual(before)
  expect(reads).toEqual(['GET', 'GET', 'GET'])
})

test('Map version check distinguishes an outage, deletion and a new coordinate frame', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.theme', 'light'))
  await page.setViewportSize({ width: 390, height: 844 })
  await openLiveMap(page)
  const svg = page.locator('svg.map')
  const notice = page.locator('.map-notice')
  const markers = page.locator('.robot-marker')
  await expect(markers).toHaveCount(2)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const before = await svg.getAttribute('viewBox')
  await page.route('**/api/fms/maps', route => route.fulfill({ status: 503 }), { times: 1 })
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(notice).toContainText(/Map verification unavailable · Last checked \d\d:\d\d:\d\d/)
  await expect(markers).toHaveCount(2)
  await page.route('**/api/fms/maps', route => route.fulfill({ json: [] }), { times: 1 })
  await notice.getByRole('button', { name: 'Check again' }).click()
  await expect(notice).toContainText('Map no longer listed')
  await expect(svg.locator('image')).toBeAttached()
  await expect(markers).toHaveCount(0)
  const replacement = { ...map, width: 420, meta: { resolution: .2, origin: [-1, 0] } }
  await page.route('**/api/fms/maps', route => route.fulfill({ json: [replacement] }))
  await page.route('**/api/fms/maps/workshop', route => route.fulfill({ json: replacement }))
  await notice.getByRole('button', { name: 'Check again' }).click()
  await expect(notice).toContainText('Map replaced')
  await notice.getByRole('button', { name: 'Reload map' }).click()
  await expect(markers).toHaveCount(2)
  await expect(notice).toHaveCount(0)
  await expect(svg).not.toHaveAttribute('viewBox', before)
  const fitted = await svg.getAttribute('viewBox')
  await page.getByTitle('Fit to map', { exact: true }).click()
  await expect(svg).toHaveAttribute('viewBox', fitted)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('Map version check ignores late routes, then accepts only compatible route versions', async ({ page }) => {
  const data = trafficFixture()
  await page.clock.setFixedTime(new Date(data.fleet[0].status.lastStateAt))
  await openLiveMap(page, data.fleet, data)
  await expect(page.locator('.fleet-route')).toHaveCount(1)
  let release
  const old = new Promise(resolve => { release = resolve })
  await page.route('**/api/fms/routes?**', async route => {
    await old
    await route.fulfill({ json: { items: data.routes } })
  }, { times: 1 })
  const delayed = await page.waitForRequest('**/api/fms/routes?**')
  const updated = { ...map, version: 2, mapInstanceId: 'floor-2' }
  await page.route('**/api/fms/maps', route => route.fulfill({ json: [updated] }))
  await page.route('**/api/fms/maps/workshop', route => route.fulfill({ json: {
    ...updated, waypoints: data.waypoints, edges: data.edges,
  } }))
  const routeData = { ...data.routes[0], mapVersion: 1, mapInstanceId: 'floor-2' }
  await page.route('**/api/fms/routes?**', route => route.fulfill({ json: { items: [routeData] } }))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.getByRole('button', { name: 'Reload map' }).click()
  const mismatch = page.getByText('Routes for a different map version hidden')
  await expect(mismatch).toBeVisible()
  release()
  await delayed.response()
  await expect(page.locator('.fleet-route')).toHaveCount(0)
  Object.assign(routeData, { mapVersion: 2, mapInstanceId: 'floor-1' })
  const received = page.waitForResponse('**/api/fms/routes?**')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await received
  await expect(mismatch).toBeVisible()
  await expect(page.locator('.fleet-route')).toHaveCount(0)
  routeData.mapInstanceId = 'floor-2'
  await expect(page.locator('.fleet-route')).toHaveCount(1)
  await expect(mismatch).toHaveCount(0)
})

test('Waiting uses one mission list, filters live markers and clears after release', async ({page}) => {
  const data = trafficFixture()
  const requests = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.includes('/fms/missions')) requests.push(url)
  })
  await page.addInitScript(()=>localStorage.setItem('fm.missions.pollSeconds','1'))
  await openLiveMap(page, data.fleet, data)
  await expect(page.locator('.wait-indicator')).toHaveCount(1)
  await expect(page.locator('.map-junction')).toHaveCount(1)
  await page.getByRole('button',{name:'Waiting (1)',exact:true}).click()
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  await page.locator('#live-map-robot-list li button').click()
  const panel = page.getByRole('region',{name:'Traffic',exact:true})
  await expect(panel).toContainText('Next released nodeB')
  await expect(panel).toContainText('Current goalC')
  await expect(panel).toContainText('Final stationDock 2')
  await expect(panel).toContainText('Mission stream')
  await expect(page.locator('.route-next')).toHaveCount(1)
  await expect(page.locator('.current-goal')).toHaveCount(1)
  await expect(page.locator('.final-goal')).toHaveCount(1)
  data.missions[0].stepStates[0].waitingForTraffic = false
  await expect(page.getByRole('button',{name:'Waiting (0)'})).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('.robot-marker')).toHaveCount(0)
  expect(requests.length).toBeGreaterThanOrEqual(2)
  expect(requests.every(url=>url.pathname==='/api/fms/missions' && url.searchParams.get('state').includes('RUNNING'))).toBe(true)
})

test('Charging now uses only fresh power reports and leaves the FMS status counter independent', async ({ page }) => {
  const busy = robot('Working', 'BUSY', 4, 0)
  const idle = robot('On-dock', 'CHARGING', 8, 0)
  const old = robot('Old', 'IDLE', 12, 0)
  const time = Date.now()
  await page.clock.setFixedTime(new Date(time))
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  busy.status.power.charging = true
  idle.status.power.charging = false
  old.status.power = { stateOfCharge: 0, charging: true }
  old.status.lastStateAt = new Date(time - 120000).toISOString()
  await openLiveMap(page, [busy, idle, old])
  await page.getByRole('button', { name: 'All robots (3)' }).click()
  const counter = page.getByRole('button', { name: 'Charging (1)', exact: true })
  const list = page.getByRole('list', { name: 'Fleet robots' })
  await expect(list.getByLabel('Last reported · Battery 0%')).toBeVisible()
  await page.getByLabel('Robot activity').selectOption({ label: 'Charging now' })
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect(list).toContainText('Working')
  await expect(page.locator('.robot-marker')).toHaveAttribute('aria-label', 'Working · Busy')
  await page.clock.setFixedTime(new Date(time + 10000))
  await expect(page.locator('.robot-marker')).toHaveCount(0)
  await expect(counter).toBeVisible()
  old.status.lastStateAt = new Date(time + 10000).toISOString()
  await expect(list).toContainText('Old')
  await expect(list.getByLabel('Battery 0% · Charging now')).toBeVisible()
  await counter.click()
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect(list).toContainText('On-dock')
  await expect(list.locator('.charging')).toHaveCount(0)
})

test('Live fleet follows the selected map, activity and search without inventing a position', async ({ page }) => {
  const data = trafficFixture()
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  await page.clock.setFixedTime(new Date())
  const annex = { ...map, id: 'annex', name: 'Annex' }
  data.extraMaps = [annex]
  data.fleet[0].assignedMapId = annex.id
  data.fleet[1].status.pose.mapId = annex.id
  data.fleet[1].status.driving = true
  data.missions[1].mapId = annex.id
  const unknown = robot('No-map', 'IDLE', 0, 0)
  unknown.status.pose = null
  unknown.status.localized = false
  data.fleet.push(unknown)
  await openLiveMap(page, data.fleet, data)
  const group = name => page.getByRole('button', { name, exact: true })
  const markers = page.locator('.robot-marker')
  const list = page.getByRole('list', { name: 'Fleet robots' })
  await group('All robots (1)').click()
  await expect(list.getByRole('button')).toHaveCount(1)
  await expect(list).toContainText('R1')
  await expect(page.getByRole('list', { name: 'Robots without a map' })).toContainText('No-map')
  await expect(markers).toHaveCount(1)
  await expect(group('Waiting (1)')).toBeVisible()
  await expect(group('Moving (0)')).toBeVisible()
  const search = page.getByRole('searchbox', { name: /Search robots/ })
  await search.fill('M1')
  await expect(markers).toHaveCount(0)
  await search.fill('M0')
  await expect(markers).toHaveCount(1)
  const changeMap = async name => {
    await page.locator('.map-picker').click()
    await page.locator('.n-base-select-option:visible').filter({ hasText: name }).click()
  }
  await changeMap('Annex')
  await expect(group('Moving (1)')).toBeVisible()
  await expect(group('Busy (1)')).toBeVisible()
  await expect(group('Waiting (0)')).toBeVisible()
  await expect(list).toContainText('R2')
  await expect(markers).toHaveAttribute('aria-label', 'R2 · Busy')
  await expect(page.locator('.fleet-route')).toHaveCount(0)
  unknown.assignedMapId = annex.id
  await expect(group('All robots (2)')).toBeVisible()
  await expect(list).toContainText('No position')
  await expect(markers).toHaveCount(1)
  await group('Moving (1)').click()
  await expect(list.getByRole('button')).toHaveCount(1)
  data.fleet.splice(1, 1)
  await expect(group('Moving (0)')).toBeVisible()
  await expect(markers).toHaveCount(0)
  await group('All robots (1)').click()
  await changeMap('Workshop')
  await expect(markers).toHaveAttribute('aria-label', 'R1 · Busy')
  await expect(page.locator('.fleet-route')).toHaveCount(1)
})

test('Live guidance separates the released end, next node and goal and drops obsolete links in Diagnostics', async ({ page }) => {
  const data = inspectionFixture()
  await page.clock.setFixedTime(new Date())
  await page.addInitScript(() => localStorage.setItem('fm.missions.pollSeconds', '1'))
  const route = data.routes[0]
  route.released = { nodes: ['A', 'B', 'C'], edges: ['AB', 'BC'] }
  route.planned = { nodes: ['C', 'D'], edges: ['CD'] }
  route.goals = ['D']
  data.missions[0].steps[1].nodeId = 'D'
  data.routes.splice(1)
  await openLiveMap(page, data.fleet, data)
  await page.getByRole('button', { name: 'R1 · Busy' }).press('Enter')
  const panel = page.getByRole('region', { name: 'Traffic', exact: true })
  const end = page.locator('.route-released-end')
  await expect(panel).toContainText('Next released nodeB')
  await expect(panel).toContainText('Released endC')
  await expect(page.locator('.route-next')).toHaveAttribute('data-node', 'B')
  await expect(end).toHaveAttribute('data-node', 'C')
  await expect(page.locator('.route-goal')).toHaveAttribute('data-node', 'D')
  await expect(panel).toContainText('M-next')
  await page.getByRole('button', { name: 'Diagnostics' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('.n-tabs-tab').filter({ hasText: 'Mission' }).click()
  await expect(dialog).toContainText('Next mission · M-next')
  route.progressSource = 'last_known'
  await expect(dialog).not.toContainText('Next mission')
  await expect(end).toHaveCount(0)
  await expect(panel).not.toContainText('M-next')
  route.progressSource = 'scoped_read'
  route.released = { nodes: ['A', 'B'], edges: ['AB'] }
  await expect(dialog).toContainText('Next mission · M-next')
  await expect(page.locator('.route-next.route-released-end')).toHaveCount(1)
  await expect(end).toHaveCount(1)
  data.missions.at(-1).state = 'QUEUED'
  await expect(dialog).not.toContainText('Next mission')
  await expect(panel).not.toContainText('M-next')
  delete route.nextMissionId
  route.released = { nodes: ['A'], edges: [] }
  await expect(end).toHaveCount(0)
  await expect(page.locator('.route-planned')).toBeVisible()
})

test('Last known progress stays on the graph and a new release restores live guidance', async ({page}) => {
  const data = trafficFixture()
  await page.clock.setFixedTime(new Date(data.fleet[0].status.lastStateAt))
  const route = data.routes[0]
  route.progressSource = 'last_known'
  await openLiveMap(page,data.fleet,data)
  await page.getByRole('button',{name:'R1 · Busy'}).press('Enter')
  const panel = page.getByRole('region',{name:'Traffic',exact:true})
  await expect(panel).toContainText('Last known route')
  const line = page.locator('.fleet-route')
  const initial = await line.locator('.route-released').getAttribute('points')
  await expect(line).toHaveAttribute('opacity','0.42')
  await expect(page.locator('.route-next')).toHaveCount(0)
  route.progressSource = 'scoped_read'
  await expect(panel).toContainText('Control snapshot')
  await expect(line.locator('.route-released')).not.toHaveAttribute('points',initial)
  route.released = {nodes:['B'],edges:[]}
  await expect(panel).toContainText('Next planned nodeC')
  await expect(page.locator('.route-next.pending')).toHaveCount(1)
  await expect(line.locator('.route-released')).toHaveCount(0)
})

test('An unavailable fleet mission list never reports zero waiting robots', async ({page}) => {
  const data = trafficFixture()
  await page.addInitScript(()=>localStorage.setItem('fm.missions.pollSeconds','1'))
  await openLiveMap(page,data.fleet,data)
  const count = page.getByRole('button',{name:/^Waiting \(/})
  await expect(count).toHaveText('Waiting 1')
  await page.route('**/api/fms/missions?*',r=>r.fulfill({status:503}))
  await expect(count).toBeDisabled()
  await expect(page.locator('.wait-indicator')).toHaveCount(0)
  await page.getByRole('button',{name:'R1 · Busy'}).press('Enter')
  await expect(page.locator('#live-map-robot-details')).toContainText('Waiting for traffic clearance')
  await page.unroute('**/api/fms/missions?*')
  await expect(count).toBeEnabled()
  await expect(count).toHaveText('Waiting 1')
})

test('Waiting keeps the selected robot when the operator switches browser tabs', async ({page}) => {
  const data = trafficFixture()
  await openLiveMap(page,data.fleet,data)
  await page.getByRole('button',{name:'Waiting (1)'}).click()
  await page.locator('#live-map-robot-list li button').click()
  const details = page.locator('#live-map-robot-details')
  await expect(details).toContainText('Waiting for traffic clearance')
  const visibility = state => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', {configurable:true, value})
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
  await visibility('hidden')
  await visibility('visible')
  await expect(page.getByRole('button',{name:'Waiting (1)'})).toHaveAttribute('aria-pressed','true')
  await expect(details).toBeVisible({timeout:2000})
  await expect(details).toContainText('Waiting for traffic clearance')
})

function inspectionFixture() {
  const data = trafficFixture()
  data.fleet[0].name = 'Shuttle'
  data.fleet[0].serialNumber = 'SN-042'
  data.fleet[0].labels = { cell: 'West' }
  data.fleet[0].status.loads = [{ loadId: 'PAL-57', loadType: 'EUR' }]
  data.stations[0].interactionNodeIds = ['C', 'D']
  data.stations.push({ id: 'P1', name: 'Bay 1', kind: 'parking', u: 44, v: 130 })
  data.edges.push({ id: 'AB2', from: 'A', to: 'B', maxSpeed: 0.6 })
  data.missions[0].steps = [{nodeId: 'A'}, {nodeId:'C'}, {nodeId:'S',actions:[{actionType:'drop'}]}, {nodeId:'C'}]
  data.missions[0].currentStep = 1
  Object.assign(data.routes[0], { goals: ['C','S','C'], stepIndex: 1, nextMissionId: 'M-next' })
  data.missions.push({ ...data.missions[0], id: 'M-next', state: 'ASSIGNED', currentStep: null, startedAt: null, stepStates: [] })
  data.routes.push({ ...data.routes[0], robotId: 'R2', missionId: 'M1', stepIndex: 0,
    goals: ['C', 'S'], released: { nodes: ['B'], edges: [] }, planned: { nodes: ['B', 'A'], edges: ['BA'] } })
  data.zones = [{ id: 'Z1', name: 'Slow area', type: 'SPEED_LIMIT', maximumSpeed: 0.4,
    vertices: [{ u: 12, v: 10 }, { u: 65, v: 10 }, { u: 45, v: 46 }] }]
  return data
}

test('Live inspection combines fleet filters, numbered stops, follow and route visibility', async ({page}) => {
  const data = inspectionFixture()
  await page.clock.setFixedTime(new Date(data.fleet[0].status.lastStateAt))
  await page.setViewportSize({width:1366, height:768})
  await openLiveMap(page, data.fleet, data)
  await page.getByRole('button', {name:'Busy (2)'}).click()
  const search = page.getByRole('searchbox', {name:/Search robots/})
  const list = page.getByRole('list', {name:'Fleet robots'}).getByRole('button')
  await page.getByLabel('Robot activity').selectOption('loaded')
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  for (const term of ['shuttle','sn-042','cell=west','PAL-57','M0','C']) {
    await search.fill(term)
    await expect(list).toHaveCount(1)
  }
  await search.fill('Dock 2')
  await expect(list).toHaveCount(0)
  await page.getByLabel('Robot activity').selectOption('all')
  await expect(list).toHaveCount(1)
  await expect(list).toContainText('R2')
  await search.fill('pal-57')
  await list.click()
  await expect(page.locator('.step-number')).toHaveText(['2 · 4','3'])
  await expect(page.locator('.current-goal')).toHaveCount(1)
  const details = page.locator('#live-map-robot-details')
  await expect(details.getByText('M-next')).toHaveAttribute('href', /missionId=M-next/)
  await details.getByText(/Route details/).click()
  await details.getByRole('button', {name:/Dock 2.*drop/}).click()
  const follow = page.getByRole('button',{name:'Follow selected robot'})
  await expect(follow).toHaveAttribute('aria-pressed','false')
  await expect(page.locator('.object-focus circle')).toBeVisible()
  await follow.click()
  await expect(follow).toHaveAttribute('aria-pressed','true')
  await page.getByRole('button',{name:'Layers'}).click()
  const mode = page.getByLabel('Route display')
  await expect(mode).toHaveValue('highlight')
  await mode.selectOption('selected')
  await expect(page.locator('.fleet-route')).toHaveCount(1)
  await search.clear()
  await mode.selectOption('all')
  await expect(page.locator('.fleet-route')).toHaveCount(2)
  await expect(page.locator('.fleet-route[data-robot-id="R2"]')).toHaveAttribute('opacity','1')
})

test('Live inspection reads separate lane IDs, live route users and legacy station links without writes', async ({page}) => {
  const data = inspectionFixture()
  const writes = []
  page.on('request', r => { if (r.method() !== 'GET') writes.push(r.url()) })
  await page.addInitScript(()=>localStorage.setItem('fm.theme','light'))
  await openLiveMap(page, data.fleet, data)
  const card = page.getByRole('complementary', {name:'Map object'})
  const find = async term => {
    await page.getByRole('button', {name:'Search map',exact:true}).click()
    const field = page.getByRole('searchbox', {name:'Find map object'})
    await field.fill(term)
    await field.press('Enter')
  }
  await find('AB2')
  await expect(card).toContainText('Two-way')
  await expect(card).toContainText('6.00 m')
  await expect(card).toContainText('0.6 m/s')
  await expect(card.locator('section').filter({hasText:'AB · A → B'})).toContainText('R1Released')
  await expect(card.locator('section').filter({hasText:'BA · B → A'})).toContainText('R2Planned')
  await expect(card.locator('section').filter({hasText:'AB2 · A → B'})).toContainText('No reported routes')
  await find('parking')
  await expect(card).toContainText('Bay 1')
  await find('Slow area')
  await expect(card).toContainText('0.4 m/s')
  await find('dock 2')
  await expect(card).toContainText('Interaction points')
  await expect(card).toContainText('R1Goal')
  await card.getByRole('button',{name:'C',exact:true}).click()
  await expect(card).toContainText('Waypoint · C')
  await expect(card).toContainText('Serves stations')
  await card.getByRole('button',{name:/R1/}).click()
  await expect(page.locator('#live-map-robot-details h2')).toHaveText('R1')
  await expect(card).toHaveCount(0)
  expect(writes).toEqual([])
})

test('Live inspection ignores a drag, picks a road at screen scale and labels stale results', async ({page}) => {
  const data = inspectionFixture()
  let releaseFleet
  data.fleetReady = new Promise(resolve => { releaseFleet = resolve })
  const reads = []
  page.on('request', request => { if (request.url().includes('/fms/routes')) reads.push(request.url()) })
  await openLiveMap(page, data.fleet, data)
  // A horizontal SVG path has zero bounding-box height even with a visible stroke.
  await expect(page.locator('.map-road[data-two-way="true"]')).toBeAttached()
  expect(reads).toHaveLength(0)
  releaseFleet()
  const inspect = page.getByRole('button', {name:'Inspect',exact:true})
  await inspect.click()
  const card = page.getByRole('complementary', {name:'Map object'})
  const road = page.locator('.map-road[data-two-way="true"]')
  const middle = () => road.evaluate(el => {
    const p = el.getPointAtLength(el.getTotalLength() / 2).matrixTransform(el.getScreenCTM())
    return {x:p.x, y:p.y}
  })
  await page.getByRole('button',{name:'Zoom in'}).click()
  const start = await middle()
  await page.mouse.move(start.x,start.y)
  await page.mouse.down()
  await page.mouse.move(start.x + 42,start.y + 22,{steps:4})
  await page.mouse.up()
  await expect(card).toHaveCount(0)
  const end = await middle()
  await page.mouse.click(end.x,end.y)
  await expect(card).toContainText('Road · AB')
  await expect(card).toContainText('R1')
  await page.route('**/api/fms/routes?**', r => r.fulfill({ status:503, json:{} }))
  await expect(card).toContainText('Last known routes')
  await expect(card).toContainText('Last known · Released')
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
  await expect(inspect).toHaveAttribute('aria-pressed','false')
})

test('Live inspection clears selection on a map change even with identical edge IDs', async ({page}) => {
  const data = inspectionFixture()
  data.extraMaps = [{ ...map, id:'annex', name:'Annex', stations:[{ id:'S', name:'West bay', kind:'parking', u:40, v:40 }] }]
  await openLiveMap(page, data.fleet, data)
  const search = page.getByRole('button',{name:'Search map',exact:true})
  const field = page.getByLabel('Find map object')
  const card = page.getByRole('complementary',{name:'Map object'})
  await search.click()
  await field.fill('AB')
  await field.press('Enter')
  await expect(card).toContainText('R1')
  await page.locator('.map-picker').click()
  await page.locator('.n-base-select-option:visible').filter({hasText:'Annex'}).click()
  await expect(card).toHaveCount(0)
  await expect(page.locator('.object-focus')).toHaveCount(0)
  await search.click()
  await field.fill('Dock 2')
  await expect(page.getByText('No matching objects on this map')).toBeVisible()
  await field.fill('AB')
  await field.press('Enter')
  await expect(card).toContainText('No reported routes')
  await expect(card).not.toContainText('R1')
  await page.keyboard.press('Escape')
  await expect(card).toHaveCount(0)
})

test('System Status separates unavailable services from failed checks and recovers', async ({ page }) => {
  await openLiveMap(page)
  let health = { status: 'DEGRADED', services: { control: 'OK', dispatch: 'OK', database: 'DOWN' } }
  await page.route('**/api/health', route => health ? route.fulfill({ json: health }) : route.fulfill({ status: 503 }))
  const server = page.getByRole('button', { name: /FMS Server ·/ })
  await expect(server).toContainText('Degraded')
  await server.click()
  const status = page.getByRole('dialog', { name: 'System Status' })
  await expect(status.getByRole('status')).toHaveText('Database unavailable')
  await expect(status.locator('dt.service + dd')).toHaveText(['Online', 'Offline', 'Online'])
  const last = status.locator('dt:has-text("Last successful check") + dd')
  const success = await last.textContent()
  expect(success).not.toBe('—')
  health = null
  await expect(status.getByRole('status')).toContainText('HTTP 503')
  await expect(status.locator('dt.service + dd')).toHaveText(['Unknown', 'Unknown', 'Unknown'])
  await expect(last).toHaveText(success)
  health = { status: 'OK', services: { control: 'OK', dispatch: 'OK', database: 'OK' } }
  await expect(server).toContainText('Online')
  await expect(status.locator('dt.service + dd')).toHaveText(['Online', 'Online', 'Online'])
  await expect(last).not.toHaveText(success)
  await expect(status.getByRole('status')).toHaveCount(0)
})

test('System Status distinguishes stale REST positions, missing localization and offline robots', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const fleet = [4, 8, 12, 16].map(x => robot('R' + x, 'IDLE', x, 0))
  await page.clock.setFixedTime(new Date('2026-01-01T12:00:01Z'))
  for (const r of fleet) r.status.lastStateAt = '2026-01-01T12:00:00Z'
  fleet[1].status.lastStateAt = '2026-01-01T11:59:49Z'
  fleet[2].status.localized = false
  fleet[3].status.connection = 'OFFLINE'
  fleet[3].availability.state = 'OFFLINE'
  await openLiveMap(page, fleet)
  const old = page.getByRole('button', { name: 'R8 · Idle', exact: true })
  await expect(page.locator('.robot-marker')).toHaveCount(3)
  await expect(page.locator('.robot-marker.stale')).toHaveCount(2)
  await expect(page.locator('.stale-position')).toHaveCount(1)
  await old.click()
  await expect(page.getByText('REST state', { exact: true })).toBeVisible()
  await expect(page.getByText('12 s ago', { exact: true })).toBeVisible()
  await expect(page.getByText('Last known position · R8')).toBeVisible()
  await page.getByRole('button', { name: 'MQTT · Off' }).click()
  await expect(page.locator('dt:has-text("Stale positions") + dd')).toHaveText('1')
  await expect(page.locator('dt:has-text("Position unavailable") + dd')).toHaveText('1')
  await page.keyboard.press('Escape')
  fleet[1].status.lastStateAt = '2026-01-01T12:00:01Z'
  await expect(page.locator('.stale-position')).toHaveCount(0)
  await expect(page.getByText('Following · R8')).toBeVisible()
  await expect(page.getByText('0 s ago', { exact: true })).toBeVisible()
})

// MQTT 3.1.1 over a local WebSocket mock. A path can need a second length byte.
async function mockPositions(page) {
  let socket
  await page.routeWebSocket('**/mqtt', ws => {
    socket = ws
    ws.onMessage(data => {
      if (data[0] === 16) ws.send(Buffer.from([32, 2, 0, 0]))
      if (data[0] === 130) ws.send(Buffer.from([144, 4, data[2], data[3], 0, 0]))
    })
  })
  return {
    close: () => socket.close(),
    send(id, x, retain = false, mapId = map.id, intermediatePath) {
      const topic = Buffer.from('amr/v3/AMR/' + id + '/visualization')
      const body = Buffer.from(JSON.stringify({ mobileRobotPosition: { x, y: 8, theta: 0, mapId }, intermediatePath }))
      const length = 2 + topic.length + body.length
      const bytes = length < 128 ? [length] : [(length & 127) | 128, length >> 7]
      const header = Buffer.from([retain ? 49 : 48, ...bytes, 0, topic.length])
      socket.send(Buffer.concat([header, topic, body]))
    },
  }
}

test('Map version check waits for a new MQTT path after reloading the same map ID', async ({ page }) => {
  const broker = await mockPositions(page)
  await page.clock.setFixedTime(new Date())
  await openLiveMap(page, [robot('R1', 'IDLE', 4, 0)], { mqtt: true })
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  const path = page.locator('.robot-trajectory polyline')
  const send = x => broker.send('R1', x, false, map.id, { polyline: [{ x, y: 8 }, { x: 9, y: 8 }] })
  send(4)
  await expect(path).toHaveCount(1)
  const initial = await path.getAttribute('points')
  const updated = { ...map, version: 2 }
  await page.route('**/api/fms/maps', route => route.fulfill({ json: [updated] }))
  await page.route('**/api/fms/maps/workshop', route => route.fulfill({ json: updated }))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.getByRole('button', { name: 'Reload map' })).toBeVisible()
  await expect(path).toHaveCount(0)
  await page.getByRole('button', { name: 'Reload map' }).click()
  await expect(page.getByRole('button', { name: 'Map version 2' })).toBeVisible()
  await expect(path).toHaveCount(0)
  send(6)
  await expect(path).toHaveCount(1)
  await expect(path).not.toHaveAttribute('points', initial)
})

test('Fresh MQTT cannot renew stale State or move a marker to an unconfirmed map', async ({ page }) => {
  const broker = await mockPositions(page)
  const fleet = [robot('R1', 'IDLE', 4, 0)]
  fleet[0].status.lastStateAt = new Date(Date.now() - 120000).toISOString()
  fleet[0].status.driving = true
  await openLiveMap(page, fleet, { mqtt: true })
  await page.getByRole('button', { name: 'R1 · Idle' }).click()
  const details = page.locator('#live-map-robot-details')
  await expect(details).toContainText('Robot telemetry is stale')
  broker.send('R1', 6)
  await expect(details).toContainText('6.00, 8.00 m')
  broker.send('R1', 9, false, 'annex')
  await expect(details).toContainText('MQTT received')
  await expect(details).toContainText('6.00, 8.00 m')
  await expect(page.getByRole('button', { name: 'Moving (0)' })).toBeVisible()
  await expect(page.locator('.robot-marker.stale')).toHaveCount(1)
  await expect(details.getByRole('button', { name: 'Place on node' })).toBeDisabled()
})

test('System Status counts individual live MQTT robots and clears the count on reconnect', async ({ page }) => {
  const broker = await mockPositions(page)
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const fleet = await openLiveMap(page, undefined, { mqtt: true })
  const mqtt = page.getByRole('button', { name: /MQTT ·/ })
  await expect(mqtt).toContainText('No positions')
  await page.getByRole('button', { name: 'AMR-07 · Idle', exact: true }).click()
  await expect(page.getByText('REST state', { exact: true })).toBeVisible()
  broker.send('AMR-07', 5)
  broker.send('AMR-07', 6)
  broker.send('AMR-12', 15, true)
  broker.send('AMR-12', null)
  await expect(page.getByText('MQTT received', { exact: true })).toBeVisible()
  await expect(mqtt).toContainText('Partial')
  await mqtt.click()
  const live = page.locator('dt:has-text("Live MQTT positions") + dd')
  await expect(live).toHaveText('1 / 2')
  await expect(page.locator('dt:has-text("Stale positions") + dd')).toHaveText('0')
  broker.send('AMR-12', 14)
  await expect(mqtt).toContainText('Online')
  await expect(live).toHaveText('2 / 2')
  fleet[0].status.lastStateAt = new Date().toISOString()
  await page.keyboard.press('Escape')
  await broker.close()
  await expect(mqtt).toContainText('Offline')
  await expect(page.getByText('REST state', { exact: true })).toBeVisible()
  await mqtt.click()
  await expect(live).toHaveText('0 / 2')
  broker.send('AMR-07', 7)
  broker.send('AMR-12', 13)
  await expect(live).toHaveText('2 / 2')
})
