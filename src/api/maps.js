import { request, getMockMode, withMockDelay } from './client'
import { MapApplication, MapDocument, MapSummaryList } from '../schemas/maps'
import * as mocks from './mocks/maps.mock'

/**
 * Карты (контракт, раздел 6). GET отвечает база fms, изменения — control; в mock-режиме — maps.mock.js
 * с теми же правилами (версия, 409 VERSION_CONFLICT).
 * - GET    /fms/maps        → MapSummary[] (без waypoints, edges, zones, pgmDataUrl)
 * - GET    /fms/maps/:id    → Map целиком
 * - POST   /fms/maps        → 201 Map; id необязателен (= mapId роботов), иначе сгенерирует сервер
 * - PATCH  /fms/maps/:id    → Map; обязательно { version } — та, что загрузили; иначе 409 VERSION_CONFLICT
 * - DELETE /fms/maps/:id    → 204; 409 INVALID_STATE, если на карте стоят роботы
 */

export async function listMaps() {
  if (getMockMode()) return withMockDelay(mocks.listMaps())
  return request('GET', '/fms/maps', { schema: MapSummaryList, cache: 'no-store' })
}

export async function getMap(id) {
  const map = getMockMode() ? await withMockDelay(mocks.getMap(id))
    : await request('GET', `/fms/maps/${encodeURIComponent(id)}`, { schema: MapDocument, cache: 'no-store' })
  if (map?.id !== id) throw new Error('Unexpected map ID')
  return map
}

// force: сохранить, несмотря на последствия (409 CONFIRMATION_REQUIRED, контракт 6.3)
const forceQuery = (force) => (force ? { force: 'true' } : undefined)
const path = id => `/fms/maps/${encodeURIComponent(id)}`

export async function getMapApplication(map) {
  const query = { version: map.version, expectedMapInstanceId: map.mapInstanceId }
  return request('GET', path(map.id) + '/application', { query, schema: MapApplication })
}

export async function createMap(payload, { force = false } = {}) {
  if (getMockMode()) return withMockDelay(mocks.createMap(payload))
  return request('POST', '/fms/maps', { body: payload, query: forceQuery(force), schema: MapDocument })
}

export async function updateMap(id, patch, { force = false } = {}) {
  if (getMockMode()) return withMockDelay(mocks.updateMap(id, patch))
  return request('PATCH', `/fms/maps/${encodeURIComponent(id)}`, { body: patch, query: forceQuery(force), schema: MapDocument })
}

export async function deleteMap(id, { mapInstanceId, version }) {
  if (getMockMode()) return withMockDelay(mocks.deleteMap(id))
  const query = { expectedMapInstanceId: mapInstanceId, expectedMapVersion: version }
  return request('DELETE', path(id), { query })
}
