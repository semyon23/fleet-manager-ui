import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { applicationFor } from '../fixtures/mapApplication'

const original = {
  id: 'floor', name: 'Warehouse', width: 500, height: 400, version: 7,
  meta: { resolution: .05, origin: [-1, -3, 0], extra: 'preserve' },
  waypoints: [{ id: 'a', u: 120, v: 150, compassNode:{version:1,usage:'waypoint',throughTraffic:'forbidden',vendor:{key:42}} }, { id: 'b', u: 260, v: 150 }],
  edges: [{ id: 'east', from: 'a', to: 'b', maxSpeed: .6, cost: 7, corridor: { leftWidth: .4, rightWidth: .2, vendor: 'a' } }],
  stations: [{ id: 'dock', kind: 'charge', u: 300, v: 180, interactionNodeIds: ['b'] }],
  zones: [{ id: 'z7', type: 'BLOCKED', vertices: [{ u: 50, v: 20 }, { u: 70, v: 20 }, { u: 70, v: 40 }] }],
  assignedRobots: ['robot-1'], custom: { lift: 'west' },
  pgmDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
async function setup(page, path = 'maps', initial = original) {
  const state = { maps: [structuredClone(initial)], posts: [], patches: [], offline: false }
  await page.addInitScript(() => sessionStorage.setItem('fm.gateway.intro', '1'))
  await page.route('**/config.js', r => r.fulfill({ contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false, mqttUrl: '' }" }))
  await page.route('**/api/**', r => {
    const req = r.request()
    const { pathname } = new URL(req.url())
    if (pathname.endsWith('/application')) {
      const saved = state.maps.find(m => pathname === '/api/fms/maps/' + m.id + '/application')
      return saved ? r.fulfill({ json: applicationFor(saved, state.activeVersion) }) : r.fulfill({ status: 404 })
    }
    if (pathname === '/api/fms/maps') {
      if (req.method() === 'POST') {
        const payload = req.postDataJSON()
        state.posts.push(payload)
        if (state.ask && !req.url().includes('force=true')) return r.fulfill({ status: 409, json: {
          code: 'CONFIRMATION_REQUIRED', message: 'Confirm changes', details: { warnings: ['Check one-way roads'] },
        } })
        const map = { waypoints: [], edges: [], stations: [], zones: [], assignedRobots: [], ...payload, version: 1 }
        state.maps.push(map)
        return r.fulfill({ json: map, status: 201 })
      }
      return r.fulfill({ json: state.maps.map(({ waypoints, edges, zones, pgmDataUrl, ...summary }) => summary) })
    }
    const map = state.maps.find(m => pathname === '/api/fms/maps/' + m.id)
    if (!map) return r.fulfill({ json: pathname.endsWith('/health') ? { status: 'OK' } :
      pathname.endsWith('/alarms') ? { items: [], nextCursor: null } : [] })
    if (state.offline) return r.fulfill({ status: 503 })
    if (req.method() === 'PATCH') {
      const body = req.postDataJSON()
      state.patches.push(body)
      if (body.version !== map.version) return r.fulfill({ status: 409, json: {
        code: 'VERSION_CONFLICT', message: 'Map changed', details: { currentVersion: map.version },
      } })
      Object.assign(map, body, { version: map.version + 1 })
    }
    return r.fulfill({ json: map })
  })
  await page.goto(path)
  return state
}

async function edit(page) {
  await button(page, 'Point').click()
  await page.locator('.v-network-graph').click({ position: { x: 370, y: 210 } })
  await expect(page.locator('.studio-bottom')).toContainText('Local draft')
}

test('published thumbnail and duplication keep the graph without robot assignments', async ({ page }) => {
  const state = await setup(page)
  await expect(page.getByText('2 points')).toBeVisible()
  await expect(page.locator('.map-thumbnail path')).toHaveAttribute('d', 'M120 150L260 150')
  await button(page, 'Actions for Warehouse').click()
  await page.getByText('Duplicate', { exact: true }).click()
  const id = page.locator('.n-modal input').last()
  await id.fill('floor')
  await button(page, 'Create & open').click()
  await expect(page.getByRole('alert')).toContainText('already in use')
  expect(state.posts).toHaveLength(0)
  await id.fill('next')
  await button(page, 'Create & open').click()
  await expect(page).toHaveURL(/maps\/next$/)
  expect(state.maps[0]).toEqual(original)
  expect(state.maps[1]).toEqual({ ...original, name: 'Warehouse · Copy', id: 'next', version: 1, assignedRobots: [] })
  expect(state.posts[0]).not.toHaveProperty('version')
  await page.reload()
  await expect(page.locator('.v-ng-layer-nodes .v-ng-node')).toHaveCount(3)
})

test('Editor distinguishes the validated document from the active map after saving', async ({ page }) => {
  const state = await setup(page, 'maps/floor', { ...original, mapInstanceId: 'floor-1' })
  state.activeVersion = original.version
  await button(page, 'ACTIVE').click()
  const panel = page.getByRole('dialog')
  await expect(panel).toContainText('Saved v7 · Active v7')
  await page.keyboard.press('Escape')
  await edit(page)
  await button(page, 'Save').click()
  await button(page, 'Confirm save').click()
  await button(page, 'PENDING').click()
  await expect(panel).toContainText('Saved v8 · Active v7')
  await expect(panel).toContainText('Validation · PASSED · v8')
  expect(state.patches[0]).toMatchObject({ version: 7, mapInstanceId: 'floor-1' })
  expect(state.maps[0]).toMatchObject({ pgmDataUrl: original.pgmDataUrl, custom: original.custom })
  state.activeVersion = 8
  await button(panel, 'Refresh Control result').click()
  await expect(panel).toContainText('Saved v8 · Active v8')
})

test('A new raster can open as a draft after confirming the Control warning', async ({ page }) => {
  const state = await setup(page)
  state.ask = true
  await button(page, '+ New map').click()
  await page.getByPlaceholder('map_1').fill('new-draft')
  await button(page, 'Workshop 10×10 m').click()
  await expect(page.getByText('Review map warnings')).toBeVisible()
  expect(state.posts).toHaveLength(1)
  expect(state.maps).toHaveLength(1)
  await button(page, 'Create anyway').click()
  await expect(page).toHaveURL(/maps\/new-draft$/)
  expect(state.posts).toHaveLength(2)
  expect(state.posts[1]).toEqual(state.posts[0])
  expect(state.maps[1]).toMatchObject({ version: 1, waypoints: [], edges: [] })
  expect(state.maps[1].pgmDataUrl).toMatch(/^data:image/)
})

test('download, reject an invalid file, then import as a new map', async ({ page }) => {
  const state = await setup(page)
  await button(page, 'Actions for Warehouse').click()
  const download = page.waitForEvent('download')
  await page.getByText('Export COMPASS JSON', { exact: true }).click()
  const path = await (await download).path()
  expect(JSON.parse(await readFile(path, 'utf8')).map).toEqual(original)
  const input = page.locator('input[type=file]').first()
  await input.setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{}') })
  await expect(page.getByText(/Cannot import map/)).toBeVisible()
  expect(state.posts).toHaveLength(0)
  await input.setInputFiles(path)
  await button(page, 'Create & open').click()
  await expect(page).toHaveURL(/maps\/floor-copy$/)
  expect(state.maps[1]).toEqual({ ...original, name: 'Warehouse · Copy', id: 'floor-copy', version: 1, assignedRobots: [] })
})

test('review does not save until confirmed, server conflict survives reload and Save As', async ({ page }) => {
  const state = await setup(page, 'maps/floor')
  await edit(page)
  await page.reload()
  await expect(page.locator('.studio-version')).toHaveClass(/dirty/)
  await button(page, 'Save').click()
  const row = page.getByRole('row').filter({ hasText: 'Points' })
  await expect(row.locator('td')).toHaveText(['Points','1','0','0'])
  await expect(page.locator('.n-modal')).toContainText('robot-1')
  await button(page, 'Cancel').click()
  expect(state.patches).toHaveLength(0)
  state.maps[0].version++
  await button(page, 'Save').click()
  await button(page, 'Confirm save').click()
  await expect(page.getByText('Map version conflict')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Map version conflict')).toBeVisible()
  await button(page.locator('.n-modal'), 'Save As').click()
  await button(page, 'Create & open').click()
  await expect(page).toHaveURL(/maps\/floor-copy$/)
  expect(state.maps[1].waypoints).toHaveLength(3)
  expect(state.maps[1].waypoints[0]).toEqual(original.waypoints[0])
  expect(state.maps[0]).toEqual({ ...original, version: 8 })
  expect(state.patches).toHaveLength(0)
  await page.getByLabel('Map', { exact: true }).selectOption('floor')
  await expect(page.locator('.studio-version')).toHaveText('v8')
  await expect(page.locator('.v-ng-layer-nodes .v-ng-node')).toHaveCount(3)
})

test('failed reload keeps the local draft until a successful explicit discard', async ({ page }) => {
  const state = await setup(page, 'maps/floor')
  await edit(page)
  state.maps[0].version++
  await page.reload()
  await expect(page.getByText('Map version conflict')).toBeVisible()
  state.offline = true
  await button(page, 'Discard & reload').click()
  await expect(page.getByText(/Draft kept/)).toBeVisible()
  state.offline = false
  await page.reload()
  await button(page, 'Discard & reload').click()
  await expect(page.locator('.studio-version')).toHaveText('v8')
  await expect(page.locator('.v-ng-layer-nodes .v-ng-node')).toHaveCount(3)
  expect(state.patches).toHaveLength(0)
})

test('Save As keeps the source draft on cancellation and retries only with operator confirmation', async ({ page }) => {
  const state = await setup(page, 'maps/floor')
  state.ask = true
  await edit(page)
  await button(page, 'Save As').click()
  await button(page, 'Create & open').click()
  await expect(page.getByText('Check one-way roads')).toBeVisible()
  expect(state.posts).toHaveLength(1)
  await button(page.locator('.n-dialog'), 'Cancel').click()
  await button(page.locator('.n-modal form'), 'Cancel').click()
  await expect(page.locator('.studio-version')).toHaveClass(/dirty/)
  await button(page, 'Save As').click()
  await button(page, 'Create & open').click()
  await button(page, 'Create anyway').click()
  await expect(page).toHaveURL(/maps\/floor-copy$/)
  expect(state.posts).toHaveLength(3)
  expect(state.posts[2]).toEqual(state.posts[1])
  expect(state.maps[0]).toEqual(original)
  expect(state.maps[1].waypoints).toHaveLength(3)
  expect(state.patches).toHaveLength(0)
})

test('a replaced map blocks the reviewed save and the old draft stays exportable in another tab', async ({ page }) => {
  const state = await setup(page, 'maps/floor', { ...original, mapInstanceId: 'original' })
  await edit(page)
  await button(page, 'Save').click()
  state.maps[0].mapInstanceId = 'replacement'
  await button(page, 'Confirm save').click()
  await expect(page.getByText('Map version conflict')).toBeVisible()
  expect(state.patches).toHaveLength(0)

  const second = await page.context().newPage()
  const other = await setup(second, 'maps/floor', state.maps[0])
  await expect(second.getByText('Map version conflict')).toBeVisible()
  await second.reload()
  await expect(second.getByText('Map version conflict')).toBeVisible()
  const download = second.waitForEvent('download')
  await button(second.locator('.n-modal'), 'Export COMPASS JSON').click()
  const path = await (await download).path()
  const { map } = JSON.parse(await readFile(path, 'utf8'))
  expect(map.mapInstanceId).toBe('original')
  expect(map.waypoints).toHaveLength(3)
  expect(other.patches).toHaveLength(0)
})
