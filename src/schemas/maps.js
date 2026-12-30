import { z } from 'zod'
import { IsoDateTime } from './time'

// === Maps ===
// Карту хранит fms (контракт, раздел 6) как документ редактора: всё, что в нём есть, сервер возвращает
// как прислали. Поэтому схемы карты пропускают неизвестные поля (passthrough) — иначе поле, которого
// схема не знает (например, stopAllowed), пропало бы при чтении и при следующем сохранении.
// Граф проверяет сервер; здесь — только то, на что опирается код фронта.
export const MapMeta = z.object({
  resolution: z.number().positive(),
  origin: z.array(z.number()).min(2).max(3),
  occupiedThresh: z.number().min(0).max(1).optional(),
  freeThresh: z.number().min(0).max(1).optional(),
  negate: z.union([z.literal(0), z.literal(1)]).optional(),
  mode: z.enum(['trinary', 'scale', 'raw']).optional(),
}).passthrough()
// Action узла/ребра (VDA 5050 v3, 7.3). Значение параметра — любой JSON.
export const MapAction = z.object({
  actionId: z.string(),
  actionType: z.string(),
  blockingType: z.enum(['NONE', 'SOFT', 'SINGLE', 'HARD']),
  actionDescriptor: z.string().optional(),
  actionParameters: z.array(z.object({
    key: z.string(),
    value: z.any().optional(),
  }).passthrough()).optional(),
  retriable: z.boolean().optional(),
}).passthrough()
// Action в ACTION-зоне — без actionId (его генерирует робот)
export const ZoneAction = MapAction.omit({ actionId: true })

export const Waypoint = z.object({
  id: z.string(),
  u: z.number(),
  v: z.number(),
  name: z.string().optional(),
  description: z.string().optional(),
  mapId: z.string().optional(),
  actions: z.array(MapAction).optional(),
  // Мировые радианы; нет поля — ориентация любая
  theta: z.number().optional(),
  allowedDeviationXY: z.object({ a: z.number(), b: z.number(), theta: z.number() }).passthrough().optional(),
  allowedDeviationTheta: z.number().optional(),
}).passthrough()
export const Corridor = z.object({
  leftWidth: z.number().nonnegative(),
  rightWidth: z.number().nonnegative(),
  corridorReferencePoint: z.enum(['KINEMATIC_CENTER', 'CONTOUR']).optional(),
  releaseRequired: z.boolean().optional(),
  releaseLossBehavior: z.enum(['STOP', 'RETURN']).optional(),
}).passthrough()
export const Edge = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  cost: z.number().default(0),                    // < 0 — только предупреждение, сервер считает 0
  maxSpeed: z.number().nonnegative().default(1),
  maximumMobileRobotHeight: z.number().nonnegative().optional(),
  minimumLoadHandlingDeviceHeight: z.number().nonnegative().optional(),
  orientation: z.number().optional(),
  orientationType: z.enum(['GLOBAL', 'TANGENTIAL']).optional(),
  direction: z.string().optional(),
  reachOrientationBeforeEntering: z.boolean().optional(),
  maximumRotationSpeed: z.number().nonnegative().optional(),
  corridor: Corridor.optional(),
  actions: z.array(MapAction).optional(),
}).passthrough()
// Зона карты (VDA 5050 v3, 6.4). Вершины в пикселях карты, углы — мировые радианы.
// Поля типа (maximumSpeed, direction, ...) — см. lib/vda5050.js ZONE_TYPES.
export const Zone = z.object({
  id: z.string(),
  type: z.enum([
    'BLOCKED', 'LINE_GUIDED', 'RELEASE', 'COORDINATED_REPLANNING', 'SPEED_LIMIT',
    'ACTION', 'PRIORITY', 'PENALTY', 'DIRECTED', 'BIDIRECTED',
  ]),
  name: z.string().optional(),
  vertices: z.array(z.object({ u: z.number(), v: z.number() }).passthrough()).min(3),
  maximumSpeed: z.number().optional(),
  entryActions: z.array(ZoneAction).optional(),
  duringActions: z.array(ZoneAction).optional(),
  exitActions: z.array(ZoneAction).optional(),
  releaseLossBehavior: z.enum(['STOP', 'CONTINUE', 'EVACUATE']).optional(),
  priorityFactor: z.number().min(0).max(1).optional(),
  penaltyFactor: z.number().min(0).max(1).optional(),
  direction: z.number().optional(),
  directedLimitation: z.enum(['SOFT', 'RESTRICTED', 'STRICT']).optional(),
  bidirectedLimitation: z.enum(['SOFT', 'RESTRICTED']).optional(),
}).passthrough()
export const Station = z.object({
  id: z.string(),
  u: z.number(),
  v: z.number(),
  name: z.string().optional(),
  kind: z.enum(['charge', 'loading', 'parking', 'custom']),
  description: z.string().optional(),
  interactionNodeIds: z.array(z.string()).default([]),
}).passthrough()
export const MapEntity = z.object({
  mapInstanceId: z.string().nullable().optional(),
  id: z.string(),                       // = VDA mapId роботов
  name: z.string(),
  version: z.number().int().positive(), // растёт при каждом сохранении; PATCH обязан прислать ту, что загрузил
  width: z.number().positive(),
  height: z.number().positive(),
  meta: MapMeta,
  pgmDataUrl: z.string().nullable().optional(),
  waypoints: z.array(Waypoint).default([]),
  edges: z.array(Edge).default([]),
  stations: z.array(Station).default([]),
  zones: z.array(Zone).default([]),
  assignedRobots: z.array(z.string()).default([]),
  createdAt: IsoDateTime.optional(),
  updatedAt: IsoDateTime.optional(),
}).passthrough()
// A list row is never an editable map. Missing graph arrays are not an empty graph.
export const MapDocument = MapEntity.extend({
  waypoints: z.array(Waypoint),
  edges: z.array(Edge),
})
// GET /fms/maps — без графа и картинки: полную карту UI берёт GET /fms/maps/:id
export const MapSummary = MapEntity.omit({ pgmDataUrl: true, waypoints: true, edges: true, zones: true }).passthrough()
export const MapSummaryList = z.array(MapSummary)
