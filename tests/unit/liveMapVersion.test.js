// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import * as api from '../../src/api/maps'
import { useMapsStore } from '../../src/stores/maps'
import { useLiveMapVersion } from '../../src/composables/useLiveMapVersion'
import { sameMapFrame } from '../../src/lib/liveMap'
import { draftKey } from '../../src/storage/mapDrafts'

const a = { id: 'A', name: 'Hall', version: 3, width: 120, height: 80, meta: { resolution: .1, origin: [1, 2] } }
const b = { ...a, id: 'B' }
const next = { ...a, version: 4 }
const full = map => ({ ...map, waypoints: [{ id: 'N1', u: 10, v: 20 }], edges: [], pgmDataUrl: 'data:image/png;base64,AAAA' })

function deferred() {
  let resolve
  const promise = new Promise(accept => { resolve = accept })
  return { promise, resolve }
}

describe('Live Map published versions', () => {
  let app, pinia, store, id, live, get, list, hidden
  const settle = () => vi.advanceTimersByTimeAsync(0)
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    localStorage.setItem('fm.api.useMocks', '1')
    hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    list = vi.spyOn(api, 'listMaps').mockResolvedValue([a, b])
    get = vi.spyOn(api, 'getMap').mockImplementation(async id => full(id === 'A' ? a : b))
    id = ref('A')
    pinia = createPinia()
    store = useMapsStore(pinia)
    app = createApp({
      setup() {
        live = useLiveMapVersion(id)
        return () => null
      },
    }).use(pinia)
    app.mount(document.createElement('div'))
    return settle()
  })
  afterEach(() => {
    app?.unmount()
    disposePinia(pinia)
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('checks summaries once a minute, skips hidden tabs and coalesces concurrent checks', async () => {
    const pending = deferred()
    list.mockReturnValueOnce(pending.promise)
    await vi.advanceTimersByTimeAsync(59999)
    expect(list).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    document.dispatchEvent(new Event('visibilitychange'))
    await live.check()
    expect(list).toHaveBeenCalledTimes(1)
    pending.resolve([a])
    await settle()
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(120000)
    expect(list).toHaveBeenCalledTimes(1)
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(list).toHaveBeenCalledTimes(2)
    expect(get).toHaveBeenCalledTimes(1)
    expect(live.selection.value.checkedAt).toBe(Date.now())
  })

  it('keeps the original and the draft through failed checks, failed reloads and a successful update', async () => {
    store.update('A', { name: 'My draft' })
    store.flushDrafts()
    const draft = localStorage.getItem(draftKey('A'))
    const original = live.activeMap.value
    list.mockResolvedValueOnce([next])
    await live.check()
    expect(live.needsReload.value).toBe(true)
    expect(live.positionsAllowed.value).toBe(true)
    expect(live.routesAllowed.value).toBe(false)
    const last = live.selection.value.checkedAt
    await vi.advanceTimersByTimeAsync(1000)
    list.mockRejectedValueOnce(new Error('offline'))
    await live.check()
    expect(live.selection.value).toMatchObject({ error: 'check', checkedAt: last })
    expect(live.routesAllowed.value).toBe(false)
    get.mockRejectedValueOnce(new Error('offline'))
    await live.reload()
    expect(live.selection.value.error).toBe('reload')
    expect(live.activeMap.value).toBe(original)
    expect(store.saved('A')).toBe(original)
    get.mockResolvedValueOnce({ ...full(next), custom: { flag: true } })
    await live.reload()
    expect(live.routesAllowed.value).toBe(true)
    expect(store.saved('A')).toMatchObject({ version: 4, custom: { flag: true } })
    expect(store.get('A')).toMatchObject({ name: 'My draft', version: 3, dirty: true })
    expect(localStorage.getItem(draftKey('A'))).toBe(draft)
    expect(await store.open('A')).toBe('conflict')
  })

  it('does not replace the graph with a different ID or a version older than announced', async () => {
    list.mockResolvedValue([next])
    await live.check()
    get.mockResolvedValueOnce(full({ ...next, id: 'B' }))
    await live.reload()
    expect(store.saved('B')).toBeNull()
    await live.reload()
    expect(live.activeMap.value.version).toBe(3)
    expect(live.routesAllowed.value).toBe(false)
    expect(live.selection.value.error).toBe('changed')
  })

  it('rechecks the summary on retry when the initial graph conflicts with the list', async () => {
    store.maps.push({ ...b, version: 5, full: false })
    id.value = 'B'
    await settle()
    expect(live.selection.value.error).toBe('changed')
    expect(live.activeMap.value).toBeNull()
    await live.retry()
    expect(live.activeMap.value).toMatchObject({ id: 'B', version: 3 })
    expect(live.routesAllowed.value).toBe(true)
  })

  it('keeps new positions off an incompatible frame and rejects a conflicting full response', async () => {
    const changed = { ...next, height: 190 }
    list.mockResolvedValueOnce([changed])
    await live.check()
    expect(live.positionsAllowed.value).toBe(false)
    get.mockResolvedValueOnce(full(next))
    await live.reload()
    expect(live.activeMap.value.height).toBe(a.height)
    expect(live.positionsAllowed.value).toBe(false)
    get.mockResolvedValueOnce(full(changed))
    await live.reload()
    expect(live.activeMap.value.height).toBe(changed.height)
    expect(live.positionsAllowed.value).toBe(true)
  })

  it('retains the saved map when removed, and requires a fresh graph for a reused ID', async () => {
    list.mockResolvedValueOnce([b])
    await live.check()
    expect(live.selection.value.published).toBeNull()
    expect(live.activeMap.value.id).toBe('A')
    expect(live.positionsAllowed.value).toBe(false)
    await live.check()
    expect(live.needsReload.value).toBe(true)
    expect(live.routesAllowed.value).toBe(false)
    await live.reload()
    expect(live.routesAllowed.value).toBe(true)
    list.mockResolvedValueOnce([next])
    await live.check()
    get.mockRejectedValueOnce({ status: 404 })
    await live.reload()
    expect(live.selection.value.published).toBeNull()
    expect(live.activeMap.value.version).toBe(3)
  })

  it('ignores a delayed reload and a delayed list after A → B → A and after leaving Live Map', async () => {
    const oldA = deferred()
    const oldB = deferred()
    list.mockResolvedValueOnce([next, b])
    await live.check()
    get.mockReturnValueOnce(oldA.promise)
    const pending = live.reload()
    id.value = 'B'
    await settle()
    list.mockReturnValueOnce(oldB.promise)
    const previousCheck = live.check()
    id.value = 'A'
    await settle()
    oldB.resolve([])
    oldA.resolve(full(next))
    await Promise.all([pending, previousCheck])
    expect(store.saved('A').version).toBe(3)
    expect(live.selection.value.published.id).toBe('A')
    const late = deferred()
    get.mockReturnValueOnce(late.promise)
    const leaving = live.reload()
    app.unmount()
    app = null
    late.resolve(full(next))
    await leaving
    await vi.advanceTimersByTimeAsync(60000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(list).toHaveBeenCalledTimes(3)
    expect(store.saved('A').version).toBe(3)
  })

  it('compares dimensions, resolution and all origin coordinates including optional yaw', () => {
    expect(sameMapFrame(a, { ...next, meta: { ...a.meta, origin: [1, 2, 0] } })).toBe(true)
    for (const patch of [{ width: 121 }, { height: 100 }, { meta: { ...a.meta, resolution: .2 } },
      { meta: { ...a.meta, origin: [0, 2] } }, { meta: { ...a.meta, origin: [1, 2, .5] } }]) {
      expect(sameMapFrame(a, { ...next, ...patch })).toBe(false)
    }
  })
})
