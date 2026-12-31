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
