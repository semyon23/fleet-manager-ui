import { expect, test } from '@playwright/test'
import { map, openLiveMap, robot, trafficFixture } from '../fixtures/liveMap'

const rows = page => page.getByRole('list', { name: 'Fleet robots' }).getByRole('button')
const details = page => page.locator('#live-map-robot-details')
const activity = page => page.getByRole('combobox', { name: 'Robot activity' })
const markers = page => page.locator('.robot-marker')

async function showAttention(page, count) {
  await page.getByRole('button', { name: `Robots (${count})`, exact: true }).click()
  await activity(page).selectOption({ label: 'Needs attention' })
}

test('Needs attention ranks the current map, excludes routine work and centers the selected robot', async ({ page }) => {
  const data = trafficFixture()
  const annex = { ...map, id: 'annex', name: 'Annex' }
  const otherFloor = robot('Other', 'ERROR', 3, 0)
  otherFloor.status.pose.mapId = annex.id
  otherFloor.status.safety.emergencyStop = 'REMOTE'
  const guard = robot('Guard', 'BUSY', 8, 0)
  guard.status.safety.fieldViolation = true
  const stopped = robot('Stop', 'ERROR', 12, 0)
  stopped.status.safety = { emergencyStop: 'MANUAL', fieldViolation: true }
  data.missions[1].state = 'PAUSED'
  data.fleet.push(guard, robot('Charge', 'CHARGING', 6, 0), stopped, otherFloor)
  const unexpected = []
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (request.method() !== 'GET' || /\/fms\/(robots|missions)\//.test(path)) unexpected.push(path)
  })
  await page.clock.setFixedTime(new Date())
  await openLiveMap(page, data.fleet, { ...data, extraMaps: [annex] })
  await showAttention(page, 5)
  await expect(rows(page)).toHaveText([/Stop.*Emergency stop/, /Guard.*Protective field/, /R2.*Mission paused/])
  await expect(markers(page)).toHaveCount(3)
  const search = page.getByRole('searchbox', { name: /Search robots/ })
  await search.fill('M1')
  await expect(rows(page)).toHaveText([/R2/])
  await expect(markers(page)).toHaveCount(1)
  await search.clear()
  await rows(page).first().click()
  await expect(details(page).locator('h2')).toHaveText('Stop')
  const selected = page.getByRole('button', { name: 'Stop · Error', exact: true })
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => selected.evaluate(marker => {
    const box = marker.ownerSVGElement.getBoundingClientRect()
    const { e, f } = marker.getScreenCTM()
    return Math.hypot(e - box.left - box.width / 2, f - box.top - box.height / 2)
  })).toBeLessThan(2)
  await details(page).getByRole('button', { name: 'Open diagnostics' }).click()
  await expect(page.getByRole('dialog')).toContainText('Diagnostics · Stop')
  await page.keyboard.press('Escape')
  await page.locator('.map-picker').click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: 'Annex' }).click()
  await expect(rows(page)).toHaveText([/Other.*Emergency stop/])
  expect(unexpected).toEqual([])
})

test('a compact light workspace opens a robot without coordinates and restores the filter', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => localStorage.setItem('fm.theme', 'light'))
  const lost = robot('Lost', 'NOT_READY', 3, 0)
  lost.assignedMapId = map.id
  Object.assign(lost.status, { pose: null, localized: false })
  await page.clock.setFixedTime(new Date())
  await openLiveMap(page, [lost, robot('Idle', 'IDLE', 5, 0)])
  await showAttention(page, 2)
  await expect(rows(page)).toHaveText([/Localization lost/])
  await expect(markers(page)).toHaveCount(0)
  await rows(page).click()
  await expect(activity(page)).toBeHidden()
  await expect(details(page)).toContainText('Position unavailable')
  await expect(details(page).locator('h2')).toHaveText('Lost')
  await page.reload()
  await expect(details(page).locator('h2')).toHaveText('Lost')
  await page.getByRole('button', { name: 'Robots (1)', exact: true }).click()
  await expect(activity(page)).toHaveValue('attention')
  await expect(rows(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(markers(page)).toHaveCount(0)
})

function liftAlarm(unit) {
  return {
    id: 'lift-fault', robotId: unit.id, registrationId: unit.registrationId, severity: 'CRITICAL',
    title: 'Lift fault', code: 'LIFT_FAULT', source: 'ROBOT', missionId: null, detail: '',
    active: true, createdAt: unit.createdAt, acknowledgedAt: null, acknowledgedBy: null, clearedAt: null,
  }
}

