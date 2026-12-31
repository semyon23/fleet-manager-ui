import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'

export const original = {
  id: 'existing', name: 'Existing floor', width: 500, height: 400, version: 7,
  meta: { resolution: .05, origin: [-1, -3, 0], extra: 'preserve' },
  waypoints: [{ id: 'a', u: 120, v: 150 }, { id: 'b', u: 260, v: 150 }],
  edges: [{ id: 'old', from: 'a', to: 'b', maxSpeed: .6, cost: 7, corridor: { leftWidth: .4, rightWidth: .2, vendor: 'a' } }],
  stations: [{ id: 'dock', kind: 'charge', u: 300, v: 180, interactionNodeIds: ['b'] }],
  zones: [{ id: 'z7', type: 'BLOCKED', vertices: [{ u: 50, v: 20 }, { u: 70, v: 20 }, { u: 70, v: 40 }] }],
  assignedRobots: ['robot-1'],
}

export async function editor(page, initial = original) {
  const maps = [structuredClone(initial), { ...original, name: 'Second', id: 'second', waypoints: [], edges: [], stations: [], zones: [] }]
  await page.addInitScript(() => sessionStorage.setItem('fm.gateway.intro', '1'))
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

export const button = (page, name) => page.getByRole('button', { name, exact: true })
export const point = (page, x, y) => page.locator('.v-network-graph').click({ position: { x, y } })
export async function interceptPatch(page, id, respond) {
  const pattern = '**/api/fms/maps/' + id
  async function handle(route) {
    if (route.request().method() !== 'PATCH') return route.fallback()
    await page.unroute(pattern, handle)
    await respond(route)
  }
  await page.route(pattern, handle)
}

export async function save(page) {
  const saved = page.waitForResponse(r => r.request().method() === 'PATCH')
  await page.locator('.studio-save').click()
  await button(page, 'Confirm save').click()
  await saved
  await expect(page.locator('.studio-version')).not.toHaveClass(/dirty/)
}

export function reference(name) {
  return JSON.parse(readFileSync(new URL('./node-traffic/maps/' + name + '.compass.json', import.meta.url), 'utf8')).map
}
