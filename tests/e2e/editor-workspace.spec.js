import { expect, test } from '@playwright/test'

const original = {
  id: 'existing', name: 'Existing floor', width: 500, height: 400, version: 7,
  meta: { resolution: .05, origin: [-1, -3, 0], extra: 'preserve' },
  waypoints: [{ id: 'a', u: 120, v: 150 }, { id: 'b', u: 260, v: 150 }],
  edges: [{ id: 'old', from: 'a', to: 'b', maxSpeed: .6, cost: 7, corridor: { leftWidth: .4, rightWidth: .2, vendor: 'a' } }],
  stations: [{ id: 'dock', kind: 'charge', u: 300, v: 180, interactionNodeIds: ['b'] }],
  zones: [{ id: 'z7', type: 'BLOCKED', vertices: [{ u: 50, v: 20 }, { u: 70, v: 20 }, { u: 70, v: 40 }] }],
  assignedRobots: ['robot-1'],
}

async function editor(page, initial = original) {
  const maps = [structuredClone(initial), { ...original, name: 'Second', id: 'second', waypoints: [], edges: [], stations: [], zones: [] }]
  await page.addInitScript(() => sessionStorage.setItem('fm.demo.signedIn', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', route => {
    const req = route.request()
    const { pathname } = new URL(req.url())
    if (pathname === '/api/fms/maps') return route.fulfill({ json: maps })
    if (pathname === '/api/health') return route.fulfill({ json: { status: 'OK' } })
    if (pathname === '/api/fms/robots') return route.fulfill({ json: [] })
    const map = maps.find(m => pathname === '/api/fms/maps/' + m.id)
    if (!map) return route.fulfill({ json: { items: [], nextCursor: null } })
    if (req.method() === 'PATCH') {
      const body = req.postDataJSON()
      expect(body.version).toBe(map.version)
      Object.assign(map, body, { version: map.version + 1 })
    }
    return route.fulfill({ json: map })
  })
  await page.goto('maps/' + initial.id)
  await expect(page.locator('.studio-rail')).toBeVisible()
  await expect(page.locator('.studio-bottom')).not.toContainText('100%')
  return maps
}

const button = (page, name) => page.getByRole('button', { name, exact: true })
const point = (page, x, y) => page.locator('.v-network-graph').click({ position: { x, y } })
async function save(page) {
  const saved = page.waitForResponse(r => r.request().method() === 'PATCH')
  await page.locator('.studio-save').click()
  await button(page, 'Confirm save').click()
  await saved
  await expect(page.locator('.studio-version')).not.toHaveClass(/dirty/)
}

test('existing map saves without changing its graph, then navigates to validation issues', async ({ page }) => {
  const [map] = await editor(page)
  await save(page)
  expect(map).toEqual({ ...original, version: 8 })
  await button(page, 'Validate').click()
  await page.getByRole('combobox', { name: 'From', exact: true }).selectOption('a')
  await page.getByRole('combobox', { name: 'To', exact: true }).selectOption('b')
  await expect(page.getByText('Directed path available', { exact: false })).toBeVisible()
  await page.getByText(/No outgoing road/).first().click()
  await expect(page.locator('.studio-id')).toHaveValue('b')
  await page.locator('.studio-id').fill('exit')
  await page.mouse.move(400, 300)
  await expect(page.locator('.studio-id')).toHaveValue('exit')
  await page.keyboard.press('Tab')
  await save(page)
  expect(map.stations[0].interactionNodeIds).toEqual(['exit'])
  expect(map.edges[0]).toMatchObject({ id: 'old', to: 'exit' })
  await page.getByLabel('Map', { exact: true }).selectOption('second')
  await expect(page.locator('.studio-version')).toHaveText('v7')
  await expect(button(page, 'Undo')).toBeDisabled()
  await expect(page.locator('.v-ng-layer-nodes .v-ng-node')).toHaveCount(0)
})

