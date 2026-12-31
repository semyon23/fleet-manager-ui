import { expect, test } from '@playwright/test'
import { map, openLiveMap, trafficFixture } from '../fixtures/liveMap'

const visits = page => page.getByRole('region', { name: 'Station visits' })
const camera = page => page.locator('svg.map g[style]').first().evaluate(el => el.style.transform)

function action(actionType, id, type) {
  const actionParameters = [{ key: 'loadId', value: id }]
  if (type) actionParameters.push({ key: 'loadType', value: type })
  return { actionType, actionParameters }
}

function stationFixture() {
  const data = trafficFixture()
  data.routes = []
  data.stations[0].interactionNodeIds = ['C', 'D']
  data.stations[0].compassRequirements = {
    version: 1, station: { allowedActions: ['pick', 'drop'], maxLoadMassKg: 900 },
    approaches: { C: { maxLoadMassKg: 600 } },
  }
  data.stations.push({ id: 'S2', name: 'Legacy', kind: 'loading', u: 44, v: 130, interactionNodeIds: ['C'] })
  const [current, next] = data.missions
  const at = current.startedAt
  current.steps = [
    { nodeId: 'A', actions: [action('pick', 'PL-001', 'EUR')] },
    { nodeId: 'S', actions: [action('drop', 'PL-001'), action('pick', 'PL-002', 'Box')] },
    { nodeId: 'C' },
    { nodeId: 'S', actions: [action('drop', 'PL-002')] },
  ]
  current.currentStep = 1
  current.stepStates = [
    { state: 'COMPLETED', startedAt: at, finishedAt: at },
    { state: 'RUNNING', startedAt: at, finishedAt: null, actions: [
      { actionType: 'pick', actionId: 'in', status: 'RUNNING' },
      { actionType: 'drop', actionId: 'out', status: 'FINISHED' },
    ] },
  ]
  data.fleet[1].status.missionId = null
  Object.assign(next, {
    state: 'ASSIGNED', startedAt: null, currentStep: null, stepStates: [],
    steps: [{ nodeId: 'S', actions: [action('pick', 'PL-003')] }],
  })
  return data
}

async function find(page, name) {
  await page.getByRole('button', { name: 'Search map', exact: true }).click()
  const field = page.getByRole('searchbox', { name: 'Find map object' })
  await field.fill(name)
  await field.press('Enter')
}

async function open(page, data, interval = 30) {
  await page.clock.setFixedTime(new Date())
  await page.addInitScript(seconds => localStorage.setItem('fm.missions.pollSeconds', String(seconds)), interval)
  await openLiveMap(page, data.fleet, data)
  await expect(page.locator('.robot-marker')).toHaveCount(data.fleet.length)
}

test('Station inspection separates a current exchange from return visits and preserves the map on Back', async ({ page }) => {
  const writes = []
  page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()) })
  await open(page, stationFixture())
  await find(page, 'Dock 2')
  const card = visits(page)
  const current = card.getByRole('article').first()
  await expect(current).toContainText('Step 2')
  await expect(current).toContainText('Exchange · Drop → Pick')
  await expect(current.locator('.operation')).toHaveText([/Drop.*PL-001.*EUR.*Finished/, /Pick.*PL-002.*Box.*Running/])
  await expect(card).toContainText('Upcoming visits · 2')
  await expect(card).toContainText('Service order not reported')
  await expect(card.getByRole('article').filter({ hasText: 'Step 4' })).toContainText('PL-002')
  await expect(card.getByRole('article').filter({ hasText: 'PL-003' })).toContainText('Planned')
  const conditions = page.locator('details.conditions')
  await expect(conditions.locator('p').first()).toBeHidden()
  await conditions.getByText('Station requirements').click()
  await expect(conditions).toContainText('Approach C')
  await expect(conditions).toContainText('Max load mass (kg) · 600')
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  const original = await camera(page)
  await current.getByRole('link', { name: 'PL-002' }).click()
  await expect(page.locator('.journey.focused')).toContainText('PL-002')
  await page.goBack()
  await expect(current).toContainText('Exchange')
  await expect.poll(() => camera(page)).toBe(original)
  await current.getByRole('link', { name: 'R1' }).click()
  await expect(page).toHaveURL(/robots\?robotId=R1/)
  await page.goBack()
  await current.getByRole('link', { name: 'M0' }).click()
  await expect(page).toHaveURL(/missions\?missionId=M0/)
  expect(writes).toEqual([])
})

