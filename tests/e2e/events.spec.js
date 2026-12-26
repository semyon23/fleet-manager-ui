import { test, expect } from '@playwright/test'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const ago = seconds => new Date(Date.now() - seconds * 1000).toISOString()
const alarm = (id, fields = {}) => ({
  id: 'al-' + id, title: 'Robot offline', code: 'ROBOT_OFFLINE', detail: 'No connection to the robot',
  severity: 'CRITICAL', source: 'ROBOT', robotId: 'AMR-07', missionId: 'M-184',
  active: true, createdAt: ago(120 + id), clearedAt: null, acknowledgedAt: null, acknowledgedBy: null, ...fields,
})
const raised = a => ({
  id: 100, at: a.createdAt, source: 'ALARM', type: 'RAISED', title: a.title, code: a.code,
  severity: a.severity, robotId: a.robotId, missionId: a.missionId, alarmId: a.id,
})
async function open(page, url = 'events') {
  const alarms = [
    alarm(1),
    alarm(2, { title: 'Path blocked', code: 'PATH_BLOCKED', source: 'TRAFFIC', severity: 'WARNING', robotId: 'AMR-02' }),
    alarm(3, { title: 'Safety stop', code: 'SAFETY_STOP', robotId: 'AMR-04', severity: 'ERROR', acknowledgedAt: ago(45) }),
    alarm(4, { title: 'Low battery', code: 'LOW_BATTERY', severity: 'WARNING', active: false, clearedAt: ago(30) }),
    alarm(5, { title: 'Connection restored', active: false, clearedAt: ago(60), acknowledgedAt: ago(25) }),
    alarm(6, { title: 'Previous stop', active: false, clearedAt: ago(40), acknowledgedAt: ago(20) }),
  ]
  const events = [raised(alarms[0]), ...Array.from({ length: 53 }, (_, i) => ({
    id: 99 - i, at: ago(150 + i), source: 'SYSTEM', type: 'MAP_SAVED', mapId: 'Hall-' + i,
    robotId: null, missionId: null, alarmId: null, version: 3,
  }))]
  const state = { alarms, events, ack: [], queries: [], fail: false }
  await page.addInitScript(() => {
    sessionStorage.setItem('fm.demo.signedIn', '1')
    if (!localStorage.getItem('fm.events.pollSeconds')) localStorage.setItem('fm.events.pollSeconds', '1')
  })
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', route => {
    const { pathname, searchParams } = new URL(route.request().url())
    const q = Object.fromEntries(searchParams)
    const respond = json => route.fulfill({ json })
    const paginate = (rows, size) => {
      const start = Number(q.before || 0)
      const end = start + size
      return respond({ items: rows.slice(start, end), nextCursor: end < rows.length ? String(end) : null })
    }
    if (pathname === '/api/health') return respond({ status: 'OK' })
    if (pathname === '/api/fms/robots' || pathname === '/api/fms/maps') return respond([])
    if (pathname === '/api/fms/alarms') {
      if (state.fail) return route.fulfill({ status: 503 })
      const rows = alarms.filter(a => (!q.active || String(a.active) === q.active) &&
        (!q.acknowledged || String(!!a.acknowledgedAt) === q.acknowledged) &&
        (!q.robotId || a.robotId === q.robotId) && (!q.severity || a.severity === q.severity))
      return paginate(rows, q.active === 'false' ? 1 : Number(q.limit))
    }
    if (pathname.startsWith('/api/fms/alarms/')) {
      const a = alarms.find(a => a.id === pathname.split('/')[4])
      if (!a) return route.fulfill({ status: 404 })
      if (pathname.endsWith('/ack') && route.request().method() === 'POST') {
        state.ack.push(a.id)
        if (state.reject === a.id) return route.fulfill({ status: 503, json: { message: 'Rejected' } })
        a.acknowledgedAt = ago(0)
      }
      return respond(a)
    }
    if (pathname === '/api/fms/events') {
      state.queries.push(q)
      const rows = events.filter(e => ['robotId', 'missionId', 'alarmId', 'source', 'type'].every(k => !q[k] || q[k].split(',').includes(e[k])))
      return paginate(rows, Number(q.limit))
    }
    return route.fulfill({ status: 404 })
  })
  await page.goto(url)
  return state
}

