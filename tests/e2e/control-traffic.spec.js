import { expect, test } from '@playwright/test'
import { controlApplication, demoVisit, floor, metricsFrame, trafficFleet, trafficFrame } from '../fixtures/controlTraffic'
import { exchangeVisit, stationMap, stationReport } from '../fixtures/controlStations'

const button = (page, name) => page.getByRole('button', { name, exact: true })

async function open(page, path = 'live', options = {}) {
  const at = Date.now()
  await page.clock.setFixedTime(new Date(at))
  const state = {
    at, traffic: [], legacy: 0, metrics: [], missionReads: 0, revision: 0, fleet: trafficFleet(at),
    maps: [floor], frame: null, metricsInstance: 'control-1', ...options,
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => sessionStorage.setItem('fm.gateway.intro', '1'))
  await page.route('**/config.js', route => route.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url())
    const { pathname, searchParams } = url
    const query = Object.fromEntries(searchParams)
    if (pathname === '/api/health') return route.fulfill({ json: { status: 'OK' } })
    if (pathname === '/api/fms/maps') return route.fulfill({ json: state.maps })
    const map = state.maps.find(m => pathname === '/api/fms/maps/' + m.id || pathname === '/api/fms/maps/' + m.id + '/application')
    if (map) return route.fulfill({ json: pathname.endsWith('/application') ? controlApplication(map) : map })
    if (pathname === '/api/fms/robots') return route.fulfill({ json: state.fleet })
    if (pathname === '/api/fms/routes') {
      state.legacy++
      return route.fulfill({ json: { items: state.legacyRoutes || [] } })
    }
    if (pathname === '/api/fms/traffic') {
      state.traffic.push(query)
      const current = state.maps.find(m => m.id === query.mapId)
      const fallback = trafficFrame({
        at, revision: ++state.revision, mapId: current.id, mapInstanceId: current.mapInstanceId, mapVersion: current.version,
      })
      const custom = state.frame && await state.frame(query, fallback)
      return route.fulfill(custom || { json: fallback })
    }
    if (pathname === '/api/fms/planning/metrics') {
      state.metrics.push(query)
      if (query.expectedInstanceId && query.expectedInstanceId !== state.metricsInstance)
        return route.fulfill({ status: 409, json: { code: 'INVALID_STATE', message: 'Planning context changed' } })
      if (query.cycleId === 'p42')
        return route.fulfill({ status: 404, json: { code: 'CYCLE_NOT_FOUND', message: 'Cycle outside available data' } })
      const report = metricsFrame({ instanceId: state.metricsInstance })
      if (state.latestCycle) {
        report.cycleIds.push(state.latestCycle)
        report.cycle.cycleId = query.cycleId || state.latestCycle
      }
      return route.fulfill({ json: report })
    }
    if (pathname === '/api/fms/missions') state.missionReads++
    if (['/api/fms/alarms', '/api/fms/events', '/api/fms/missions'].includes(pathname))
      return route.fulfill({ json: { items: [], nextCursor: null } })
    return route.fulfill({ status: 404 })
  })
  await page.goto(path)
  return state
}

async function trafficProfile(page) {
  await button(page, 'Layers').click()
  await page.getByLabel('Display profile', { exact: true }).selectOption('Traffic')
  await button(page, 'Layers').click()
}

test('one shared snapshot displays the three route parts, reservations and the blocking robot', async ({ page }) => {
  const state = await open(page)
  await expect(button(page, 'Waiting (1)')).toBeVisible()
  await trafficProfile(page)
  await button(page, 'R1 · Busy').click()
  const card = page.getByRole('region', { name: 'Control traffic' })
  await expect(card).toContainText('B · sequence 2')
  await expect(card).toContainText('B · sequence 6')
  await expect(card).toContainText('1.40 m')
  await expect(card).toContainText('Passage · 0 · B → C')
  await expect(card.getByRole('button', { name: 'R2', exact: true })).toBeVisible()
  await expect(page.locator('.route-released-end')).toHaveAttribute('data-sequence-id', '2')
  await expect(page.locator('.route-pending')).toHaveCount(1)
  await expect(page.locator('.route-planned')).toHaveCount(1)
  await expect(page.locator('.traffic-reservations [data-kind="PENDING"]')).toHaveCount(1)
  expect(state.traffic[0]).toEqual({ mapId: floor.id, expectedMapInstanceId: floor.mapInstanceId, expectedMapVersion: '7' })
  expect(state.legacy).toBe(0)

  state.frame = (_query, frame) => ({ json: { ...frame, waits: [], reservations: [],
    routes: [{ ...frame.routes[0], confirmedEnd: demoVisit('B', 6), pendingEnd: null }] } })
  await expect(page.locator('.route-released-end')).toHaveAttribute('data-sequence-id', '6')
  await expect(page.locator('.route-pending')).toHaveCount(0)
  await expect(button(page, 'Waiting (0)')).toBeVisible()
  expect(state.legacy).toBe(0)
})

