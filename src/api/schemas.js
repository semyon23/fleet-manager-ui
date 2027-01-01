import { z } from 'zod'
import { IsoDateTime } from '../schemas/time'
import { reportedInventory } from '../lib/reportedLoads'

export { IsoDateTime }
export * from '../schemas/maps'

/**
 * Zod-схемы для runtime-валидации ответов бэка. Пойманное несовпадение
 * бросит `ApiError(500, 'SCHEMA_MISMATCH', ...)` — сразу видно что бэк
 * поехал с контракта, без гадания на прод-мониторинге.
 *
 * Все схемы соответствуют `docs/API_CONTRACT.md`.
 */

// === Общее ===
export const ApiErrorBody = z.object({
  code: z.string(),
  message: z.string(),
  details: z.any().optional(),
})

// === Auth ===
export const LoginRequest = z.object({
  email: z.string().email(),
  password: z.string().min(1),
})
export const LoginResponse = z.object({
  token: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: IsoDateTime,
  user: z.object({
    id: z.string(),
    email: z.string(),
    name: z.string(),
    role: z.enum(['operator', 'admin', 'viewer']),
  }),
})
export const RefreshRequest = z.object({ refreshToken: z.string() })
export const RefreshResponse = LoginResponse.pick({
  token: true, refreshToken: true, expiresAt: true,
})

// === Robots (контракт v2, раздел 5) ===
// Робот целиком: spec (пишет control) + status (dispatch) + availability (control).
// Enum'ы из статуса робота (connection, operatingMode, ...) — строки: их значения приходят от робота
// по VDA 5050, и неизвестное значение не должно ронять весь список.
export const RobotLifecycle = z.enum(['ACTIVE', 'PENDING_DELETE'])
export const AvailabilityState = z.enum([
  'OFFLINE', 'NOT_READY', 'IDLE', 'BUSY', 'CHARGING', 'PAUSED', 'ERROR', 'DELETING',
])
export const Availability = z.object({
  state: AvailabilityState,
  reasons: z.array(z.object({ code: z.string(), message: z.string() })).default([]),
})
export const RobotErrorV2 = z.object({
  errorType: z.string(),
  level: z.string(),                       // WARNING | URGENT | CRITICAL | FATAL
  description: z.string().default(''),
  hint: z.string().default(''),
  references: z.record(z.string(), z.string()).default({}),
})
// Older State reports contain only ID and type. Optional measurements must
// never invalidate the rest of the robot or turn an absent mass into zero.
const ReportedLoad = z.object({
  loadId: z.string(),
  loadType: z.string(),
  loadPosition: z.string().trim().min(1).optional().catch(undefined),
  massKg: z.number().finite().nonnegative().optional().catch(undefined),
})
export const RobotStatusV2 = z.object({
  registrationId: z.string().nullish(),
  connection: z.string(),                  // UNKNOWN | ONLINE | OFFLINE | HIBERNATING | CONNECTION_BROKEN | STALE
  operatingMode: z.string(),
  pose: z.object({ x: z.number(), y: z.number(), theta: z.number(), mapId: z.string() }).nullable(),
  localized: z.boolean(),
  lastNodeId: z.string(),
  driving: z.boolean(),
  paused: z.boolean(),
  power: z.object({
    stateOfCharge: z.number().min(0).max(100).catch(null),
    charging: z.boolean().catch(null),
    voltage: z.number().finite().nonnegative().catch(null),
    range: z.number().finite().nonnegative().catch(null),
  }).nullish(),
  safety: z.object({ emergencyStop: z.string(), fieldViolation: z.boolean() }),
  errors: z.array(RobotErrorV2).default([]),
  loads: z.array(ReportedLoad).nullish(),
  loadsObserved: z.boolean().nullish().catch(undefined),
  missionId: z.string().nullable(),
  factsheetRevision: z.string().regex(/^\d+$/).nullish(),
  factsheetReceivedAt: IsoDateTime.nullish(),
  factsheetAttemptAt: IsoDateTime.nullish(),
  factsheetError: z.string().nullish(),
  factsheetErrorField: z.string().nullish(),
  lastStateAt: IsoDateTime.nullable(),
})
export const RobotV2 = z.object({
  id: z.string(),
  registrationId: z.string().nullish(),
  configRevision: z.number().int().nonnegative().optional(),
  name: z.string(),
  manufacturer: z.string(),
  serialNumber: z.string(),
  labels: z.record(z.string(), z.string()).default({}),
  assignedMapId: z.string().nullable().optional(),
  lifecycle: RobotLifecycle,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  status: RobotStatusV2.nullable(),        // null — от робота ещё ничего не было
  availability: Availability.nullable(),   // null — control ещё не посчитал
  graphPosition: z.any().nullish(),       // позже, вместе с картами
  info: z.any().nullish(),                // позже: выжимка из factsheet
})
export const RobotV2List = z.array(RobotV2)