test('Alarms confirms a fixed selection, reports partial failure and keeps active alarms', async ({ page }) => {
  const state = await open(page)
  await expect(button(page, 'Open 4')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Select al-1' }).check()
  await page.getByRole('checkbox', { name: 'Select al-2' }).check()
  await button(page, 'Acknowledge selected (2)').click()
  await button(page, 'Cancel').click()
  expect(state.ack).toEqual([])
  state.reject = 'al-2'
  await button(page, 'Acknowledge selected (2)').click()
  await button(page, 'Acknowledge').click()
  await expect(page.getByText(/1 acknowledged, 1 failed/)).toBeVisible()
  expect(state.ack.sort()).toEqual(['al-1', 'al-2'])
  await expect(page.getByRole('row').filter({ hasText: 'Robot offline' })).toContainText('Yes')
  await expect(button(page, 'Active 3')).toBeVisible()
  await button(page, 'Reset').click()
  await page.getByPlaceholder('Find alarm or code').fill('low_battery')
  await button(page, 'Acknowledge all (1)').click()
  state.alarms.push(alarm(7, { code: 'LOW_BATTERY', title: 'Another warning' }))
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await button(page, 'Acknowledge').click()
  await expect.poll(() => state.ack.length).toBe(3)
  expect(state.ack[2]).toBe('al-4')
  await expect(page.locator('tbody tr')).toHaveCount(1)
})

test('Closed archive and journal deep links retain the alarm context', async ({ page }) => {
  const state = await open(page)
  await button(page, 'Closed').click()
  await button(page, 'Load more').click()
  await button(page, 'Previous stop').click()
  await expect(button(page, 'Acknowledge')).toHaveCount(0)
  await page.getByRole('link', { name: 'Open in Journal' }).click()
  await expect(page.getByText('Alarm · al-6')).toBeVisible()
  await expect.poll(() => state.queries.at(-1)?.alarmId).toBe('al-6')
  await page.getByText('Alarm · al-6').click()
  await expect(page.getByRole('dialog')).toContainText('Previous stop')
  expect(state.ack).toEqual([])
})

test('Acknowledgement leaves an active alarm visible and stale updates disable commands', async ({ page }) => {
  // Only a manual retry may resolve the failed poll in this scenario.
  const now = Date.now()
  await page.clock.install({ time: new Date(now) })
  await page.clock.pauseAt(new Date(now + 1000))
  const state = await open(page)
  await button(page, 'Robot offline').click()
  await button(page, 'Acknowledge').click()
  await expect(page.getByRole('dialog')).toContainText('Active · acknowledged')
  await button(page, 'Path blocked').click()
  state.fail = true
  await page.clock.fastForward(1000)
  await expect(page.getByRole('alert')).toContainText('last known alarms')
  await expect(button(page, 'Acknowledge')).toBeDisabled()
  await expect(page.locator('tbody tr')).toHaveCount(4)
  state.fail = false
  await button(page, 'Retry').click()
  await expect(button(page, 'Acknowledge')).toBeEnabled()
  expect(state.ack).toEqual(['al-1'])
})

test('Journal keeps the reading position, filters, exports only shown events and opens the original alarm', async ({ page }) => {
  const state = await open(page, 'events?tab=journal')
  await expect(page.locator('tbody tr')).toHaveCount(50)
  await button(page, 'Load more').click()
  await expect(page.locator('tbody tr')).toHaveCount(54)
  const scroll = page.locator('.event-scroll')
  const before = await scroll.evaluate(el => el.scrollTop)
  expect(before).toBeGreaterThan(0)
  state.events.unshift({ ...state.events[0], id: 101, type: 'ACKED' })
  await expect(button(page, 'New events ↑')).toBeVisible()
  expect(await scroll.evaluate(el => el.scrollTop)).toBe(before)
  await button(page, 'New events ↑').click()
  await expect(page.locator('tbody tr').first()).toContainText('Alarm acknowledged')
  await page.getByPlaceholder('Mission ID').fill('M-184')
  await button(page, 'Search').click()
  await expect(page.locator('tbody tr')).toHaveCount(2)
  await page.getByPlaceholder('Find in loaded events').fill('raised')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  const download = page.waitForEvent('download')
  await button(page, 'Export CSV').click()
  const file = await download
  const stream = await file.createReadStream()
  let csv = ''
  for await (const chunk of stream) csv += chunk.toString()
  expect(csv).toContain('ROBOT_OFFLINE')
  expect(csv).not.toContain('ACKED')
  await button(page, 'Alarm: Robot offline').click()
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read'])
  await button(page, 'Copy event').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('ROBOT_OFFLINE')
  await page.getByRole('link', { name: 'Open alarm' }).click()
  await expect(page.getByRole('dialog')).toContainText('ROBOT_OFFLINE')
})

test('General settings remember the events interval independently', async ({ page }) => {
  await open(page, 'settings')
  await page.getByText('General', { exact: true }).click()
  const interval = page.locator('[aria-labelledby="events-interval"]')
  await interval.locator('label').filter({ hasText: /^10 s$/ }).click()
  await page.reload()
  await page.getByText('General', { exact: true }).click()
  await expect(interval.getByRole('radio', { name: '10 s', exact: true })).toBeChecked()
  await expect(page.locator('[aria-labelledby="fleet-interval"]').getByRole('radio', { name: '5 s' })).toBeChecked()
})

test('Counter and acknowledgement targets cover all unacknowledged pages', async ({ page }) => {
  const state = await open(page)
  state.alarms.push(...Array.from({ length: 250 }, (_, i) =>
    alarm(20 + i, { active: false, clearedAt: ago(5), title: 'Archived warning ' + i })))
  await expect(button(page, 'Not acknowledged 253')).toBeVisible()
  await expect(page.getByTitle('Unacknowledged alarms')).toContainText('253')
  await page.getByPlaceholder('Find alarm or code').fill('Archived warning 249')
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await button(page, 'Acknowledge all (1)').click()
  await button(page, 'Acknowledge').click()
  await expect.poll(() => state.ack).toEqual(['al-269'])
  await expect(button(page, 'Not acknowledged 252')).toBeVisible()
})

test('Journal can load older entries during a slow background refresh', async ({ page }) => {
  await open(page, 'events?tab=journal')
  const rows = page.locator('tbody tr')
  await expect(rows).toHaveCount(50)
  let release
  const held = new Promise(resolve => { release = resolve })
  await page.route('**/api/fms/events?*', async route => {
    if (!new URL(route.request().url()).searchParams.has('before')) await held
    await route.fallback()
  })
  await page.waitForRequest('**/api/fms/events?*')
  const refreshed = page.waitForResponse(r => r.url().includes('/fms/events?') && !new URL(r.url()).searchParams.has('before'))
  try {
    await button(page, 'Load more').click({ timeout: 3000 })
    await expect(rows).toHaveCount(54, { timeout: 2000 })
  } finally {
    release()
  }
  await refreshed
  await expect(rows).toHaveCount(54)
})

test('Escape closes details from the alarm and journal rows', async ({ page }) => {
  await open(page)
  const dialog = page.getByRole('dialog')
  await button(page, 'Robot offline').click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await button(page, 'Journal').click()
  await page.locator('.event-title').first().click()
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
