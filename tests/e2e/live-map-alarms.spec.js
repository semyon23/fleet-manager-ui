import { expect, test } from '@playwright/test'
import { map, openLiveMap, robot } from '../fixtures/liveMap'

const at = seconds => new Date(Date.UTC(2026, 11, 30, 12, 0, seconds)).toISOString()
const acknowledged = { acknowledgedAt: at(20), acknowledgedBy: 'operator' }
const button = (page, name) => page.getByRole('button', { name, exact: true })
const rows = page => page.getByRole('list', { name: 'Fleet robots' }).getByRole('button')
const badge = (page, id) => button(page, id + ' · Idle').locator('.robot-alarm')

function alarm(robotId, severity, title, second, overrides = {}) {
  return {
    id: 'alarm-' + second, robotId, severity, title, code: title.toUpperCase().replaceAll(' ', '_'),
    source: robotId ? 'ROBOT' : 'SYSTEM', missionId: null, detail: '', active: true, createdAt: at(second),
    acknowledgedAt: null, acknowledgedBy: null, clearedAt: null, ...overrides,
  }
}

async function open(page, alarms, annexRobotId) {
  const ids = new Set(alarms.map(a => a.robotId).filter(Boolean))
  const fleet = Array.from(ids, (id, i) => robot(id, 'IDLE', 2 + i * 3, 0))
  const annex = { ...map, id: 'annex', name: 'Annex' }
  for (const r of fleet) {
    if (r.id === annexRobotId) r.status.pose.mapId = annex.id
    r.createdAt = at(0)
    r.updatedAt = r.status.lastStateAt = at(30)
  }
  await page.clock.setFixedTime(new Date(at(30)))
  await page.addInitScript(() => localStorage.setItem('fm.events.pollSeconds', '30'))
  return openLiveMap(page, fleet, { alarms, extraMaps: [annex] })
}

test('With alarms ranks robots on this map by severity, acknowledgement and time', async ({ page }) => {
  await open(page, [
    alarm('R1', 'CRITICAL', 'Before registration', -1),
    alarm('R1', 'INFO', 'Maintenance reminder', 1),
    alarm('R2', 'WARNING', 'Low battery', 2),
    alarm('R3', 'ERROR', 'Lift fault', 10, acknowledged),
    alarm('R4', 'ERROR', 'Door blocked', 4),
    alarm('R5', 'ERROR', 'Drive fault', 5),
    alarm('R6', 'WARNING', 'Route blocked', 8),
    alarm('R6', 'CRITICAL', 'Emergency stop', 3, acknowledged),
    alarm('R6', 'ERROR', 'Old fault', 7, { active: false, clearedAt: at(9) }),
    alarm('R7', 'CRITICAL', 'Other floor', 11),
    alarm(null, 'CRITICAL', 'Service down', 12),
  ], 'R7')
  await button(page, 'All robots (6)').click()
  await expect(rows(page)).toHaveCount(6)
  await expect(page.locator('.robot-alarm-summary')).toHaveCount(0)
  await button(page, 'With alarms (6)').click()
  await expect(rows(page).locator('.id')).toHaveText(['R6', 'R5', 'R4', 'R3', 'R2', 'R1'])
  const summary = rows(page).first().locator('.robot-alarm-summary')
  await expect(summary).toContainText('Critical')
  await expect(summary).toContainText('Emergency stop')
  await expect(summary).toContainText('2')
  await expect(badge(page, 'R6')).toHaveAttribute('data-severity', 'CRITICAL')
  await expect(badge(page, 'R6')).toHaveAttribute('data-count', '2')
  await expect(badge(page, 'R6')).toHaveAttribute('data-unacknowledged', '1')
  await expect(badge(page, 'R3')).toHaveAttribute('data-unacknowledged', '0')
  const search = page.getByRole('searchbox', { name: /Search robots/ })
  await search.fill('ROUTE_BLOCKED')
  await expect(rows(page).locator('.id')).toHaveText(['R6'])
  await expect(page.locator('.robot-marker')).toHaveCount(1)
  await search.fill('low battery')
  await expect(rows(page).locator('.id')).toHaveText(['R2'])
  await search.clear()
  await page.locator('.map-picker').click()
  await page.locator('.n-base-select-option:visible').filter({ hasText: 'Annex' }).click()
  await expect(button(page, 'With alarms (1)')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveText([/Other floor/])
})

test('the highest severity opens its exact alarm and Back restores the filtered map', async ({ page }) => {
  const alarms = [
    alarm('R1', 'WARNING', 'Low battery', 10),
    alarm('R1', 'CRITICAL', 'Emergency stop', 1),
  ]
  const requests = []
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/fms/alarms') requests.push(request.method())
  })
  await open(page, alarms)
  await page.route('**/api/fms/alarms/alarm-1/ack', r => r.fulfill({ json: Object.assign(alarms[1], acknowledged) }))
  await page.route('**/api/fms/events?**', r => r.fulfill({ json: { items: [], nextCursor: null } }))
  const filter = button(page, 'With alarms (1)')
  await filter.click()
  await rows(page).click()
  await expect(badge(page, 'R1')).toHaveAttribute('data-unacknowledged', '2')
  await expect(button(page, 'Acknowledge')).toHaveCount(0)
  const details = page.locator('#live-map-robot-details')
  const links = details.locator('a[href*="alarmId="]')
  await expect(links.first()).toContainText('Emergency stop')
  await button(page, 'Zoom in').click()
  const camera = () => page.locator('svg.map').evaluate(svg =>
    [svg.getAttribute('viewBox'), svg.querySelector('g[style]').style.transform])
  const before = await camera()
  await links.first().click()
  await expect(page).toHaveURL(/\/events\?.*alarmId=alarm-1(?:&|$)/)
  const dialog = page.getByRole('dialog', { name: 'Alarm details' })
  await expect(dialog.locator('h2')).toHaveText('Emergency stop')
  await dialog.getByRole('button', { name: 'Acknowledge', exact: true }).click()
  await expect(dialog).toContainText('Active · acknowledged')
  await page.goBack()
  await expect(filter).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(details.locator('h2')).toHaveText('R1')
  await expect(links.first()).toContainText('Emergency stop')
  await expect(details.locator('.alarm').first()).toContainText('Acknowledged')
  await expect(badge(page, 'R1')).toHaveAttribute('data-unacknowledged', '1')
  await expect(badge(page, 'R1')).toHaveAttribute('data-count', '2')
  await expect.poll(camera).toEqual(before)
  expect(requests).toEqual(['GET', 'GET'])
})