// POST /fms/robots. manufacturer + serialNumber — как в топиках робота (amr/v3/<manufacturer>/<serialNumber>/…)
export const RegisterRobotRequest = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  name: z.string().optional(),
  manufacturer: z.string().min(1),
  serialNumber: z.string().min(1),
  labels: z.record(z.string(), z.string()).optional(),
  assignedMapId: z.string().min(1),
})

// Внутренний робот, который ест UI (таблица, карта, дашборд). Строится из RobotV2.
// Состояние для цвета и фильтров — availability.state (lib/availability.js).
export function toViewRobot(r) {
  const observationMismatch = r.status?.registrationId != null && r.status.registrationId !== r.registrationId
  const s = observationMismatch ? null : r.status
  const power = s?.lastStateAt ? s.power : null
  return {
    id: r.id,
    registrationId: r.registrationId,
    observedRegistrationId: s?.registrationId ?? null,
    configRevision: r.configRevision,
    name: r.name,
    manufacturer: r.manufacturer,
    serialNumber: r.serialNumber,
    labels: r.labels,
    createdAt: r.createdAt,
    factsheetRevision: s?.factsheetRevision ?? null,
    factsheetReceivedAt: s?.factsheetReceivedAt ?? null,
    factsheetAttemptAt: s?.factsheetAttemptAt ?? null,
    factsheetError: s?.factsheetError ?? null,
    factsheetErrorField: s?.factsheetErrorField ?? null,
    voltage: power?.voltage ?? null,
    range: power?.range ?? null,
    lifecycle: r.lifecycle,
    model: `${r.manufacturer} · ${r.serialNumber}`,
    availability: observationMismatch ? null : r.availability,
    connection: s?.connection || 'UNKNOWN',
    // Keep the measured value for comparison with the robot's own thresholds.
    battery: power?.stateOfCharge ?? null,
    charging: power?.charging ?? null,
    x: s?.pose?.x ?? 0,
    y: s?.pose?.y ?? 0,
    theta: s?.pose?.theta ?? 0,
    assignedMapId: r.assignedMapId || null,
    statePose: s?.pose ?? null, // REST state, kept separate from faster MQTT updates.
    mapId: s?.pose?.mapId || null,
    localized: s?.localized ?? null,  // Последний state от FMS. positionInitialized также обновляется из MQTT visualization.
    positionInitialized: s?.localized ?? false,
    driving: s?.driving ?? false,
    lastNodeId: s?.lastNodeId || '',
    paused: s?.paused ?? false,
    operatingMode: s?.operatingMode ?? null,
    safety: s?.safety ?? null,
    lastStateAt: s?.lastStateAt ?? null,
    errors: s?.errors ?? [],
    ...reportedInventory(s?.loads, s?.loadsObserved),
    mission: s?.missionId ?? null,
  }
}

// === Миссии (контракт v2, раздел 7) ===
export const MISSION_STATE_VALUES = ['QUEUED', 'ASSIGNED', 'RUNNING', 'PAUSED', 'CANCELING', 'COMPLETED', 'FAILED', 'CANCELED']
export const PRIORITY_VALUES = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL']

const MissionAction = z.object({
  actionType: z.string(),
  blockingType: z.string().optional(),
  actionParameters: z.array(z.object({ key: z.string(), value: z.any().optional() })).optional(),
}).passthrough()

const MissionStep = z.object({
  nodeId: z.string(),
  actions: z.array(MissionAction).default([]),
  afterDropMissionId: z.string().nullish(),
  inferredDropMissionId: z.string().nullish(),
})

