import { expect, test } from '@playwright/test'

test.use({ timezoneId: 'Europe/Moscow' })

test('Live Map opens first and all sections remain accessible on narrow screens', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('fm.demo.signedIn', '1'))
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { useMocks: true, mqttUrl: '' }",
  }))
  await page.clock.setFixedTime(new Date('2026-12-25T22:03:04Z'))
  await page.goto('./')
  await expect(page).toHaveURL(/\/live$/)
  const header = page.getByRole('banner')
  const nav = header.getByRole('navigation')
  const footer = page.getByRole('contentinfo')
  await expect(header.getByRole('img', { name: 'COMPASS Fleet Manager System' })).toBeVisible()
  await expect(header.locator('time span')).toHaveText(['26.12.2026', '01:03:04'])
  await expect(nav.locator('[aria-current=page]')).toHaveText('Live Map')
  await expect(footer).toContainText('FMS Server · Mock')
  await expect(footer).toContainText('MQTT · Off')
  for (const width of [1366, 768, 360]) {
    await page.setViewportSize({ width, height: 720 })
    for (const bar of [header, nav, footer]) {
      expect(await bar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    }
    await expect(header.getByRole('link', { name: 'Settings' })).toBeInViewport()
    await expect(footer).toBeInViewport()
  }
  for (const name of ['Robots', 'Missions', 'Events', 'Maps', 'Statistics', 'Settings', 'Live Map']) {
    const link = header.getByRole('link', { name, exact: true })
    await expect(link).toBeInViewport()
    await link.click()
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name, level: 1, exact: true })).toBeVisible()
  }
})

test('Time filters and the new map dialog fit a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  await page.addInitScript(() => sessionStorage.setItem('fm.demo.signedIn', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: 'window.__FLEET_CONFIG__ = { useMocks: true }' }))
  for (const path of ['missions?tab=history', 'events?tab=journal']) {
    await page.goto(path)
    await page.locator('.n-date-picker input').first().click()
    await expect(page.locator('.n-date-panel')).toBeInViewport({ ratio: 0.99 })
  }
  await page.goto('maps')
  await page.getByText('+ New map').click()
  await expect(page.getByText('Create & open editor')).toBeVisible()
  const modal = page.locator('.n-modal')
  expect(await modal.evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(375)
})

test('Maps distinguishes an unavailable server from an empty list and retries once', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('fm.gateway.intro', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  let attempts = 0
  await page.route('**/api/**', async r => {
    const path = new URL(r.request().url()).pathname
    if (path === '/api/fms/maps' && ++attempts === 1) {
      await new Promise(resolve => setTimeout(resolve, 300))
      return r.fulfill({ status: 503 })
    }
    const json = path.endsWith('/health') ? { status: 'OK' } : path.endsWith('/alarms') ? { items: [], nextCursor: null } : []
    return r.fulfill({ json })
  })
  await page.goto('maps')
  await expect(page.getByRole('alert')).toContainText('Maps unavailable')
  await expect(page.getByText('No maps yet', { exact: false })).toHaveCount(0)
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByText('No maps yet', { exact: false })).toBeVisible()
  expect(attempts).toBe(2)
})
