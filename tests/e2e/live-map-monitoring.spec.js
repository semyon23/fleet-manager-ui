import { expect, test } from '@playwright/test'
import { map, openLiveMap, robot, trafficFixture } from '../fixtures/liveMap'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const profile = page => page.getByLabel('Display profile', { exact: true })
const camera = page => page.locator('svg.map').evaluate(svg =>
  [svg.getAttribute('viewBox'), svg.querySelector('g[style]').style.transform])
const preferences = page => page.evaluate(() => localStorage.getItem('fm.liveMap.layers'))

async function open(page) {
  const data = trafficFixture()
  data.routes.push({
    ...data.routes[0], robotId: 'R2', missionId: 'M1',
    released: { nodes: ['B'], edges: [] }, planned: { nodes: ['B', 'A'], edges: ['BA'] },
  })
  const other = robot('R3', 'IDLE', 8, 0)
  other.status.pose.mapId = 'annex'
  data.fleet.push(other)
  const at = other.createdAt
  const alarm = (robotId, severity, title) => ({
    id: title, robotId, severity, title, code: 'A1', source: robotId ? 'ROBOT' : 'SYSTEM',
    missionId: null, detail: '', active: true, createdAt: at, acknowledgedBy: null, acknowledgedAt: null, clearedAt: null,
  })
  data.alarms = [
    alarm('R3', 'CRITICAL', 'Other map'), alarm(null, 'WARNING', 'System warning'),
    { ...alarm('R1', 'CRITICAL', 'Drive fault'), acknowledgedAt: at, acknowledgedBy: 'operator' },
    { ...alarm('R2', 'ERROR', 'Resolved'), active: false, clearedAt: at },
  ]
  data.extraMaps = [{ ...map, id: 'annex', name: 'Annex' }]
  await page.clock.setFixedTime(new Date(at))
  await openLiveMap(page, data.fleet, data)
  await expect(page.locator('.robot-marker')).toHaveCount(2)
  return data
}

async function choose(page, name) {
  await button(page, 'Layers').click()
  await profile(page).selectOption(name)
  await button(page, 'Layers').click()
}

test('fullscreen shows all robots on this map, prioritises alarms and restores the operator camera', async ({ page }) => {
  const writes = []
  page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()) })
  await open(page)
  await choose(page, 'Traffic')
  await button(page, 'Waiting (1)').click()
  await button(page, 'R1 · Busy').click()
  await button(page, 'Zoom in').click()
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  const initial = await camera(page)
  const settings = await preferences(page)
  await button(page, 'Enter fullscreen').click()
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden()
  await expect(page.locator('#live-map-robot-list')).toBeHidden()
  await expect(page.locator('#live-map-robot-details')).toBeHidden()
  await expect(page.locator('.toolbar h2')).toHaveText('Workshop')
  await expect(page.locator('.toolbar time')).toBeVisible()
  await expect(page.getByLabel('Fleet status', { exact: true })).toContainText('All robots 2')
  await expect(page.locator('.robot-marker')).toHaveCount(2)
  await expect(page.getByRole('contentinfo')).toContainText('FMS Server')
  await expect(page.getByRole('contentinfo')).toContainText('MQTT')
  const line = page.getByLabel('Active alarms', { exact: true })
  await expect(line).toContainText('Active alarms · 2')
  await expect(line).toContainText('Drive fault')
  await button(page, 'Next alarm').click()
  await expect(line).toContainText('System warning')
  const screen = await camera(page)
  await button(page, 'Zoom in').click()
  await expect.poll(() => camera(page)).not.toEqual(screen)
  await page.keyboard.press('Escape')
  await expect(button(page, 'Waiting (1)')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'Follow selected robot')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#live-map-robot-details h2')).toHaveText('R1')
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  await expect.poll(() => camera(page)).toEqual(initial)
  expect(await preferences(page)).toBe(settings)
  expect(writes).toEqual([])
})

