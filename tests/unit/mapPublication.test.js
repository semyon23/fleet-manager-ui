// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, disposePinia } from 'pinia'
import { useMapsStore } from '../../src/stores/maps'
import { backup, copyPayload, readMapFile } from '../../src/lib/mapFiles'
import { parseLif } from '../../src/lib/importLif'
import { lifLimitations } from '../../src/lib/editor/lifLimitations'
import { exportLif } from '../../src/lib/exportLif'
import { exportNav2GeoJson } from '../../src/lib/exportGeoJson'

const summary = {
  id: 'floor', name: 'Floor', version: 1, width: 120, height: 100,
  meta: { resolution: 0.1, origin: [0, 0] },
}
const first = {
  ...summary, createdAt: '2026-01-01T10:00:00Z', mapInstanceId: 'original',
  waypoints: [{ id: 'p', u: 10, v: 10 }], edges: [],
}
const replacement = { ...first, mapInstanceId: 'replacement', waypoints: [{ id: 'other', u: 20, v: 20 }] }
const stores = []
let request

function tab() {
  const pinia = createPinia()
  stores.push(pinia)
  return useMapsStore(pinia)
}

function nextReply(data) {
  request.mockResolvedValueOnce(Response.json(data))
}

beforeEach(() => {
  localStorage.clear()
  window.__FLEET_CONFIG__ = { apiBaseUrl: '/api', useMocks: false }
  request = vi.fn()
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  stores.splice(0).forEach(disposePinia)
  delete window.__FLEET_CONFIG__
  vi.unstubAllGlobals()
})

async function draft() {
  const store = tab()
  nextReply(first)
  await store.open(first.id)
  store.update(first.id, { name: 'Unsaved' })
  store.flushDrafts()
  return store
}

