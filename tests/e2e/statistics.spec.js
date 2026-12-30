import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test.use({ timezoneId: 'Europe/Moscow' })
const now = new Date('2026-12-26T09:00:00Z')
const ago = minutes => new Date(+now - minutes * 60000).toISOString()
const at = ago(1)
const robot = {
  id: 'AMR-02', name: 'Lift', manufacturer: 'KTC', serialNumber: '02', labels: {},
  lifecycle: 'ACTIVE', availability: { state: 'BUSY' }, createdAt: ago(120), updatedAt: at, graphPosition: null, info: null,
  status: {
    connection: 'ONLINE', operatingMode: 'AUTOMATIC', localized: true, pose: { mapId: 'm1', x: 2, y: 1, theta: 0 },
    driving: false, paused: false, missionId: null, lastNodeId: 'p1', lastStateAt: at, factsheetReceivedAt: null,
    power: { stateOfCharge: 70.7, charging: false, voltage: null, range: null },
    safety: { emergencyStop: 'NONE', fieldViolation: false },
  },
}
const fleet = [robot, { ...robot, id: 'AMR-01', name: 'New', serialNumber: '01', status: null, availability: null }]
const alarm = {
  id: 'a1', title: 'Lift blocked', detail: 'Load sensor', source: 'ROBOT', severity: 'CRITICAL', code: 'LIFT',
  robotId: robot.id, missionId: 'M-2', active: true, createdAt: at, clearedAt: null, acknowledgedAt: null, acknowledgedBy: null,
}
const mission = (id, state, minutes) => ({
  id, at: ago(minutes), missionId: 'M-' + id, robotId: robot.id, alarmId: null, source: 'MISSION', type: 'STATE', state,
})
const raised = { id: 5, at, source: 'ALARM', type: 'RAISED', alarmId: alarm.id, missionId: 'M-2', robotId: robot.id,
  title: alarm.title, severity: alarm.severity, code: alarm.code }
const events = [
  { ...mission(1, 'RUNNING', 50), missionId: 'M-2' }, mission(2, 'COMPLETED', 45),
  { ...mission(3, 'FAILED', 20), error: { code: 'NO_ROUTE', message: 'Route not found' } },
  { ...mission(4, 'CANCELED', 10), robotId: 'AMR-01' }, raised,
  { ...raised, id: 6, alarmId: 'a2', severity: 'WARNING', title: 'Low battery', code: 'LOW' },
]

async function open(page, data = events) {
  const calls = []
  await page.clock.setFixedTime(now)
  await page.addInitScript(() => sessionStorage.setItem('fm.gateway.intro', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', route => {
    const { pathname, searchParams } = new URL(route.request().url())
    if (pathname === '/api/fms/events') {
      const q = Object.fromEntries(searchParams)
      calls.push(q)
      const rows = data.filter(e => (!q.robotId || e.robotId === q.robotId) && e.at >= q.from && e.at < q.to &&
        (!q.before || e.id < Number(q.before))).sort((a, b) => b.id - a.id)
      const items = rows.slice(0, Number(q.limit))
      return route.fulfill({ json: { items, nextCursor: rows.length > items.length ? String(items.at(-1).id) : null } })
    }
    const replies = { '/api/health': { status: 'OK' }, '/api/fms/maps': [], '/api/fms/robots': fleet,
      '/api/fms/alarms': { items: [alarm], nextCursor: null }, '/api/fms/routes': { items: [] } }
    return Object.hasOwn(replies, pathname) ? route.fulfill({ json: replies[pathname] }) : route.fulfill({ status: 404 })
  })
  await page.goto('dashboard')
  await expect(page.getByRole('group', { name: 'Period totals' })).toBeVisible()
  return calls
}
const tab = (page, name) => page.getByRole('button', { name, exact: true }).click()
async function select(page, index, label) {
  await page.locator('.report-bar .n-select').nth(index).click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: label }).click()
}

test('live fleet and period totals link to the corresponding filtered views', async ({ page }) => {
  const calls = await open(page)
  expect(calls[0]).toMatchObject({ from: '2026-12-26T03:00:00.000Z', to: now.toISOString(), type: 'STATE,RAISED' })
  await expect(page.locator('.metrics strong')).toHaveText(['1', '1', '1', '0.17', '50%', '2'])
  await expect(page.locator('.live-fleet')).toContainText('Average 71%')
  await expect(page.locator('.critical a')).toHaveAttribute('href', /events.*alarmId=a1/)
  await expect(page.getByRole('table')).toContainText('Route not found')
  await tab(page, 'Robots')
  const rows = page.locator('tbody tr')
  await expect(rows.first()).toContainText('5 m 00 s')
  await expect(rows.first()).toContainText('71%')
  await expect(rows.last().locator('td').last()).toHaveText('—')
  await page.getByRole('button', { name: 'Robot', exact: true }).click()
  await expect(rows.first()).toContainText('AMR-01')
  await page.getByRole('button', { name: 'Failed 1' }).click()
  await expect(rows).toHaveCount(1)
  await expect(rows.getByText('M-3')).toHaveAttribute('href', /missions.*missionId=M-3/)
  await tab(page, 'Alarms')
  await tab(page, 'Critical 1')
  await expect(rows).toHaveCount(1)
  await expect(rows.getByText('Lift blocked')).toHaveAttribute('href', /events.*alarmId=a1/)
  expect(calls).toHaveLength(1)
  await tab(page, 'Overview')
  await page.getByRole('link', { name: 'Busy 1' }).click()
  await expect(page).toHaveURL(/robots.*state=BUSY/)
  await expect(page.locator('tbody')).toContainText('AMR-02')
  await expect(page.locator('tbody')).not.toContainText('AMR-01')
})

