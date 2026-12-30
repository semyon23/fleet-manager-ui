import { expect, test } from '@playwright/test'
import { map, openLiveMap, trafficFixture } from '../fixtures/liveMap'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const panel = page => page.locator('#live-map-robot-details')
const search = page => page.getByRole('searchbox', { name: /Search robots/ })
const nav = (page, name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name })
const camera = page => page.locator('svg.map').evaluate(svg =>
  [svg.getAttribute('viewBox'), svg.querySelector('g[style]').style.transform])

async function open(page) {
  const data = trafficFixture()
  data.extraMaps = [{ ...map, id: 'annex', name: 'Annex' }]
  await page.clock.setFixedTime(new Date(data.fleet[0].status.lastStateAt))
  await openLiveMap(page, data.fleet, data)
  await expect(page.locator('.robot-marker')).toHaveCount(2)
  return data
}

async function chooseMap(page, name) {
  await page.locator('.map-picker').click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: name }).click()
  await expect(page.locator('.map-picker')).toContainText(name)
  await expect(button(page, 'Map version 1')).toBeVisible()
}

async function pan(page) {
  const box = await page.locator('svg.map').boundingBox()
  await page.mouse.move(box.x + 80, box.y + 120)
  await page.mouse.down()
  await page.mouse.move(box.x + 141, box.y + 150, { steps: 3 })
  await page.mouse.up()
}

test('Back from a mission and reload restore both filters, search, panels and a manually positioned camera', async ({ page }) => {
  await open(page)
  await button(page, 'Waiting (1)').click()
  await page.getByLabel('Robot activity').selectOption('mission')
  await search(page).fill('M0')
  await button(page, 'R1 · Busy').click()
  await button(page, 'Zoom in').click()
  await pan(page)
  const original = await camera(page)
  await panel(page).getByRole('link', { name: 'Open mission' }).click()
  await expect(page).toHaveURL(/missions\?missionId=M0/)
  await page.goBack()
  async function checkView() {
    await expect(button(page, 'Waiting (1)')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByLabel('Robot activity')).toHaveValue('mission')
    await expect(search(page)).toHaveValue('M0')
    await expect(panel(page).locator('h2')).toHaveText('R1')
    await expect(button(page, 'R1 · Busy')).toHaveAttribute('aria-pressed', 'true')
    await expect(button(page, 'Follow selected robot')).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(() => camera(page)).toEqual(original)
  }
  await checkView()
  await page.reload()
  await checkView()
})

test('returning from Events and Robots follows the current position and respects closed panels', async ({ page }) => {
  const data = await open(page)
  await button(page, 'R1 · Busy').click()
  await button(page, 'Hide robot details').click()
  await button(page, 'Zoom in').click()
  const [zoom, center] = await camera(page)
  await nav(page, 'Events').click()
  await expect(page).toHaveURL(/events$/)
  data.fleet[0].status.pose.x = 11
  await page.route('**/api/fms/robots', r => r.fulfill({ json: data.fleet }))
  const poll = page.waitForResponse('**/api/fms/robots')
  await nav(page, 'Live Map').click()
  await poll
  await expect(button(page, 'Follow selected robot')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => (await camera(page))[1]).not.toBe(center)
  await expect(panel(page)).toHaveCount(0)
  await expect(page.locator('#live-map-robot-list')).toBeHidden()
  expect((await camera(page))[0]).toBe(zoom)
  await nav(page, 'Robots').click()
  await expect(page).toHaveURL(/robots$/)
  await nav(page, 'Live Map').click()
  await expect(button(page, 'R1 · Busy')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page)).toHaveCount(0)
})

test('cameras are independent per map and Reset view clears only the current workspace', async ({ page }) => {
  await open(page)
  await button(page, 'Zoom in').click()
  await pan(page)
  const workshop = await camera(page)
  await chooseMap(page, 'Annex')
  const fitted = await camera(page)
  await button(page, 'Zoom out').click()
  const annex = await camera(page)
  await chooseMap(page, 'Workshop')
  await expect.poll(() => camera(page)).toEqual(workshop)
  await chooseMap(page, 'Annex')
  await page.reload()
  await expect(page.locator('.map-picker')).toContainText('Annex')
  await expect.poll(() => camera(page)).toEqual(annex)
  await button(page, 'Busy (0)').click()
  await search(page).fill('R2')
  await button(page, 'Robot details').click()
  await button(page, 'Reset view').click()
  await expect(button(page, 'All robots (0)')).toHaveAttribute('aria-pressed', 'true')
  await expect(panel(page)).toHaveCount(0)
  await expect(search(page)).toBeHidden()
  await expect.poll(() => camera(page)).toEqual(fitted)
  await chooseMap(page, 'Workshop')
  await expect.poll(() => camera(page)).toEqual(workshop)
  await chooseMap(page, 'Annex')
  await expect.poll(() => camera(page)).toEqual(fitted)
})

test('new robot and node links override the previous selection and hidden filters', async ({ page }) => {
  await open(page)
  await button(page, 'Waiting (1)').click()
  await button(page, 'R1 · Busy').click()
  await page.goto('live?robotId=R2')
  await expect(panel(page).locator('h2')).toHaveText('R2')
  await expect(button(page, 'R2 · Busy')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(page, 'All robots (2)')).toHaveAttribute('aria-pressed', 'true')
  await page.goto('live?mapId=annex&nodeId=B')
  await expect(page.locator('.map-picker')).toContainText('Annex')
  await expect(page.getByRole('complementary', { name: 'Map object' })).toContainText('Waypoint · B')
  await button(page, 'Reset view').click()
  await expect(page).toHaveURL(/\/live$/)
  await expect(page.locator('.object-focus')).toHaveCount(0)
})

