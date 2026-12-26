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