test('an active critical alarm opens its exact event and Back restores the attention list', async ({ page }) => {
  const unit = robot('Lift', 'IDLE', 7, 0)
  unit.registrationId = 'today'
  const alarm = liftAlarm(unit)
  await page.clock.setFixedTime(new Date())
  await openLiveMap(page, [unit], { alarms: [
    { ...alarm, id: 'old', registrationId: 'previous', title: 'Old alarm' },
    { ...alarm, id: 'warning', severity: 'WARNING', title: 'Low battery' }, alarm,
  ] })
  await page.route('**/api/fms/events?**', route => route.fulfill({ json: { items: [], nextCursor: null } }))
  await showAttention(page, 1)
  await expect(rows(page)).toHaveText([/Lift.*Critical error/])
  await rows(page).click()
  await details(page).getByRole('link', { name: 'Open alarm' }).click()
  await expect(page).toHaveURL(/\/events\?.*alarmId=lift-fault(?:&|$)/)
  await expect(page.getByRole('dialog', { name: 'Alarm details' }).locator('h2')).toHaveText('Lift fault')
  await page.goBack()
  await expect(activity(page)).toHaveValue('attention')
  await expect(rows(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(details(page).locator('h2')).toHaveText(unit.id)
})

test('a failed alarm poll keeps the last issue without an active link until recovery', async ({ page }) => {
  const unit = robot('Lift', 'IDLE', 7, 0)
  const alarms = [liftAlarm(unit)]
  await page.addInitScript(() => localStorage.setItem('fm.events.pollSeconds', '30'))
  await page.clock.setFixedTime(new Date())
  await openLiveMap(page, [unit], { alarms })
  await showAttention(page, 1)
  await rows(page).click()
  const link = details(page).getByRole('link', { name: 'Open alarm' })
  await expect(link).toBeVisible()
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const activePoll = url => url.pathname === '/api/fms/alarms' && url.searchParams.get('active') === 'true'
  await page.route(activePoll, route => route.fulfill({ status: 503 }), { times: 1 })
  await refresh()
  await expect(rows(page)).toContainText('Last known · Critical error')
  await expect(link).toHaveCount(0)
  await expect(details(page).getByRole('button', { name: 'Open diagnostics' })).toBeVisible()
  alarms.length = 0
  await refresh()
  await expect(rows(page)).toHaveCount(0)
  await expect(details(page)).toHaveCount(0)
})

test('a newly reported state removes the last problem and clears the selected robot', async ({ page }) => {
  const unit = robot('Drive', 'ERROR', 10, 0)
  unit.status.errors = [{ errorType: 'Motor fault', level: 'CRITICAL' }]
  const now = new Date()
  await page.clock.setFixedTime(now)
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  await openLiveMap(page, [unit])
  await showAttention(page, 1)
  await expect(rows(page)).toContainText('Critical error')
  await rows(page).click()
  await expect(details(page).locator('h2')).toHaveText(unit.id)
  const next = new Date(now.getTime() + 1000)
  await page.clock.setFixedTime(next)
  unit.availability.state = 'IDLE'
  Object.assign(unit.status, { errors: [], lastStateAt: next.toISOString() })
  await expect(rows(page)).toHaveCount(0)
  await expect(markers(page)).toHaveCount(0)
  await expect(details(page)).toHaveCount(0)
  await activity(page).selectOption('all')
  await expect(markers(page)).toHaveCount(1)
})

test('a fleet outage does not turn every robot into a separate connection failure', async ({ page }) => {
  const offline = robot('Down', 'OFFLINE', 3, 0)
  offline.status.connection = 'OFFLINE'
  const healthy = robot('Healthy', 'IDLE', 8, 0)
  const now = new Date()
  await page.clock.setFixedTime(now)
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  await openLiveMap(page, [offline, healthy])
  await showAttention(page, 2)
  await expect(rows(page)).toHaveText([/Down.*Connection lost/])
  const warning = page.locator('#live-map-robot-list').getByText('Robot updates unavailable', { exact: true })
  const failPoll = route => route.fulfill({ status: 503 })
  await page.route('**/api/fms/robots', failPoll)
  await expect(warning).toBeVisible()
  await activity(page).selectOption('all')
  await activity(page).selectOption('attention')
  await expect(rows(page)).toHaveText([/Down.*Last known.*Connection lost/])
  const next = new Date(now.getTime() + 1000)
  await page.clock.setFixedTime(next)
  healthy.status.lastStateAt = next.toISOString()
  await page.unroute('**/api/fms/robots', failPoll)
  await expect(warning).toHaveCount(0)
  await expect(rows(page)).toHaveText([/Down.*Connection lost/])
  await page.clock.setFixedTime(new Date(next.getTime() + 11_000))
  await expect(rows(page)).toHaveText([/Down.*Connection lost/, /Healthy.*Stale telemetry/])
})
