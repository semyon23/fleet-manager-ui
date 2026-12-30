// @vitest-environment jsdom
import { afterEach, describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia, disposePinia } from 'pinia'
import { useMapsStore } from '../../src/stores/maps'
import { draftKey } from '../../src/storage/mapDrafts'
import * as api from '../../src/api'

const sessions = []
function session() {
  const pinia = createPinia()
  sessions.push(pinia)
  return pinia
}
afterEach(() => {
  sessions.splice(0).forEach(disposePinia)
})

// Store карт в mock-режиме: «сервер» — api/mocks/maps.mock.js в localStorage, правила как у fms
const MAP = {
  name: 'Floor 1', width: 200, height: 100,
  meta: { resolution: 0.05, origin: [0, 0, 0] },
  pgmDataUrl: 'data:image/png;base64,AAAA',
}
const waypoint = (id) => ({ id, u: 10, v: 20, name: id })

describe('maps store — карты в fms, версия, черновики', () => {
  beforeEach(() => {
    localStorage.clear()
    localStorage.setItem('fm.api.useMocks', '1')
    setActivePinia(session())
  })

  it('create с id робота и без него', async () => {
    const store = useMapsStore()
    const own = await store.create({ ...MAP, id: 'map_1' })
    const generated = await store.create(MAP)
    expect(own.id).toBe('map_1')
    expect(own.version).toBe(1)
    expect(generated.id).toMatch(/^map-[a-z0-9]+$/)
    await expect(store.create({ ...MAP, id: 'map_1' })).rejects.toMatchObject({ code: 'ALREADY_EXISTS' })
  })

  it('список — без графа и картинки; open грузит карту целиком', async () => {
    await useMapsStore().create({ ...MAP, id: 'm', waypoints: [waypoint('n1')] })
    setActivePinia(session())   // как после перезагрузки страницы
    const store = useMapsStore()

    await store.load()
    expect(store.get('m').full).toBe(false)
    expect(store.get('m').waypoints).toBeUndefined()

    await store.open('m')
    expect(store.get('m').full).toBe(true)
    expect(store.get('m').waypoints).toEqual([waypoint('n1')])
    expect(store.get('m').pgmDataUrl).toBe(MAP.pgmDataUrl)
  })

  it('update — только локально, save — PATCH с версией', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { waypoints: [waypoint('n1')] })
    expect(store.get('m').dirty).toBe(true)
    expect((await api.maps.getMap('m')).waypoints).toEqual([])   // на «сервере» ещё нет

    const saved = await store.save('m')
    expect(saved.version).toBe(2)
    expect(saved.dirty).toBe(false)
    expect((await api.maps.getMap('m')).waypoints).toEqual([waypoint('n1')])
    expect(saved.pgmDataUrl).toBe(MAP.pgmDataUrl)              // картинку не трогали
  })

  it('updateMeta сливает метаданные, а не заменяет', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm', meta: { ...MAP.meta, mode: 'trinary' } })
    store.updateMeta('m', { resolution: 0.1 })
    expect(store.get('m').meta).toEqual({ resolution: 0.1, origin: [0, 0, 0], mode: 'trinary' })
  })

  it('сохранил кто-то другой — 409 VERSION_CONFLICT, свои правки не теряются до reload', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    await api.maps.updateMap('m', { version: 1, name: 'other user' })   // вторая вкладка

    store.update('m', { name: 'mine' })
    await expect(store.save('m')).rejects.toMatchObject({ code: 'VERSION_CONFLICT', details: { currentVersion: 2 } })
    expect(store.get('m').name).toBe('mine')
    expect(store.get('m').dirty).toBe(true)

    await store.reload('m')
    expect(store.get('m').name).toBe('other user')
    expect(store.get('m').version).toBe(2)
    expect(store.get('m').dirty).toBe(false)
  })

  it('черновик восстанавливается после перезагрузки страницы, если карту не меняли', async () => {
    let store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { waypoints: [waypoint('draft')] })
    window.dispatchEvent(new Event('beforeunload'))            // черновик записан

    setActivePinia(session())
    store = useMapsStore()
    expect(await store.open('m')).toBe('restored')
    expect(store.get('m').waypoints).toEqual([waypoint('draft')])
    expect(store.get('m').dirty).toBe(true)
    expect(JSON.parse(localStorage.getItem(draftKey('m'))).map.pgmDataUrl).toBe(MAP.pgmDataUrl)
  })

  it('keeps a conflicting draft separate from the published graph', async () => {
    let store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { waypoints: [waypoint('draft')] })
    window.dispatchEvent(new Event('beforeunload'))
    await api.maps.updateMap('m', { version: 1, name: 'saved elsewhere' })

    setActivePinia(session())
    store = useMapsStore()
    expect(await store.open('m')).toBe('conflict')
    expect(store.get('m')).toMatchObject({ version: 1, dirty: true, waypoints: [waypoint('draft')] })
    expect(store.saved('m')).toMatchObject({ version: 2, dirty: false, waypoints: [] })
    expect(localStorage.getItem(draftKey('m'))).toBeTruthy()
    await expect(store.save('m')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    const fetch = vi.spyOn(api.maps, 'getMap').mockRejectedValueOnce(new Error('Offline'))
    await expect(store.reload('m')).rejects.toThrow('Offline')
    fetch.mockRestore()
    expect(store.get('m').waypoints).toEqual([waypoint('draft')])
    expect(localStorage.getItem(draftKey('m'))).toBeTruthy()
    await store.reload('m')
    expect(store.get('m')).toBe(store.saved('m'))
    expect(localStorage.getItem(draftKey('m'))).toBeNull()
  })

  it('после save черновика нет', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { name: 'x' })
    window.dispatchEvent(new Event('beforeunload'))
    await store.save('m')
    window.dispatchEvent(new Event('beforeunload'))
    expect(localStorage.getItem(draftKey('m'))).toBeNull()
  })

  it('remove удаляет карту и её черновик', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { name: 'x' })
    window.dispatchEvent(new Event('beforeunload'))
    await store.remove('m')
    expect(store.get('m')).toBeNull()
    await expect(api.maps.getMap('m')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(localStorage.getItem(draftKey('m'))).toBeNull()
  })

  it('load не трогает открытую карту с несохранёнными правками', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { name: 'mine' })
    await store.load()
    expect(store.get('m').full).toBe(true)
    expect(store.get('m').name).toBe('mine')
  })

  it('recovers unscoped drafts for export only, retaining the background and other maps', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    localStorage.setItem('fm.maps.drafts.v1', JSON.stringify({
      m: { baseVersion: 1, waypoints: [waypoint('draft')] }, other: { baseVersion: 3 },
    }))
    expect(await store.open('m')).toBe('conflict')
    expect(store.get('m').waypoints).toEqual([waypoint('draft')])
    expect(store.get('m')).not.toHaveProperty('createdAt')
    await expect(store.save('m')).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    expect(store.get('m').pgmDataUrl).toBe(MAP.pgmDataUrl)
    store.update('m', { name: 'recovered' })
    store.flushDrafts()
    expect(JSON.parse(localStorage.getItem('fm.maps.drafts.v1'))).toEqual({ other: { baseVersion: 3 } })
    const record = JSON.parse(localStorage.getItem(draftKey('m')))
    expect(record.map.name).toBe('recovered')
    expect(record.legacy).toBe(true)
    const another = useMapsStore(session())
    expect(await another.open('m')).toBe('conflict')
    await expect(another.save('m', { force: true })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' })
    expect(another.get('m').name).toBe('recovered')
  })

  it('keeps new edits made while a save is in flight on top of the new version', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { name: 'sent' })
    const saving = store.save('m')
    store.update('m', { name: 'pending' })
    await saving
    expect(store.saved('m')).toMatchObject({ name: 'sent', version: 2 })
    expect(store.get('m')).toMatchObject({ name: 'pending', dirty: true, version: 2 })
    store.flushDrafts()
  })

  it('warns if local storage is full and keeps working edits', async () => {
    const store = useMapsStore()
    await store.create({ ...MAP, id: 'm' })
    store.update('m', { name: 'mine' })
    const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('quota') })
    store.flushDrafts()
    write.mockRestore()
    expect(store.drafts.get('m').error).toContain('not saved')
    expect(store.get('m').name).toBe('mine')
    expect(store.saved('m').name).toBe(MAP.name)
  })
})

it('protects another tab’s draft when the first tab saves to the server', async () => {
  localStorage.clear()
  localStorage.setItem('fm.api.useMocks', '1')
  const first = useMapsStore(session())
  const second = useMapsStore(session())
  await first.create({ ...MAP, id: 'm' })
  await second.open('m')
  first.update('m', { name: 'first' })
  first.flushDrafts()
  second.update('m', { name: 'second' })
  second.flushDrafts()
  expect(second.drafts.get('m').error).toContain('Another tab')
  await second.save('m')
  expect(JSON.parse(localStorage.getItem(draftKey('m'))).map.name).toBe('first')
  expect(await useMapsStore(session()).open('m')).toBe('conflict')
})