test('Assigned visits share one bulk read and do not claim a station with a common approach', async ({ page }) => {
  const data = stationFixture()
  data.fleet.shift()
  const next = data.missions.pop()
  data.missions = Array.from({ length: 5 }, (_, i) => ({ ...next, id: 'Visit-' + i }))
  const reads = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/fms/missions')) reads.push(path)
  })
  await open(page, data)
  expect(reads).toEqual([])
  await find(page, 'Dock 2')
  const card = visits(page)
  await expect(card).toContainText('Upcoming visits · 5')
  await expect(card.getByRole('article')).toHaveCount(3)
  await card.getByRole('button', { name: 'Show more visits' }).click()
  await expect(card.getByRole('article')).toHaveCount(5)
  await find(page, 'Legacy')
  await expect(card).toContainText('No assigned visits reported')
  await expect(page.getByText('Station requirements')).toHaveCount(0)
  expect(reads).toEqual(['/api/fms/missions'])
})

test('A station opened before the fleet arrives can verify visits on the first mission read', async ({ page }) => {
  const data = stationFixture()
  let release
  data.fleetReady = new Promise(resolve => { release = resolve })
  await page.clock.setFixedTime(new Date())
  await page.addInitScript(() => localStorage.setItem('fm.missions.pollSeconds', '30'))
  await openLiveMap(page, data.fleet, data)
  try {
    await find(page, 'Dock 2')
    await expect(visits(page)).toContainText('Loading station visits')
  } finally {
    release()
  }
  await expect(visits(page)).toContainText('Exchange')
})

test('Inspection drops broken mission links on failure, recovers and discards stale state', async ({ page }) => {
  const data = stationFixture()
  await open(page, data, 1)
  await find(page, 'Dock 2')
  const card = visits(page)
  await expect(card).toContainText('Exchange')
  const endpoint = '**/api/fms/missions?**'
  await page.route(endpoint, route => route.fulfill({ status: 503 }))
  await expect(card).toContainText('Station visits unavailable')
  await expect(card.getByRole('link')).toHaveCount(0)
  data.missions[0].state = 'PAUSED'
  await page.unroute(endpoint)
  await expect(card).toContainText('Mission paused')
  await expect(card).toContainText('Last reported · RUNNING')
  await page.clock.setFixedTime(new Date(Date.now() + 60_000))
  await expect(card).toContainText('Some visits could not be verified')
  await expect(card.getByRole('link')).toHaveCount(0)
})

test('A station with the same ID on a different map has no visits from the previous map', async ({ page }) => {
  const data = stationFixture()
  data.extraMaps = [{ ...map, id: 'other', name: 'Other hall' }]
  await open(page, data)
  await find(page, 'Dock 2')
  await expect(visits(page)).toContainText('Exchange')
  await page.locator('.map-picker').click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: 'Other hall' }).click()
  await expect(visits(page)).toHaveCount(0)
  await find(page, 'Dock 2')
  await expect(visits(page)).toContainText('No assigned visits reported')
})

const lookup = page => page.getByRole('button', { name: 'Search map', exact: true })
const stationsTab = page => page.getByRole('tab', { name: 'Stations' })
const overview = page => page.getByRole('region', { name: 'Station overview' })

async function showStations(page) {
  await lookup(page).click()
  await stationsTab(page).click()
  return overview(page)
}