test('a replacement robot with the same ID cannot inherit legacy alarms', async ({ page }) => {
  const alarms = [alarm('R1', 'ERROR', 'Previous registration', 3)]
  await page.addInitScript(() => localStorage.setItem('fm.fleet.pollSeconds', '1'))
  const fleet = await open(page, alarms)
  await button(page, 'With alarms (1)').click()
  await rows(page).click()
  await expect(page.locator('#live-map-robot-details')).toContainText('Previous registration')
  fleet[0].registrationId = 'new'
  await expect(button(page, 'With alarms (0)')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#live-map-robot-details')).toHaveCount(0)
  alarms.push(alarm('R1', 'WARNING', 'New alarm', 19, { registrationId: 'new' }))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(rows(page)).toContainText('New alarm')
  await expect(badge(page, 'R1')).toHaveAttribute('data-count', '1')
})

test('a failed alarm poll preserves the last summary until a complete update succeeds', async ({ page }) => {
  const alarms = [alarm('R1', 'ERROR', 'Lift blocked', 1), alarm('R1', 'WARNING', 'Low battery', 2)]
  await open(page, alarms)
  await button(page, 'With alarms (1)').click()
  const indicator = badge(page, 'R1')
  await expect(indicator).toHaveAttribute('data-count', '2')
  const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  Object.assign(alarms[0], { active: false, clearedAt: at(15) })
  const activePoll = url => url.pathname === '/api/fms/alarms' && url.searchParams.get('active') === 'true'
  await page.route(activePoll, r => r.fulfill({ status: 503 }), { times: 1 })
  await refresh()
  await expect(indicator).toHaveAttribute('data-stale', 'true')
  await expect(indicator).toHaveAttribute('data-count', '2')
  await expect(rows(page)).toContainText('Lift blocked')
  Object.assign(alarms[1], acknowledged)
  await refresh()
  await expect(indicator).toHaveAttribute('data-stale', 'false')
  await expect(indicator).toHaveAttribute('data-severity', 'WARNING')
  await expect(indicator).toHaveAttribute('data-count', '1')
  await expect(indicator).toHaveAttribute('data-unacknowledged', '0')
  await expect(rows(page)).toContainText('Low battery')
  Object.assign(alarms[1], { active: false, clearedAt: at(25) })
  await refresh()
  await expect(button(page, 'With alarms (0)')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows(page)).toHaveCount(0)
  await expect(page.locator('.robot-alarm')).toHaveCount(0)
})
