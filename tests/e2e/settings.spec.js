import { test, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })
async function open(page, tab = 'general') {
  const calls = []
  const alarms = []
  await page.addInitScript(() => {
    sessionStorage.setItem('fm.gateway.intro', '1')
    localStorage.setItem('fm.events.pollSeconds', '1')
  })
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route(/\/(api|other|bad)\//, route => {
    const path = new URL(route.request().url()).pathname
    calls.push(path)
    if (path === '/bad/health') return route.fulfill({ contentType: 'text/html', body: '<html></html>' })
    if (path.endsWith('/health')) return route.fulfill({ json: { status: path === '/api/health' ? 'OK' : 'DEGRADED' } })
    if (path.endsWith('/alarms')) return route.fulfill({ json: { items: alarms, nextCursor: null } })
    return route.fulfill({ json: [] })
  })
  await page.goto('settings?tab=' + tab)
  await expect(page.getByRole('contentinfo')).toContainText('FMS Server · Online')
  return { calls, alarms }
}

test('status panel uses the current connection and links to editable settings', async ({ page }) => {
  await open(page)
  const footer = page.getByRole('contentinfo')
  await footer.getByText('FMS Server · Online', { exact: false }).click()
  const status = page.getByRole('dialog', { name: 'System Status' })
  await expect(status).toContainText('0 / 0')
  await expect(status.locator('dd').last()).toHaveText('—')
  await page.keyboard.press('Escape')
  await expect(status).not.toBeVisible()
  await button(page, 'MQTT · Off').click()
  await status.getByRole('link').click()
  await expect(page.getByText('Server connections')).toBeVisible()
  await expect(status).not.toBeVisible()
  await expect(page.getByText('Diagnostics', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Users', { exact: true })).toHaveCount(0)
})

test('checks a draft independently, cancels and applies a different server on reload', async ({ page }) => {
  const { calls } = await open(page, 'connection')
  const field = name => page.getByLabel('FMS Server ' + name, { exact: true })
  const check = () => button(page, 'Test connection to FMS Server').click()
  await field('port').fill('65536')
  await button(page, 'Apply').click()
  await expect(page.getByRole('alert')).toContainText('65535')
  await button(page, 'Cancel').click()
  await field('path').fill('/bad')
  await check()
  await expect(page.locator('.check [role=status]')).toContainText('Invalid health response')
  await expect.poll(() => calls.includes('/bad/health')).toBe(true)
  await field('path').fill('/other')
  await check()
  await expect(page.locator('.check [role=status]')).toContainText('Degraded')
  expect(calls).not.toContain('/other/fms/robots')
  await expect(page.getByRole('contentinfo')).toContainText('FMS Server · Online')
  await button(page, 'Cancel').click()
  await expect(field('path')).toHaveValue('/api')
  await field('path').fill('/other')
  await button(page, 'Apply').click()
  await expect(page.getByRole('contentinfo')).toContainText('FMS Server · Degraded')
  await expect.poll(() => calls.includes('/other/fms/robots')).toBe(true)
  await expect(field('path')).toHaveValue('/other')
  await button(page, 'Restore defaults').click()
  await expect(field('path')).toHaveValue('/api')
  await page.getByRole('switch', { name: 'Demo mode' }).click()
  await button(page, 'Apply').click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await button(page, 'Sign in').click()
  await expect(page.getByRole('contentinfo')).toContainText('FMS Server · Mock')
})

test('MQTT test waits for broker acknowledgement and never subscribes', async ({ page }) => {
  const packets = []
  let accepted = false
  await page.routeWebSocket('**/mqtt', ws => ws.onMessage(data => {
    packets.push(data[0])
    if (data[0] === 16) ws.send(Buffer.from([32, 2, 0, accepted ? 0 : 5]))
  }))
  await open(page, 'connection')
  await page.getByRole('switch', { name: 'Enable MQTT' }).click()
  await page.getByLabel('MQTT Broker host', { exact: true }).fill('127.0.0.1')
  await page.getByLabel('MQTT Broker port', { exact: true }).fill(new URL(page.url()).port || '80')
  const testBroker = button(page, 'Test connection to MQTT Broker')
  await testBroker.click()
  const result = page.locator('.check [role=status]').last()
  await expect(result).toContainText(/denied|closed/i)
  accepted = true
  await testBroker.click()
  await expect(result).toContainText('Connected')
  expect(packets).toEqual([16, 16])
  await expect(page.getByRole('contentinfo')).toContainText('MQTT · Off')
  await button(page, 'Apply').click()
  await expect(page.getByRole('contentinfo')).toContainText('MQTT · Online')
  await expect(page.getByRole('switch', { name: 'Enable MQTT' })).toHaveAttribute('aria-checked', 'true')
})

test('map settings and Live Map share preferences without a load switch', async ({ page }) => {
  await open(page, 'map')
  await expect(page.getByText(/cargo|load/i)).toHaveCount(0)
  await page.getByText('Robot names', { exact: true }).click()
  await page.getByText('Station names', { exact: true }).click()
  await page.getByRole('link', { name: 'Live Map' }).click()
  await button(page, 'Layers').click()
  const names = page.getByRole('checkbox', { name: 'Robot names' })
  await expect(names).toHaveAttribute('aria-checked', 'false')
  await names.click()
  await page.getByRole('link', { name: 'Settings' }).click()
  await button(page, 'Map Display').click()
  await expect(names).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByRole('checkbox', { name: 'Station names' })).toHaveAttribute('aria-checked', 'false')
})

test('notification threshold, muted sound and popup controls persist', async ({ page }) => {
  const { alarms } = await open(page, 'notifications')
  await expect(page.getByText('Test sound')).toHaveCount(0)
  const sound = page.getByRole('switch', { name: 'Alarm sound' })
  await expect(sound).toHaveAttribute('aria-checked', 'false')
  await page.locator('label').filter({ hasText: 'Critical' }).click()
  await sound.click()
  await page.reload()
  await expect(sound).toHaveAttribute('aria-checked', 'true')
  await sound.click()
  await expect(page.getByRole('radio', { name: 'Critical' })).toBeChecked()
  const alarm = { id: 'a1', title: 'Low battery', detail: '', code: 'LOW', severity: 'WARNING',
    active: true, source: 'ROBOT', robotId: 'R-1', missionId: null, createdAt: new Date().toISOString(),
    clearedAt: null, acknowledgedAt: null, acknowledgedBy: null }
  await expect(page.getByRole('contentinfo')).toContainText('FMS Server · Online')
  alarms.push(alarm)
  await expect(page.getByRole('banner')).toContainText('1unacknowledged alarms')
  await expect(page.getByText(/Low battery/)).toHaveCount(0)
  alarms.push({ ...alarm, id: 'a2', title: 'Emergency stop', severity: 'CRITICAL' })
  await expect(page.getByText('Critical · R-1 · Emergency stop')).toBeVisible()
  await page.getByRole('switch', { name: 'Pop-up notifications' }).click()
  alarms.push({ ...alarm, id: 'a3', title: 'New critical alarm', severity: 'CRITICAL' })
  await expect(page.getByRole('banner')).toContainText('3unacknowledged alarms')
  await expect(page.getByText(/New critical alarm/)).toHaveCount(0)
})