test('Stations tab counts distinct targets and restores the filtered search and centered map on Back', async ({ page }) => {
  const data = stationFixture()
  data.stations.push({ id: 'Belt', kind: 'custom', u: 60, v: 50, compassStation: { version: 1, type: 'conveyor' } })
  data.missions[1].steps.push({ nodeId: 'Belt' })
  const writes = []
  page.on('request', r => { if (r.method() !== 'GET') writes.push(r.url()) })
  await open(page, data)
  const panel = await showStations(page)
  const rows = panel.getByRole('listitem')
  const field = panel.getByRole('searchbox')
  const type = panel.getByLabel('Station type')
  const activity = panel.getByLabel('Station activity')
  await expect(panel.getByRole('button', { name: 'All 3' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Current 1' })).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Upcoming 2' })).toBeVisible()
  await panel.getByRole('button', { name: 'No visits 1' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Legacy')
  await panel.getByRole('button', { name: 'All 3' }).click()
  await type.selectOption('conveyor')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('Belt')
  await panel.getByRole('button', { name: 'Reset' }).click()
  await field.fill('m1')
  await expect(rows).toHaveCount(2)
  await field.fill('R1')
  await expect(rows).toHaveCount(1)
  await type.selectOption('loading')
  await activity.selectOption('pick')
  await field.fill('PL-001')
  await expect(panel).toContainText('No matching stations')
  await field.fill('pl-002')
  await activity.selectOption('exchange')
  await panel.getByRole('button', { name: 'Current 1' }).click()
  await expect(rows).toContainText('Upcoming · 2')
  await expect(rows).toContainText(/Drop Finished.*Pick Running/)
  await field.press('Enter')
  await expect(visits(page)).toContainText('Exchange')
  const centered = await page.locator('svg.map').evaluate(svg => {
    const canvas = svg.getBoundingClientRect()
    const point = svg.querySelector('.object-focus circle').getBoundingClientRect()
    return Math.hypot(point.x + point.width / 2 - canvas.x - canvas.width / 2,
      point.y + point.height / 2 - canvas.y - canvas.height / 2)
  })
  expect(centered).toBeLessThan(2)
  await visits(page).getByRole('link', { name: 'M0' }).first().click()
  await expect(page).toHaveURL(/missions\?missionId=M0/)
  await page.goBack()
  await expect(visits(page)).toContainText('Exchange')
  await lookup(page).click()
  await expect(stationsTab(page)).toHaveAttribute('aria-selected', 'true')
  await expect(field).toHaveValue('pl-002')
  await expect(type).toHaveValue('loading')
  await expect(activity).toHaveValue('exchange')
  await expect(panel.getByRole('button', { name: 'Current 1' })).toHaveAttribute('aria-pressed', 'true')
  await field.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(visits(page)).toContainText('Exchange')
  await lookup(page).click()
  await expect(field).toHaveValue('pl-002')
  expect(writes).toEqual([])
})

test('Stations tab shares the bulk read with Inspect and never polls per station', async ({ page }) => {
  const data = stationFixture()
  data.fleet.shift()
  data.missions.shift()
  for (let i = 0; i < 80; i++) data.stations.push({ id: 'Park-' + i, u: i, v: 65, kind: 'parking' })
  const reads = []
  page.on('request', r => {
    const path = new URL(r.url()).pathname
    if (path.startsWith('/api/fms/missions')) reads.push(path)
  })
  await open(page, data)
  await lookup(page).click()
  const objects = page.getByRole('tab', { name: 'Objects' })
  await expect(objects).toHaveAttribute('aria-selected', 'true')
  expect(reads).toEqual([])
  await objects.press('ArrowRight')
  const panel = overview(page)
  await expect(panel.getByRole('button', { name: 'Upcoming 1' })).toBeVisible()
  await expect(panel.getByRole('listitem')).toHaveCount(30)
  await panel.getByRole('button', { name: 'Show more stations' }).click()
  await expect(panel.getByRole('listitem')).toHaveCount(60)
  await panel.getByRole('searchbox').fill('park-79')
  await expect(panel.getByRole('listitem')).toHaveCount(1)
  await panel.getByRole('button', { name: 'Reset' }).click()
  await panel.getByRole('button', { name: 'Upcoming 1' }).click()
  await panel.getByRole('listitem').getByRole('button').click()
  await expect(visits(page)).toContainText('Upcoming visits · 1')
  await lookup(page).click()
  await expect(panel.getByRole('listitem')).toHaveCount(1)
  await stationsTab(page).press('ArrowLeft')
  await expect(page.getByRole('searchbox', { name: 'Find map object' })).toBeVisible()
  expect(reads).toEqual(['/api/fms/missions'])
})

test('Stations tab scopes every page to the map and discards an incomplete list', async ({ page }) => {
  const data = stationFixture()
  data.fleet.shift()
  const assigned = data.missions[1]
  const other = { ...assigned, id: 'M2', steps: [{ nodeId: 'S2' }] }
  const cursor = '1700000000000:M1'
  const reads = []
  await open(page, data, 1)
  let broken = false
  await page.route('**/api/fms/missions?**', route => {
    const query = new URL(route.request().url()).searchParams
    const before = query.get('before')
    reads.push([query.get('mapId'), before])
    if (!before) return route.fulfill({ json: { items: [assigned], nextCursor: cursor } })
    return route.fulfill({ json: { items: [assigned, other], nextCursor: broken ? cursor : null } })
  })
  const panel = await showStations(page)
  await expect(panel.getByRole('button', { name: 'Upcoming 2' })).toBeVisible()
  await expect(panel.getByRole('listitem').filter({ hasText: 'Upcoming · 1' })).toHaveCount(2)
  expect(reads.slice(0, 2)).toEqual([[map.id, null], [map.id, cursor]])
  broken = true
  await expect(panel).toContainText('Station visits unavailable')
  await expect(panel.getByRole('button', { name: 'Upcoming —' })).toBeVisible()
  await expect(panel).not.toContainText('No assigned visits')
})

test('Stations tab distinguishes traffic waits, pauses and failures and clears unavailable assignments', async ({ page }) => {
  const data = stationFixture()
  const step = data.missions[0].stepStates[1]
  step.waitingForTraffic = true
  await open(page, data, 1)
  const panel = await showStations(page)
  const rows = panel.getByRole('listitem')
  const activity = panel.getByLabel('Station activity')
  await activity.selectOption('waiting')
  await expect(rows).toContainText('Waiting for traffic')
  step.waitingForTraffic = false
  data.missions[0].state = 'PAUSED'
  await activity.selectOption('paused')
  await expect(rows).toContainText('Paused')
  data.missions[0].state = 'RUNNING'
  step.actions[0].status = 'FAILED'
  await activity.selectOption('failed')
  await expect(rows).toContainText('Pick Failed')
  const endpoint = '**/api/fms/missions?**'
  await page.route(endpoint, route => route.fulfill({ status: 503 }))
  await expect(panel).toContainText('Station visits unavailable')
  await expect(rows).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Current —' })).toBeVisible()
  await activity.selectOption('')
  await expect(rows).toHaveCount(2)
  await expect(panel).not.toContainText('No assigned visits')
  await page.unroute(endpoint)
  await expect(panel).toContainText('Pick Failed')
  await page.clock.setFixedTime(new Date(Date.now() + 60_000))
  await expect(panel).toContainText('Some visits could not be verified')
  await expect(panel).not.toContainText('Pick Failed')
  await expect(rows.filter({ hasText: 'Dock 2' })).toContainText('Incomplete data')
})

test('Stations tab clears filters on a different map and ignores a late mission list', async ({ page }) => {
  const data = stationFixture()
  data.fleet.shift()
  data.missions.shift()
  data.extraMaps = [{ ...map, id: 'other', name: 'Other hall' }]
  await open(page, data)
  let release
  const delayed = new Promise(resolve => { release = resolve })
  await page.route('**/api/fms/missions?**', async route => {
    await delayed
    await route.fallback()
  }, { times: 1 })
  const panel = await showStations(page)
  await expect(panel).toContainText('Loading station visits')
  await panel.getByRole('searchbox').fill('Dock')
  await page.locator('.map-picker').click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: 'Other hall' }).click()
  await expect(page.locator('.map-picker')).toContainText('Other hall')
  await lookup(page).click()
  await expect(page.getByRole('searchbox', { name: 'Find map object' })).toBeVisible()
  await stationsTab(page).click()
  await expect(panel.getByRole('searchbox')).toHaveValue('')
  await expect(panel.getByRole('button', { name: 'No visits 2' })).toBeVisible()
  const response = page.waitForResponse('**/api/fms/missions?**')
  release()
  await response
  await expect(panel.getByRole('button', { name: 'No visits 2' })).toBeVisible()
  await expect(panel).not.toContainText('M1')
})