test('applies the selected robot and exports all matching outcomes beyond the first page', async ({ page }) => {
  const more = Array.from({ length: 205 }, (_, i) => mission(10 + i, 'COMPLETED', 1))
  const calls = await open(page, events.concat(more))
  expect(calls).toHaveLength(2)
  await select(page, 1, 'AMR-02')
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
  await tab(page, 'Apply')
  await expect(page.locator('.report-caption')).toContainText('Shift 1 · AMR-02')
  expect(calls.at(-1)).toMatchObject({ robotId: 'AMR-02', limit: '200' })
  await page.getByRole('button', { name: 'Completed 206' }).click()
  await expect(page.locator('tbody tr')).toHaveCount(50)
  await page.getByText('Load more', { exact: false }).click()
  await expect(page.locator('tbody tr')).toHaveCount(100)
  const download = page.waitForEvent('download')
  await tab(page, 'Export CSV')
  const csv = await readFile(await (await download).path(), 'utf8')
  expect(csv.split('\r\n')).toHaveLength(207)
  expect(csv).toContain('"M-2"')
  expect(csv).not.toContain('"FAILED"')
})

test('shift validation and saved local times control the current and previous reports', async ({ page }) => {
  const calls = await open(page)
  await page.goto('settings')
  await page.getByText('Work Shifts', { exact: true }).click()
  await page.getByLabel('Start time 1').fill('14:00')
  await tab(page, 'Save shifts')
  await expect(page.getByText('Use a unique start time for each shift.')).toBeVisible()
  await page.getByLabel('Start time 1').fill('07:30')
  await page.getByLabel('Shift name 1').fill('Day')
  await tab(page, 'Save shifts')
  await expect(page.getByText('Work shifts saved')).toBeVisible()
  await page.goto('dashboard')
  await expect(page.locator('.report-caption')).toContainText('Day · All robots')
  expect(calls.at(-1).from).toBe('2026-12-26T04:30:00.000Z')
  await select(page, 0, 'Previous shift')
  await tab(page, 'Apply')
  await expect(page.locator('.report-caption')).toContainText('Shift 3')
  expect(calls.at(-1)).toMatchObject({ from: '2026-12-25T19:00:00.000Z', to: '2026-12-26T04:30:00.000Z' })
  await expect(page.locator('.metrics strong')).toHaveText(['0', '0', '0', '0', '—', '0'])
})

test('a failed page keeps the last full report and blocks incomplete exports', async ({ page }) => {
  await open(page)
  await page.route('**/api/fms/events?*', route => route.request().url().includes('before=')
    ? route.fulfill({ status: 503 }) : route.fulfill({ json: { items: [raised], nextCursor: '5' } }))
  await select(page, 0, 'Last 24 hours')
  await tab(page, 'Apply')
  await expect(page.getByRole('alert')).toContainText('previous complete report')
  await expect(page.locator('.report-caption')).toContainText('Shift 1')
  await expect(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
})

test('custom period fits a narrow screen and uses local time', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const calls = await open(page)
  await select(page, 0, 'Custom period')
  await tab(page, 'Apply')
  await expect(page.getByRole('alert')).toContainText('Select a valid period')
  for (const [label, time] of [['From', '10:00:00'], ['To', '11:45:00']]) {
    const input = page.getByPlaceholder(label, { exact: true })
    await input.click()
    await expect(page.locator('.n-date-panel:visible')).toBeInViewport({ ratio: 0.95 })
    await input.fill('2026-12-26 ' + time)
    await input.press('Enter')
  }
  await tab(page, 'Apply')
  await expect(page.locator('.report-caption')).toContainText('Custom period')
  expect(calls.at(-1)).toMatchObject({ from: '2026-12-26T07:00:00.000Z', to: '2026-12-26T08:45:00.000Z' })
  await expect(page.locator('.metrics strong')).toHaveText(['1', '1', '0', '0.57', '50%', '0'])
})
