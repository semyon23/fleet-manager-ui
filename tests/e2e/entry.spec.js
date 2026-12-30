import { expect, test } from '@playwright/test'
import { robot } from '../fixtures/liveMap'

test.beforeEach(async ({ page }) => {
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'window.__FLEET_CONFIG__ = { useMocks: true }',
  }))
})

// The page clock controls the session timer. Seek CSS animations separately.
const frame = (page, ms) => page.locator('main').evaluate((main, ms) => {
  for (const animation of main.getAnimations({ subtree: true })) {
    animation.pause()
    animation.currentTime = ms
  }
  const center = selector => {
    const { x, y, width, height } = main.querySelector(selector).getBoundingClientRect()
    return { x: x + width / 2, y: y + height / 2, width }
  }
  return { east: center('.east'), south: center('.south'), compass: center('.compass'), needle: center('.needle') }
}, ms)

for (const reducedMotion of ['no-preference', 'reduce']) {
  test(`demo sign-in opens the original route after the traffic splash (${reducedMotion})`, async ({ page }) => {
    const apiCalls = []
    let mqttConnections = 0
    await page.route('**/config.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.__FLEET_CONFIG__ = {
        apiBaseUrl: '/entry-test-api', useMocks: true,
        mqttUrl: location.origin.replace('http', 'ws') + '/entry-test-mqtt'
      }`,
    }))
    await page.route('**/entry-test-api/**', route => {
      apiCalls.push(new URL(route.request().url()).pathname)
      return route.fulfill({ status: 503, json: { message: 'Fleet offline' } })
    })
    await page.routeWebSocket('**/entry-test-mqtt', () => { mqttConnections++ })
    await page.emulateMedia({ reducedMotion })
    await page.clock.install({ time: new Date('2026-01-01T08:00:00Z') })
    await page.goto('settings?source=entry#traffic')
    const originalUrl = /\/settings\?source=entry#traffic$/
    await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible()
    const password = page.getByLabel('Password', { exact: true })
    await expect(page.getByLabel('Username', { exact: true })).toHaveValue('admin')
    await expect(password).toHaveValue('admin')
    await password.fill('admin ')
    await password.press('Enter')
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(page.getByRole('navigation')).toHaveCount(0)

    await password.fill('admin')
    await page.clock.pauseAt(new Date('2026-01-01T09:00:00Z'))
    await password.press('Enter')
    const splash = page.getByRole('status').filter({ hasText: 'Starting COMPASS...' })
    await expect(splash).toBeVisible()
    await expect(splash).toContainText(/v\d+\.\d+\.\d+/)
    await expect(splash.locator('.traffic > g')).toHaveCount(6)
    if (reducedMotion === 'reduce') {
      expect(await page.locator('main').evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0)
    } else {
      const before = await frame(page, 1650)
      const crossing = await frame(page, 1800)
      const after = await frame(page, 1950)
      expect(before.south.y).toBeLessThan(before.east.y)
      expect(crossing.south.y).toBeCloseTo(crossing.east.y)
      expect(after.south.y).toBeGreaterThan(after.east.y)
      expect(before.east.x).toBeLessThan(crossing.south.x)
      expect(after.east.x).toBeCloseTo(before.east.x)
      expect((await frame(page, 2500)).east.x).toBeGreaterThan(after.south.x)
      const end = await frame(page, 3000)
      expect(end.needle.x).toBeGreaterThan(end.compass.x)
      expect(end.needle.y).toBeLessThan(end.compass.y)
      expect(end.needle.x).not.toBeCloseTo(crossing.needle.x)
      for (const { needle, compass } of [before, crossing, after, end]) {
        expect(Math.hypot(needle.x - compass.x, needle.y - compass.y)).toBeLessThan(compass.width / 8)
      }
    }
    await page.clock.fastForward(3499)
    await expect(splash).toBeVisible()
    expect(apiCalls).toEqual([])
    expect(mqttConnections).toBe(0)
    await page.clock.fastForward(1)
    const settings = page.getByRole('heading', { name: 'Settings', level: 1 })
    await expect(settings).toBeVisible()
    await expect(splash).toHaveCount(0)
    await page.clock.resume()
    await expect(page).toHaveURL(originalUrl)
    expect(apiCalls).toEqual([])
    expect(mqttConnections).toBe(0)

    await page.reload()
    await expect(settings).toBeVisible()
    await expect(page).toHaveURL(originalUrl)
  })
}

test('password visibility toggle keeps the value and never submits the form', async ({ page }) => {
  await page.goto('./')
  const password = page.getByLabel('Password', { exact: true })
  await expect(password).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(password).toHaveAttribute('type', 'text')
  await expect(password).toHaveValue('admin')
  await password.fill('wrong')
  await page.getByRole('button', { name: 'Hide password' }).press('Enter')
  await expect(password).toHaveAttribute('type', 'password')
  await expect(password).toHaveValue('wrong')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await password.press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(password).toBeFocused()
  await password.fill('admin')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('login uses the saved theme and fits a narrow screen', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('./')
  const root = page.locator('html')
  const login = page.getByRole('main')
  const logo = page.getByRole('img', { name: 'COMPASS Fleet Manager System' })
  const form = page.getByRole('form', { name: 'Sign in' })
  await expect(root).toHaveAttribute('data-theme', 'dark')
  await expect(login).toHaveCSS('background-color', 'rgb(38, 47, 61)')
  await expect(logo).toBeVisible()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect((await logo.boundingBox()).x).toBeLessThan((await form.boundingBox()).x)

  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => localStorage.setItem('fm.theme', 'light'))
  await page.reload()
  await expect(login).toHaveCSS('background-color', 'rgb(244, 247, 251)')
  await expect(logo).toBeInViewport()
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport()
  expect((await logo.boundingBox()).y).toBeLessThan((await form.boundingBox()).y)
  expect(await root.evaluate(el => el.scrollWidth)).toBeLessThanOrEqual(320)

  await page.evaluate(() => localStorage.setItem('fm.theme', 'system'))
  await page.reload()
  await expect(root).toHaveAttribute('data-theme', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(login).toHaveCSS('background-color', 'rgb(38, 47, 61)')
})

test('gateway mode starts after the splash without asking for demo credentials', async ({ page }) => {
  const calls = []
  let mqtt = 0
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `window.__FLEET_CONFIG__ = { apiBaseUrl:'/api', useMocks:false, authMode:'gateway',
      mqttUrl: location.origin.replace('http','ws') + '/entry-mqtt' }`,
  }))
  await page.routeWebSocket('**/entry-mqtt', () => { mqtt++ })
  await page.route('**/api/**', route => {
    calls.push(new URL(route.request().url()).pathname)
    return route.fulfill({ status:503, json:{message:'Offline'} })
  })
  await page.addInitScript(() => sessionStorage.setItem('fm.demo.signedIn', '1'))
  await page.goto('settings')
  await expect(page.getByText('Starting COMPASS...')).toBeVisible()
  expect(calls).toEqual([])
  expect(mqtt).toBe(0)
  await expect(page.getByRole('heading', { name:'Settings', level:1 })).toBeVisible()
  await expect.poll(() => calls.length).toBeGreaterThan(0)
  await expect.poll(() => mqtt).toBeGreaterThan(0)
  expect(calls.some(url => url.includes('/auth/'))).toBe(false)
})

test('server mode requires a verified session before API or MQTT startup', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('fm.demo.signedIn', '1')
    sessionStorage.setItem('fm.gateway.intro', '1')
    localStorage.setItem('fm.connection', JSON.stringify({ apiBaseUrl:'/other', useMocks:true }))
  })
  await page.route('**/config.js', r => r.fulfill({
    contentType:'application/javascript',
    body:`window.__FLEET_CONFIG__ = { apiBaseUrl:'/api', authMode:'server', useMocks:false,
      mqttUrl: location.origin.replace('http','ws') + '/secure-mqtt' }`,
  }))
  let attempts = 0
  let mqtt = 0
  const headers = []
  await page.routeWebSocket('**/secure-mqtt', () => { mqtt++ })
  await page.route('**/api/**', route => {
    const req = route.request()
    if (req.url().endsWith('/auth/login')) {
      attempts++
      if (attempts === 1) return route.fulfill({status:401, json:{}})
      return route.fulfill({json:{
        token:'mock-access', refreshToken:'mock-refresh', expiresAt:'2035-01-01T00:00:00Z',
        user:{id:'1', email:'test@example.com', name:'Operator', role:'operator'},
      }})
    }
    headers.push(req.headers().authorization)
    if (req.url().endsWith('/health')) return route.fulfill({json:{status:'OK'}})
    if (req.url().endsWith('/auth/logout')) return route.fulfill({status:204})
    return route.fulfill({json:req.url().includes('alarms') ? {items:[],nextCursor:null} : []})
  })
  await page.goto('settings')
  const email = page.getByLabel('Email', {exact:true})
  const password = page.getByLabel('Password', {exact:true})
  await expect(email).toHaveValue('')
  await expect(password).toHaveValue('')
  await email.fill('test@example.com')
  await password.fill('example')
  await password.press('Enter')
  await expect(page.getByRole('alert')).toBeVisible()
  expect(headers).toEqual([])
  expect(mqtt).toBe(0)
  await password.press('Enter')
  await expect(page.getByRole('heading',{name:'Settings',level:1})).toBeVisible()
  await expect.poll(() => headers.length).toBeGreaterThan(0)
  await expect.poll(() => mqtt).toBeGreaterThan(0)
  expect(headers.every(header => header === 'Bearer mock-access')).toBe(true)
  expect(await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]).includes('mock-access'))).toBe(false)
  await page.getByRole('button',{name:'Sign out'}).click()
  await expect(email).toHaveValue('')
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

test('a new operator never inherits fleet data after the previous session expires', async ({ page }) => {
  const firstRobot = robot('FIRST-ONLY', 'IDLE', 2, 0)
  let expired = false
  let secondReads = 0
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: "window.__FLEET_CONFIG__ = { apiBaseUrl:'/api', authMode:'server', useMocks:false }",
  }))
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/auth/login') {
      const { email } = request.postDataJSON()
      return route.fulfill({ json: {
        token: email, refreshToken: 'refresh', expiresAt: '2035-01-01T00:00:00Z',
        user: { id: email, email, name: 'Operator', role: 'operator' },
      } })
    }
    if (path === '/api/health') return route.fulfill({ json: { status: 'OK' } })
    if (path === '/api/auth/refresh') return route.fulfill({ status: 401, json: {} })
    if (path === '/api/fms/robots') {
      if (request.headers().authorization === 'Bearer second@example.com') {
        secondReads++
        return route.fulfill({ status: 503, json: {} })
      }
      if (expired) return route.fulfill({ status: 401, json: {} })
      return route.fulfill({ json: [firstRobot] })
    }
    return route.fulfill({ json: path.endsWith('/alarms') ? { items: [], nextCursor: null } : [] })
  })
  async function enter(email) {
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill('test')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Robots', level: 1 })).toBeVisible()
  }
  await page.goto('robots')
  await enter('first@example.com')
  await expect(page.locator('tbody')).toContainText(firstRobot.id)
  expired = true
  await enter('second@example.com')
  await expect.poll(() => secondReads).toBeGreaterThan(0)
  await expect(page.locator('body')).not.toContainText(firstRobot.id)
})

test('favicon is the local SVG compass', async ({ page }) => {
  await page.goto('./')
  const icon = await page.locator('link[rel=icon]').evaluate(link => link.href)
  expect(icon).toBe(new URL('favicon.svg',page.url()).href)
  const response = await page.request.get(icon)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('image/svg+xml')
  expect(await response.text()).toContain('viewBox="0 0 32 32"')
})

test('a gateway deployment can read fleet data with browser storage disabled', async ({ page }) => {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => {
    for (const key of ['localStorage', 'sessionStorage']) {
      Object.defineProperty(window, key, {
        get() { throw new DOMException('Storage disabled', 'SecurityError') },
      })
    }
  })
  await page.route('**/config.js', route => route.fulfill({
    contentType:'application/javascript',
    body:"window.__FLEET_CONFIG__ = { useMocks:false, authMode:'gateway', apiBaseUrl:'/api' }",
  }))
  const calls = new Set()
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url())
    calls.add(url.pathname)
    if (url.pathname.endsWith('/health')) return route.fulfill({ json:{ status:'OK' } })
    if (url.pathname.endsWith('/alarms')) return route.fulfill({ json:{ items:[], nextCursor:null } })
    return route.fulfill({ json:[] })
  })
  await page.goto('robots')
  await expect(page.getByRole('heading', { name:'Robots', level:1 })).toBeVisible()
  await expect.poll(() => calls.has('/api/fms/robots')).toBe(true)
  await expect(page.getByRole('contentinfo')).toContainText('FMS Server · Online')
  expect(errors).toEqual([])
})