test('crossing roads, rounding, undo, redo and reopening the saved graph', async ({ page }) => {
  const [map] = await editor(page, { ...original, waypoints: [], edges: [], stations: [], zones: [] })
  await button(page,'Road').click()
  await page.getByRole('combobox', { name: 'Direction', exact: true }).selectOption({ label:'Two-way ↔' })
  await point(page,270,240)
  await point(page,650,240)
  await point(page,650,440)
  await page.keyboard.press('Enter')
  await point(page,420,120)
  await point(page,420,400)
  await page.keyboard.press('Enter')
  await save(page)
  const neighbours = new Map(map.waypoints.map(n => [n.id, new Set()]))
  for (const e of map.edges) neighbours.get(e.from).add(e.to)
  expect([...neighbours.values()].filter(s => s.size === 4)).toHaveLength(1)
  expect(map.waypoints.some(p => p.u > map.waypoints[0].u && p.u < Math.max(...map.waypoints.map(w => w.u)) && p.v > map.waypoints[0].v + .01 && p.v < map.waypoints[0].v + 35)).toBe(true)
  const count = map.waypoints.length
  await button(page,'Undo').click()
  await expect(page.locator('.v-ng-layer-nodes .v-ng-node')).not.toHaveCount(count)
  await button(page,'Redo').click()
  await expect(page.locator('.v-ng-layer-nodes .v-ng-node')).toHaveCount(count)
  await page.reload()
  await expect(page.locator('.v-ng-layer-nodes .v-ng-node')).toHaveCount(count)
})

test('array, station access, zone and measurement are independent edits', async ({ page }) => {
  const [map] = await editor(page)
  await button(page, 'Array').click()
  await point(page, 350, 370)
  await expect(page.getByText('8 points', { exact:true })).toBeVisible()
  await button(page, 'Station').click()
  await button(page, 'Parking').click()
  await point(page, 520, 440)
  await button(page, 'Pick on map').click()
  await page.locator('.v-ng-layer-nodes .v-ng-node').first().click()
  await expect(page.getByTitle('Remove a', { exact:true })).toBeVisible()
  await button(page, 'Zone').click()
  await button(page, 'Rectangle').click()
  await point(page, 600, 150)
  await point(page, 680, 210)
  await save(page)
  expect(map.stations.at(-1)).toMatchObject({ kind: 'parking', interactionNodeIds: ['a'] })
  expect(map.zones.at(-1).vertices).toHaveLength(4)
  expect(map.waypoints).toHaveLength(10)
  expect(map.edges).toHaveLength(7)
  await button(page, 'Measure').click()
  await point(page, 400, 180)
  await point(page, 500, 180)
  await expect(page.locator('.studio-readout')).toContainText('m ·')
  await expect(page.locator('.studio-version')).not.toHaveClass(/dirty/)
})

test('split and merge preserve a road and its custom properties', async ({ page }) => {
  const [map] = await editor(page)
  await button(page, 'Elements').click()
  await page.locator('.studio-browser button').filter({ hasText: 'a → b' }).click()
  await button(page, 'Split in half').click()
  await expect(page.locator('.studio-id')).toHaveValue('n001')
  await button(page, 'Merge straight sections').click()
  await save(page)
  expect(map).toEqual({ ...original, version: 8 })
})

test('apply speed to a whole section and keep opposite lanes independently editable', async ({ page }) => {
  const [map] = await editor(page, { ...original, stations: [],
    waypoints: [...original.waypoints, { id:'c', u:380, v:150 }],
    edges: [...original.edges, { id:'new', from:'b', to:'c', cost:0, maxSpeed:1 }] })
  await button(page, 'Elements').click()
  await page.locator('.studio-browser button').filter({ hasText:'a → b' }).click()
  await button(page, 'Select section').click()
  const speed = page.getByPlaceholder('Mixed')
  await speed.fill('0.8')
  await speed.press('Tab')
  await button(page, 'Two-way').click()
  await save(page)
  expect(map.edges.map(e => e.maxSpeed)).toEqual([.8,.8,.8,.8])
  expect(map.edges.find(e => e.from === 'b' && e.to === 'a').corridor.leftWidth).toBe(.2)
})