test('a removed robot or a replacement with the same ID cannot inherit the selection', async ({ page }) => {
  const data = await open(page)
  await button(page, 'R1 · Busy').click()
  await expect(panel(page).locator('h2')).toHaveText('R1')
  data.fleet[0].createdAt = '2024-01-01T00:00:00Z'
  await page.reload()
  await expect(button(page, 'R1 · Busy')).toHaveAttribute('aria-pressed', 'false')
  await expect(page).not.toHaveURL(/robotId=/)
  await expect(panel(page)).toHaveCount(0)
  await button(page, 'R1 · Busy').click()
  await expect(panel(page).locator('h2')).toHaveText('R1')
  data.fleet.shift()
  await page.reload()
  await expect(button(page, 'R2 · Busy')).toBeVisible()
  await expect(page).not.toHaveURL(/robotId=/)
  await expect(panel(page)).toHaveCount(0)
})

test('a live registration change clears the selection even when the serial and timestamp match', async ({ page }) => {
  const data = trafficFixture()
  data.fleet[0].registrationId = 'reg-1'
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  await openLiveMap(page, data.fleet, data)
  await button(page, 'R1 · Busy').click()
  await expect(panel(page).locator('h2')).toHaveText('R1')
  data.fleet[0].registrationId = 'reg-2'
  await expect(button(page, 'R1 · Busy')).toHaveAttribute('aria-pressed', 'false')
  await expect(panel(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/robotId=/)
})

test('a stale position can restore robot details but cannot restart following', async ({ page }) => {
  const data = await open(page)
  await button(page, 'R1 · Busy').click()
  await expect(button(page, 'Follow selected robot')).toHaveAttribute('aria-pressed', 'true')
  data.fleet[0].status.lastStateAt = new Date(Date.parse(data.fleet[0].status.lastStateAt) - 120000).toISOString()
  await page.reload()
  await expect(panel(page).locator('h2')).toHaveText('R1')
  await expect(button(page, 'Follow selected robot')).toBeDisabled()
  await expect(button(page, 'Follow selected robot')).toHaveAttribute('aria-pressed', 'false')
})

test('a new coordinate frame discards the old camera and does not restore tracking', async ({ page }) => {
  await open(page)
  await button(page, 'R1 · Busy').click()
  await button(page, 'Zoom in').click()
  const changed = { ...map, version: 2, meta: { ...map.meta, origin: [-2, 0] } }
  await page.route('**/api/fms/maps', r => r.fulfill({ json: [changed] }))
  await page.route('**/api/fms/maps/workshop', r => r.fulfill({ json: { ...changed, waypoints: [], edges: [] } }))
  await page.reload()
  await expect(button(page, 'Map version 2')).toBeVisible()
  await expect(button(page, 'Follow selected robot')).toBeDisabled()
  await expect(panel(page)).toHaveCount(0)
  const initial = await camera(page)
  await button(page, 'Fit to map').click()
  expect(await camera(page)).toEqual(initial)
})

test('a late fleet response cannot undo Reset view or trigger another fleet request', async ({ page }) => {
  const data = await open(page)
  await button(page, 'R1 · Busy').click()
  await expect(panel(page).locator('h2')).toHaveText('R1')
  let release
  const gate = new Promise(resolve => { release = resolve })
  let requests = 0
  await page.route('**/api/fms/robots', async route => {
    requests++
    await gate
    await route.fulfill({ json: data.fleet })
  })
  await page.reload()
  await expect(button(page, 'Map version 1')).toBeVisible()
  await expect(panel(page)).toHaveCount(0)
  await expect(page.locator('.robot-marker')).toHaveCount(0)
  await button(page, 'Reset view').click()
  release()
  await expect(button(page, 'R1 · Busy')).toHaveAttribute('aria-pressed', 'false')
  await expect(panel(page)).toHaveCount(0)
  expect(requests).toBe(1)
})

test('compact mode keeps the search on automatic collapse and another tab starts independently', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('fm.theme', 'light'))
  await open(page)
  await button(page, 'Robots (2)').click()
  await search(page).fill('R1')
  await page.locator('#live-map-robot-list li button').click()
  await expect(panel(page).locator('h2')).toHaveText('R1')
  await expect(search(page)).toBeHidden()
  await page.reload()
  await expect(page.getByText('Robot search applied')).toBeVisible()
  await expect(button(page, 'Reset view')).toBeInViewport()
  await button(page, 'Robots (1)').click()
  await expect(search(page)).toHaveValue('R1')
  const other = await context.newPage()
  await open(other)
  await expect(panel(other)).toHaveCount(0)
  await expect(button(other, 'Robots (2)')).toHaveAttribute('aria-expanded', 'false')
  await other.close()
  await expect(search(page)).toHaveValue('R1')
})

test('Live Map still works when browser session storage is disabled', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('Storage disabled') } })
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await open(page)
  await chooseMap(page, 'Annex')
  await button(page, 'Reset view').click()
  await nav(page, 'Robots').click()
  await nav(page, 'Live Map').click()
  await expect(page.locator('.robot-marker')).toHaveCount(2)
  expect(errors).toEqual([])
})