const StepState = z.object({
  state: z.string(),
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
  waitingForTraffic: z.boolean().default(false),
  actions: z.array(z.object({ actionId: z.string(), actionType: z.string(), status: z.string() }).passthrough()).default([]),
}).passthrough()

export const Mission = z.object({
  id: z.string(),
  name: z.string(),
  mapId: z.string(),
  priority: z.enum(PRIORITY_VALUES),
  requestedRobotId: z.string().nullable(),
  robotId: z.string().nullable(),
  steps: z.array(MissionStep),
  state: z.enum(MISSION_STATE_VALUES),
  currentStep: z.number().int().nullable(),
  stepStates: z.array(StepState),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  createdAt: IsoDateTime,
  assignedAt: IsoDateTime.nullable(),
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
  updatedAt: IsoDateTime,
  createdBy: z.string().nullable(),
  source: z.string().nullish(),
  externalOrderId: z.string().nullish(),
  dueAt: IsoDateTime.nullish(),
  queuedAt: IsoDateTime.nullish(),
  missionRevision: z.number().int().nonnegative().nullish(),
  wait: z.object({ since: IsoDateTime, reasonSince: IsoDateTime.nullish(), reasonCode: z.string(), waitId: z.string().nullish() }).nullish(),
}).passthrough()

export const MissionPage = z.object({ items: z.array(Mission), nextCursor: z.string().nullable() })

// Событие истории миссии (7.3): общие поля + поля своего type (state, reason, error, stepIndex, ...)
export const MissionEvent = z.object({
  id: z.number(),
  missionId: z.string(),
  at: IsoDateTime,
  robotId: z.string().nullable(),
  type: z.enum(['STATE', 'STEP', 'ACTION']),
}).passthrough()
export const MissionEventList = z.object({ items: z.array(MissionEvent) })

// === Маршруты роботов (контракт 7.4) ===
const RoutePart = z.object({ nodes: z.array(z.string()), edges: z.array(z.string()) })
export const RobotRoute = z.object({
  robotId: z.string(),
  registrationId: z.string().nullish(),
  mapId: z.string(),
  mapVersion: z.number().int().nullish(),
  mapInstanceId: z.string().nullish(),
  missionId: z.string(),
  stepIndex: z.number().int(),
  progressSource: z.string().nullish(),
  released: RoutePart,
  planned: RoutePart,
  goals: z.array(z.string()),
  nextMissionId: z.string().nullable().default(null),
})
export const RobotRouteList = z.object({ items: z.array(RobotRoute) })

// === Тревоги и журнал (контракт 8) ===
export const SEVERITY_VALUES = ['INFO', 'WARNING', 'ERROR', 'CRITICAL']

export const Alarm = z.object({
  id: z.string(),
  registrationId: z.string().nullish(),
  severity: z.enum(SEVERITY_VALUES),
  source: z.string(),
  code: z.string(),
  title: z.string(),
  detail: z.string(),
  robotId: z.string().nullable(),
  missionId: z.string().nullable(),
  active: z.boolean(),
  createdAt: IsoDateTime,
  clearedAt: IsoDateTime.nullable(),
  acknowledgedAt: IsoDateTime.nullable(),
  acknowledgedBy: z.string().nullable(),
}).passthrough()
export const AlarmPage = z.object({ items: z.array(Alarm), nextCursor: z.string().nullable() })

// Событие журнала (8.4): общие поля + поля своего type
export const JournalEvent = z.object({
  id: z.number(),
  at: IsoDateTime,
  source: z.enum(['MISSION', 'ROBOT', 'ALARM', 'SYSTEM']),
  type: z.string(),
  robotId: z.string().nullable(),
  missionId: z.string().nullable(),
  alarmId: z.string().nullable(),
}).passthrough()
export const EventPage = z.object({ items: z.array(JournalEvent), nextCursor: z.string().nullable() })

// === Settings ===
export const AppSettings = z.object({
  backendUrl: z.string(),
  mqttUrl: z.string().optional(),
  units: z.enum(['metric', 'imperial']).default('metric'),
  language: z.string().default('en'),
})
