import { expect, test } from '@playwright/test'

// The page clock controls the session timer. Seek CSS animations separately.
const frame = (page, ms) => page.locator('main').evaluate((main, ms) => {
  for (const animation of main.getAnimations({ subtree: true })) {
    animation.pause()
    animation.currentTime = ms
  }
  const center = selector => {
    const { x, y, width, height } = main.querySelector(selector).getBoundingClientRect()
    return { x: x + width / 2, y: y + height / 2, width }
  }
  return { east: center('.east'), south: center('.south'), compass: center('.compass'), needle: center('.needle') }
}, ms)

for (const reducedMotion of ['no-preference', 'reduce']) {
  test(`demo sign-in opens the original route after the traffic splash (${reducedMotion})`, async ({ page }) => {
    const apiCalls = []
    let mqttConnections = 0
    await page.route('**/config.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.__FLEET_CONFIG__ = {
        apiBaseUrl: '/entry-test-api', useMocks: false,
        mqttUrl: location.origin.replace('http', 'ws') + '/entry-test-mqtt'
      }`,
    }))
    // A disconnected fleet must not prevent the operator from opening the UI.
    await page.route('**/entry-test-api/**', route => {
      apiCalls.push(new URL(route.request().url()).pathname)
      return route.fulfill({ status: 503, json: { message: 'Fleet offline' } })
    })
    await page.routeWebSocket('**/entry-test-mqtt', () => { mqttConnections++ })
    await page.emulateMedia({ reducedMotion })
    await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') })
    await page.goto('settings?source=entry#traffic')
    const originalUrl = /\/settings\?source=entry#traffic$/
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
    const password = page.getByLabel('Password', { exact: true })
    await expect(page.getByLabel('Username', { exact: true })).toHaveValue('admin')
    await expect(password).toHaveValue('admin')
    await password.fill('admin ')
    await password.press('Enter')
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)

    await password.fill('admin')
    await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'))
    await password.press('Enter')
    const splash = page.getByRole('status').filter({ hasText: 'Starting COMPASS...' })
    await expect(splash).toBeVisible()
    await expect(splash).toContainText(/v\d+\.\d+\.\d+/)
    await expect(splash.locator('.traffic > g')).toHaveCount(6)
    if (reducedMotion === 'reduce') {
      expect(await page.locator('main').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
    } else {
      const before = await frame(page, 1650)
      const crossing = await frame(page, 1800)
      const after = await frame(page, 1950)
      expect(before.south.y).toBeLessThan(before.east.y)
      expect(crossing.south.y).toBeCloseTo(crossing.east.y)
      expect(after.south.y).toBeGreaterThan(after.east.y)
      expect(before.east.x).toBeLessThan(crossing.south.x)
      expect(after.east.x).toBeCloseTo(before.east.x)
      expect((await frame(page, 2500)).east.x).toBeGreaterThan(after.south.x)
      const end = await frame(page, 3000)
      expect(end.needle.x).toBeGreaterThan(end.compass.x)
      expect(end.needle.y).toBeLessThan(end.compass.y)
      expect(end.needle.x).not.toBeCloseTo(crossing.needle.x)
      for (const { needle, compass } of [before, crossing, after, end]) {
        expect(Math.hypot(needle.x - compass.x, needle.y - compass.y)).toBeLessThan(compass.width / 8)
      }
    }
    await page.clock.fastForward(3499)
    await expect(splash).toBeVisible()
    expect(apiCalls).toEqual([])
    expect(mqttConnections).toBe(0)
    await page.clock.fastForward(1)
    const settings = page.getByRole('heading', { name: 'Settings', level: 1 })
    await expect(settings).toBeVisible()
    await expect(splash).toHaveCount(0)
    await page.clock.resume()
    await expect(page).toHaveURL(originalUrl)
    await expect.poll(() => apiCalls.length).toBeGreaterThan(0)
    await expect.poll(() => mqttConnections).toBeGreaterThan(0)

    await page.reload()
    await expect(settings).toBeVisible()
    await expect(page).toHaveURL(originalUrl)
  })
}

test('password visibility toggle keeps the value and never submits the form', async ({ page }) => {
  await page.goto('./')
  const password = page.getByLabel('Password', { exact: true })
  await expect(password).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(password).toHaveAttribute('type', 'text')
  await expect(password).toHaveValue('admin')
  await password.fill('wrong')
  await page.getByRole('button', { name: 'Hide password' }).press('Enter')
  await expect(password).toHaveAttribute('type', 'password')
  await expect(password).toHaveValue('wrong')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await password.press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(password).toBeFocused()
  await password.fill('admin')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('login uses the saved theme and fits a narrow screen', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('./')
  const root = page.locator('html')
  const login = page.getByRole('main')
  const logo = page.getByRole('img', { name: 'COMPASS Fleet Manager System' })
  const form = page.getByRole('form', { name: 'Sign in' })
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(login).toHaveCSS('background-color', 'rgb(38, 47, 61)')
  await expect(logo).toBeVisible()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect((await logo.boundingBox()).x).toBeLessThan((await form.boundingBox()).x)

  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => localStorage.setItem('fm.theme', 'light'))
  await page.reload()
  await expect(login).toHaveCSS('background-color', 'rgb(244, 247, 251)')
  await expect(logo).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport()
  expect((await logo.boundingBox()).y).toBeLessThan((await form.boundingBox()).y)
  expect(await root.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320)

  await page.evaluate(() => localStorage.setItem('fm.theme', 'system'))
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(login).toHaveCSS('background-color', 'rgb(38, 47, 61)')
})