it.each([
  ['instance', replacement],
  ['creation date', { ...first, mapInstanceId: null, createdAt: '2026-02-01T10:00:00Z' }],
])('keeps the previous draft for export only after a change of %s', async (_, next) => {
  await draft()
  for (const store of [tab(), tab()]) {
    nextReply(next)
    expect(await store.open(first.id)).toBe('conflict')
    expect(store.get(first.id).name).toBe('Unsaved')
    expect(store.saved(first.id).name).toBe('Floor')
    await expect(store.save(first.id, { force: true })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  }
  expect(request.mock.calls.map(([, options]) => options.method)).toEqual(['GET', 'GET', 'GET'])
})

it('does not reuse a graph after the list shows another instance at the same version', async () => {
  const store = await draft()
  nextReply([{ ...summary, mapInstanceId: replacement.mapInstanceId }])
  await store.load()
  expect(store.saved(first.id).full).toBe(false)
  nextReply(replacement)
  expect(await store.open(first.id)).toBe('conflict')
  expect(store.saved(first.id).waypoints[0].id).toBe('other')
  expect(store.get(first.id).waypoints[0].id).toBe('p')
})

it.each([summary, { ...summary, waypoints: [] }, { ...summary, edges: [] }])(
  'rejects a partial response without inventing a graph', async data => {
    const store = tab()
    nextReply(data)
    await expect(store.open(first.id)).rejects.toThrow()
    expect(store.get(first.id)).toBeNull()
  })

it('accepts explicit empty arrays without optional fields on an old map', async () => {
  const store = tab()
  nextReply({ ...summary, waypoints: [], edges: [] })
  await store.open(first.id)
  expect(store.saved(first.id)).toMatchObject({ waypoints: [], edges: [], stations: [], zones: [] })
})

it.each([
  ['reload', { ...first, id: 'wrong' }],
  ['reload', replacement],
  ['save', { ...summary, version: 2 }],
  ['save', { ...replacement, version: 2 }],
  ['save', { ...first, name: 'Unsaved' }],
  ['save', { ...first, name: 'Unsaved', version: 2, waypoints: [] }],
  ['save', { ...first, name: 'Unsaved', version: 2, id: 'wrong' }],
])('preserves the draft and last valid publication on an inconsistent %s response', async (method, result) => {
  const store = await draft()
  const published = store.saved(first.id)
  nextReply(result)
  await expect(store[method](first.id)).rejects.toThrow()
  expect(store.saved(first.id)).toBe(published)
  expect(store.get(first.id)).toMatchObject({ name: 'Unsaved', dirty: true })
  expect(store.drafts.has(first.id)).toBe(true)
  nextReply(first)
  expect(await tab().open(first.id)).toBe('restored')
})

it('keeps the instance in a backup but excludes it from a new copy', () => {
  const source = readMapFile(JSON.stringify(backup({ ...first, vendor: 'extra' })))
  expect(source.mapInstanceId).toBe('original')
  const copy = copyPayload(source, 'New', 'new')
  expect(copy).not.toHaveProperty('mapInstanceId')
  expect(copy.vendor).toBe('extra')
})

it('keeps direct station roads in Nav2 without renumbering waypoints', () => {
  const station = { id: 'dock', kind: 'charge', u: 30, v: 40, interactionNodeIds: [] }
  const doc = { ...first, stations: [station], edges: [{ id: 'road', from: 'p', to: 'dock' }] }
  const exported = exportNav2GeoJson(doc).features
  expect(exported.map(f => f.properties.name)).toEqual(['p', 'dock', undefined])
  expect(exported[2].properties).toMatchObject({ startid: 0, endid: 1 })
})

it('round trips the road penalty and curve through COMPASS LIF exchange', () => {
  const trajectory = { degree: 1, knotVector: [0,0,1,1], controlPoints: [{ x: 1, y: 9 }, { x: 3, y: 6 }] }
  const road = { id: 'road', from: 'p', to: 'q', cost: 5, maxSpeed: 1, trajectory }
  const doc = { ...first, waypoints: [...first.waypoints, { id: 'q', u: 30, v: 40 }], edges: [road] }
  const lif = JSON.parse(JSON.stringify(exportLif(doc)))
  expect(parseLif(lif, doc).edges[0]).toMatchObject(road)
})

it('warns before exchange about affected data rather than treating LIF as a full backup', () => {
  const doc = { ...first, stations: [], zones: [{ id: 'zone' }], edges: [{ cost: 5 }] }
  const warnings = lifLimitations([doc]).join(' ')
  expect(warnings).toContain('costs')
  expect(warnings).toContain('trajectories')
  expect(warnings).toContain('Zone Set')
  expect(warnings).toContain('Custom fields')
  expect(warnings).not.toContain('Waiting/Parking')
})

it('accepts an explicit discard of the draft only after the replacement is known', async () => {
  const store = await draft()
  nextReply(replacement)
  await expect(store.reload(first.id)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  expect(store.get(first.id).name).toBe('Unsaved')
  store.cachePublished(first.id, replacement)
  nextReply(replacement)
  await store.reload(first.id)
  expect(store.get(first.id).waypoints[0].id).toBe('other')
  expect(store.drafts.has(first.id)).toBe(false)
})

it('rejects a response that no longer identifies a previously known publication', async () => {
  const store = await draft()
  nextReply({ ...summary, waypoints: [], edges: [] })
  await expect(store.reload(first.id)).rejects.toThrow()
  expect(store.get(first.id).name).toBe('Unsaved')
})

it('does not replace a draft edited while reload is pending', async () => {
  const store = await draft()
  nextReply(first)
  const pending = store.reload(first.id)
  store.update(first.id, { name: 'New edit' })
  await expect(pending).rejects.toThrow()
  expect(store.get(first.id).name).toBe('New edit')
})

it('detects an omitted extension in a successful response before accepting a new copy', async () => {
  const store = tab()
  nextReply(first)
  await expect(store.create({ ...first, vendor: { zone: 'A' } })).rejects.toThrow()
  expect(store.saved(first.id)).toBeNull()
})

it('keeps the replacement when a previous instance is deleted after a long response', async () => {
  const store = await draft()
  nextReply(first)
  let complete
  request.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  const pending = store.remove(first.id)
  await vi.waitFor(() => expect(complete).toBeTypeOf('function'))
  store.cachePublished(first.id, replacement)
  complete(new Response(null, { status: 204 }))
  await pending
  expect(store.saved(first.id).mapInstanceId).toBe('replacement')
  expect(store.get(first.id).name).toBe('Unsaved')
})

it.each([
  ['stable ID', { mapInstanceId: 'new' }],
  ['creation date', { createdAt: first.createdAt }],
])('does not silently bind a previously anonymous v2 draft to a new %s', async (_, details) => {
  const anonymous = { ...summary, waypoints: [], edges: [] }
  const store = tab()
  nextReply(anonymous)
  await store.open(first.id)
  store.update(first.id, { name: 'Unknown owner' })
  store.flushDrafts()
  const reopened = tab()
  nextReply({ ...anonymous, ...details })
  expect(await reopened.open(first.id)).toBe('conflict')
  expect(reopened.get(first.id).name).toBe('Unknown owner')
  await expect(reopened.save(first.id)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  expect(request).toHaveBeenCalledTimes(2)
})

it('allows legacy maps and scoped v2 drafts with neither instance ID nor dates on either side', async () => {
  const anonymous = { ...summary, waypoints: [], edges: [] }
  const store = tab()
  nextReply(anonymous)
  await store.open(first.id)
  store.update(first.id, { name: 'Known legacy' })
  store.flushDrafts()
  const reopened = tab()
  nextReply(anonymous)
  expect(await reopened.open(first.id)).toBe('restored')
  nextReply({ ...anonymous, name: 'Known legacy', version: 2 })
  expect((await reopened.save(first.id)).version).toBe(2)
})

it('does not substitute a matching timestamp for a lost instance ID on reload', async () => {
  const store = await draft()
  nextReply({ ...first, mapInstanceId: undefined })
  await expect(store.reload(first.id)).rejects.toThrow()
  expect(store.get(first.id).dirty).toBe(true)
})

it('invalidates an anonymous cached publication when the list introduces an instance ID', async () => {
  const store = tab()
  nextReply({ ...summary, waypoints: [], edges: [] })
  await store.open(first.id)
  store.update(first.id, { name: 'Before migration' })
  nextReply([{ ...summary, mapInstanceId: 'original' }])
  await store.load()
  expect(store.saved(first.id).full).toBe(false)
  nextReply(first)
  expect(await store.open(first.id)).toBe('conflict')
  await expect(store.save(first.id)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
})

it('rejects publishing a legacy draft with no server scope even when dates are unavailable', async () => {
  const record = { baseVersion: 1, waypoints: [{ id: 'legacy', u: 1, v: 1 }] }
  localStorage.setItem('fm.maps.drafts.v1', JSON.stringify({ floor: record }))
  const store = tab()
  nextReply({ ...summary, waypoints: [], edges: [] })
  expect(await store.open(first.id)).toBe('conflict')
  expect(store.get(first.id).waypoints[0].id).toBe('legacy')
  await expect(store.save(first.id, { force: true })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
  expect(request).toHaveBeenCalledTimes(1)
})