test('incomplete traffic keeps last known protection and does not display a zero wait count', async ({ page }) => {
  const state = await open(page)
  await trafficProfile(page)
  await expect(button(page, 'Waiting (1)')).toBeVisible()
  await expect(page.locator('.traffic-reservations [data-kind="PENDING"]')).toHaveCount(1)
  state.frame = (_query, frame) => ({ json: { ...frame, complete: false, waits: null, reservations: [], routes: [] } })
  await expect(page.getByText(/^Last known traffic ·/)).toBeVisible()
  await expect(button(page, 'Waiting (count unavailable)')).toBeDisabled()
  await expect(page.locator('.traffic-reservations [data-kind="PENDING"]')).toHaveCount(1)
  expect(state.legacy).toBe(0)

  state.frame = () => ({ status: 503, json: { code: 'UNAVAILABLE', message: 'Dispatch synchronizing' } })
  await expect.poll(() => state.traffic.length).toBeGreaterThan(2)
  await expect(button(page, 'Waiting (count unavailable)')).toBeDisabled()
  await expect(page.locator('.traffic-reservations [data-kind="PENDING"]')).toHaveCount(1)
})

test('one Control snapshot supplies station visits and cargo with explicit completeness', async ({ page }) => {
  let visits = [exchangeVisit]
  let visitsComplete = true
  let loadsKnown = true
  const [drop, pick] = exchangeVisit.operations
  const result = (operation, status) => ({ ...operation, result: { ...operation.result, status } })
  const state = await open(page, 'live', {
    maps: [stationMap],
    frame: (_query, frame) => ({ json: { ...frame, visitsComplete, stations: stationReport(visits, { visitsComplete }),
      participants: [{ ...frame.participants[0], loadsKnown,
        loads: loadsKnown ? [{ loadId: null, loadType: null, weightKg: 0, position: 'L' }] : null }, frame.participants[1]],
    } }),
  })
  const marker = button(page, 'R1 · Busy')
  await expect(marker.locator('.robot-load')).toBeVisible()
  await button(page, 'Search map').click()
  await page.getByRole('tab', { name: 'Stations' }).click()
  const overview = page.getByRole('region', { name: 'Station overview' })
  await expect(overview.getByRole('button', { name: /Side dock.*No assigned visits/ })).toBeVisible()
  await overview.getByRole('button', { name: /Exchange dock/ }).click()
  const station = page.getByRole('region', { name: 'Station visits' })
  await expect(station).toContainText('Approach · B')
  await expect(station).toContainText('Exchange · Drop → Pick')
  await expect(station).toContainText('Order not reported')
  await expect(station.locator('.operation').nth(0)).toContainText('Finished')
  await expect(station.locator('.operation').nth(1)).toContainText('Running')

  visitsComplete = false
  visits = []
  loadsKnown = false
  await expect(station).toContainText('Station visits out of date')
  await expect(station.getByText('Last known current steps')).toBeVisible()
  await expect(station.locator('.operation').nth(0)).toContainText('Finished')
  await expect(marker.locator('.robot-load')).toHaveCount(0)
  await expect(station).not.toContainText('No assigned visits reported')

  visitsComplete = true
  visits = [{ ...exchangeVisit, stepAttempt: 3, stepState: 'FAILED',
    operations: [result(drop, 'FAILED'), { ...pick, result: null }] }]
  await expect(station.locator('.operation').nth(0)).toContainText('Failed')
  await expect(station.locator('.operation').nth(1)).toContainText('Not reported')
  visits = [{ ...exchangeVisit, stepAttempt: 4, stepState: 'FAILED', operations: [drop, result(pick, 'FAILED')] }]
  await expect(station.locator('.operation').nth(0)).toContainText('Finished')
  await expect(station.locator('.operation').nth(1)).toContainText('Failed')
  expect(state.missionReads).toBe(0)
  expect(state.legacy).toBe(0)
})

test('older gateways use the compatible route endpoint with a limited traffic indicator', async ({ page }) => {
  const state = await open(page, 'live', {
    frame: () => ({ status: 404, json: { code: 'NOT_FOUND', message: 'Unknown route' } }),
    legacyRoutes: [{
      mapId: floor.id, mapVersion: floor.version, mapInstanceId: floor.mapInstanceId,
      robotId: 'R1', registrationId: 'reg-R1', missionId: 'M1', stepIndex: 0, progressSource: 'scoped_read',
      released: { nodes: ['A', 'B'], edges: ['AB'] }, planned: { nodes: ['B', 'C'], edges: ['BC'] },
      goals: ['D'], nextMissionId: null,
    }],
  })
  await expect(page.getByText('Limited traffic · route data only')).toBeVisible()
  await expect(page.locator('.route-released')).toHaveCount(1)
  await expect(page.locator('.route-pending, .traffic-reservations')).toHaveCount(0)
  expect(state.legacy).toBeGreaterThan(0)
  expect(state.traffic).toHaveLength(1)
})