test('the tab fallback preserves Inspect and exits with the button or Escape in light mode', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('fm.theme', 'light')
    Element.prototype.requestFullscreen = () => Promise.reject(new Error('Denied'))
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page)
  await button(page, 'Search map').click()
  const input = page.getByRole('searchbox', { name: 'Find map object' })
  await input.fill('AB')
  await input.press('Enter')
  const inspect = page.getByRole('complementary', { name: 'Map object' })
  await expect(inspect).toContainText('Mission · M0')
  await expect(inspect).toContainText('Mission · M1')
  for (const escape of [true, false]) {
    await button(page, 'Enter fullscreen').click()
    await expect(inspect).toBeHidden()
    await expect(page.locator('.monitoring')).toBeVisible()
    expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(false)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    if (escape) await page.keyboard.press('Escape')
    else await button(page, 'Exit fullscreen').click()
    await expect(inspect).toContainText('AB · A → B')
    await expect(inspect).toBeVisible()
  }
})

test('Settings and Layers preserve legacy Custom settings and edits across presets and reload', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('fm.liveMap.layers')) {
      localStorage.setItem('fm.liveMap.layers', JSON.stringify({ robotPath: false, grid: false, zoneOpacity: 33 }))
    }
  })
  await open(page)
  await button(page, 'Layers').click()
  await expect(profile(page)).toHaveValue('Custom')
  await expect(page.getByRole('checkbox', { name: 'Intermediate path' })).not.toBeChecked()
  await profile(page).selectOption('Stations')
  await expect(page.locator('.fleet-route')).toHaveCount(0)
  await page.goto('settings?tab=map')
  await expect(profile(page)).toHaveValue('Stations')
  await profile(page).selectOption('Custom')
  await expect(page.getByLabel('Zone opacity')).toHaveValue('33')
  await expect(page.getByRole('checkbox', { name: 'Metric grid' })).not.toBeChecked()
  await profile(page).selectOption('Traffic')
  await page.getByText('Metric grid', { exact: true }).click()
  await expect(profile(page)).toHaveValue('Custom')
  await button(page, 'Restore defaults').click()
  await expect(profile(page)).toHaveValue('Operator')
  await page.reload()
  await expect(profile(page)).toHaveValue('Operator')
  await profile(page).selectOption('Custom')
  await expect(page.getByRole('checkbox', { name: 'Metric grid' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'Shared routes' })).toBeChecked()
})

test('shared routes follow reported direction, release, version and recovery without reloading the map', async ({ page }) => {
  const data = await open(page)
  const road = page.locator('.shared-routes path')
  await expect(road).toHaveCount(0)
  await choose(page, 'Traffic')
  await expect(road).toHaveAttribute('data-direction', 'opposite')
  await expect(road).toHaveClass(/planned/)
  await expect(page.locator('.shared-routes circle')).toHaveCount(2)
  data.routes[1].released = data.routes[0].released
  data.routes[1].planned = { nodes: [], edges: [] }
  await expect(road).toHaveAttribute('data-direction', 'same')
  await expect(road).not.toHaveClass(/planned/)
  data.routes[1].mapVersion = 2
  await expect(road).toHaveCount(0)
  data.routes[1].mapVersion = 1
  await expect(road).toHaveCount(1)
  const pattern = '**/api/fms/routes?*'
  await page.route(pattern, route => route.fulfill({ status: 503, json: {} }))
  await expect(page.getByText(/Route data is out of date/)).toBeVisible()
  await expect(road).toHaveCount(0)
  await page.unroute(pattern)
  await expect(road).toHaveCount(1)
  await button(page, 'Enter fullscreen').click()
  await expect(road).toHaveCount(0)
  if (await page.evaluate(() => !!document.fullscreenElement)) await page.evaluate(() => document.exitFullscreen())
  else await button(page, 'Exit fullscreen').click()
  await expect(road).toHaveCount(1)
})

test('a failed alarm poll cannot turn last known alarms into an all-clear', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fm.events.pollSeconds', '1'))
  const data = await open(page)
  await button(page, 'Enter fullscreen').click()
  const line = page.getByLabel('Active alarms', { exact: true })
  await expect(line).toContainText('Drive fault')
  const pattern = '**/api/fms/alarms?*'
  await page.route(pattern, route => route.fulfill({ status: 503, json: {} }))
  await expect(line).toContainText('Last known alarms')
  await expect(line).toContainText('Drive fault')
  data.alarms.length = 0
  await page.unroute(pattern)
  await expect(line).toHaveText('No active alarms')
  await page.reload()
  await expect(button(page, 'Enter fullscreen')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
})