test('after a Control restart the new snapshot requires a fresh application check', async ({ page }) => {
  const state = await open(page)
  await expect(button(page, 'Waiting (1)')).toBeVisible()
  await button(page, 'R1 · Busy').click()
  const checks = []
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/application')) checks.push(request.url()) })
  state.frame = (_query, frame) => ({ json: { ...frame, instanceId: 'control-2', waits: [],
    routes: [{ ...frame.routes[0], confirmedEnd: demoVisit('B', 6), pendingEnd: null }] } })
  await expect(page.locator('.route-released-end')).toHaveAttribute('data-sequence-id', '6')
  expect(checks.length).toBeGreaterThan(0)
  await expect(button(page, 'Waiting (0)')).toBeVisible()
  expect(state.legacy).toBe(0)
})

test('switching maps drops a delayed traffic response from the previous map', async ({ page }) => {
  const annex = { ...floor, id: 'annex', name: 'Annex', mapInstanceId: 'annex-1' }
  const state = await open(page, 'live', { maps: [floor, annex] })
  await trafficProfile(page)
  await expect(page.locator('.traffic-reservations [data-kind="PENDING"]')).toHaveCount(1)

  let release
  const pending = new Promise(resolve => { release = resolve })
  let previousPending = false
  state.frame = async (query, frame) => {
    if (query.mapId === floor.id) {
      previousPending = true
      await pending
      return { json: frame }
    }
    return { json: { ...frame, routes: [], participants: [], waits: [], decisions: [], reservations: [] } }
  }
  await expect.poll(() => previousPending).toBe(true)
  try {
    await page.locator('.map-picker').click()
    await page.locator('.n-base-select-option:visible').filter({ hasText: 'Annex' }).click()
    await expect(page.locator('.traffic-reservations')).toHaveCount(0)
  } finally { release() }
  await expect.poll(() => state.traffic.at(-1)?.mapId).toBe(annex.id)
  await expect(button(page, 'Waiting (0)')).toBeVisible()
  await expect(page.locator('.traffic-reservations')).toHaveCount(0)
  expect(state.legacy).toBe(0)
})

test('Planning reads metrics on demand and reloads an evicted cycle or changed context', async ({ page }) => {
  const state = await open(page, 'dashboard')
  expect(state.metrics).toHaveLength(0)
  await button(page, 'Planning').click()
  const summary = page.getByRole('table', { name: 'Planning timing summary' })
  await expect(summary.getByRole('row', { name: 'Validation 0 — — —' })).toBeVisible()
  await expect(summary.getByRole('row', { name: 'State to Dispatch queue 1 0 0 0' })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Planning groups' })).toContainText('128')
  await expect(page.getByRole('table', { name: 'Planning groups' })).toContainText('Found')
  await expect(page.getByText(/Partial history · 6 older cycles evicted/)).toBeVisible()
  expect(state.metrics[0]).toEqual({ mapId: floor.id, expectedMapInstanceId: floor.mapInstanceId })
  await page.getByLabel('Planning cycle', { exact: true }).click()
  await page.locator('.n-base-select-option').filter({ hasText: /^p42$/ }).click()
  await expect(page.getByText(/p42 is outside the available history/)).toBeVisible()
  expect(state.metrics.find(query => query.cycleId === 'p42')).toEqual({ mapId: floor.id, cycleId: 'p42', expectedMapInstanceId: floor.mapInstanceId,
    expectedMapVersion: '7', expectedInstanceId: 'control-1' })
  state.latestCycle = 'p44'
  await button(page, 'Refresh').click()
  await expect(page.getByRole('heading', { name: 'p44 · Applied' })).toBeVisible()
  expect(state.metrics.at(-1)).not.toHaveProperty('cycleId')
  state.metricsInstance = 'control-2'
  await button(page, 'Refresh').click()
  await expect(page.getByText(/Planning context changed. Showing the latest available cycle/)).toBeVisible()
  expect(state.metrics.at(-1)).toEqual({ mapId: floor.id, expectedMapInstanceId: floor.mapInstanceId })
  await button(page, 'Overview').click()
  await expect(page.getByRole('region', { name: 'Planning metrics' })).toHaveCount(0)
})
