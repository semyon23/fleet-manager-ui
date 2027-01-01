import { ApiError } from '../client'
import { pixelToWorld } from '../../lib/nav2meta'
import { MOCK_ROBOTS } from './registry'
import * as maps from './maps.mock'

/**
 * Мок роботов в формате контракта v2 (Robot, раздел 5.1). Стартуем с пустого fleet
 * (без демо-роботов, фидбек Семёна 2026-08-31) — роботов регистрируют через UI, как в real.
 * Зарегистрированный робот на связи, но, как настоящий после включения, не на графе:
 * его ставят на узел (setPosition), тогда он Idle. Готовность — по правилам fms (availabilityOf).
 */

function find(id) {
  const robot = MOCK_ROBOTS.find((r) => r.id === id)
  if (!robot) throw new ApiError(404, 'NOT_FOUND', `robot ${id} not found`)
  return robot
}

const copy = (robot) => structuredClone(robot)

// Узлы графа — waypoints и станции, как в control (maps/Graph.cpp)
function findNode(map, nodeId) {
  return [...(map.waypoints || []), ...(map.stations || [])].find((n) => n.id === nodeId) || null
}

// Как control (fleet/Availability.cpp), только то, что бывает в mock
function availabilityOf(robot) {
  const { status } = robot
  if (status.paused) return { state: 'PAUSED', reasons: [] }
  if (status.missionId) return { state: 'BUSY', reasons: [] }
  const mapId = status.pose.mapId
  if (robot.assignedMapId && !status.localized) {
    return { state: 'NOT_READY', reasons: [{ code: 'NOT_LOCALIZED', message: 'Set the initial position.' }] }
  }
  if (robot.assignedMapId && robot.assignedMapId !== mapId) {
    return { state: 'NOT_READY', reasons: [{ code: 'MAP_MISMATCH', message: 'Reported map differs from assignment.' }] }
  }
  const map = mapId ? maps.listMaps().find((m) => m.id === mapId) : null
  if (!map) {
    const message = mapId ? `robot map ${mapId} is not in fms: create the map with this id` : 'robot reports no mapId'
    return { state: 'NOT_READY', reasons: [{ code: 'UNKNOWN_MAP', message }] }
  }
  if (!findNode(maps.getMap(mapId), status.lastNodeId)) {
    return { state: 'NOT_READY', reasons: [{ code: 'NOT_ON_GRAPH', message: `robot is not on a node of map ${mapId}, set its position first` }] }
  }
  return { state: 'IDLE', reasons: [] }
}

function withAvailability(robot) {
  return { ...copy(robot), availability: availabilityOf(robot) }
}

export function listRobots() {
  return MOCK_ROBOTS.map(withAvailability)
}

export function getRobot(id) {
  return withAvailability(find(id))
}

export function getRobotFactsheet(id) {
  const { manufacturer, serialNumber } = find(id)
  return {
    manufacturer, serialNumber, version: '3.0.0',
    typeSpecification: {
      seriesName: 'Demo AMR', mobileRobotClass: 'CARRIER', mobileRobotKinematics: 'DIFF',
      localizationTypes: ['NATURAL'], navigationTypes: ['AUTONOMOUS'], supportedZones: [], maximumLoadMass: 500,
    },
    physicalParameters: {
      length: 1.2, width: 0.8, minimumHeight: 0.32, maximumHeight: 0.45,
      minimumSpeed: 0.1, maximumSpeed: 1.5, maximumAngularSpeed: 1, maximumAcceleration: 0.6, maximumDeceleration: 0.8,
    },
    mobileRobotGeometry: { envelopes2d: [{ envelope2dId: 'mechanical',
      vertices: [{ x: -0.6, y: -0.4 }, { x: 0.6, y: -0.4 }, { x: 0.6, y: 0.4 }, { x: -0.6, y: 0.4 }] }] },
    loadSpecification: { loadPositions: ['deck'], loadSets: [
      {
        setName: 'DEFAULT', loadType: 'Pallet', maximumWeight: 400, pickTime: 5, dropTime: 4,
        minimumLoadhandlingHeight: 0.1, maximumLoadhandlingHeight: 0.8,
        minimumLoadhandlingDepth: 0.2, maximumLoadhandlingDepth: 0.6,
        maximumSpeed: 1.2, maximumAcceleration: 0.5, maximumDeceleration: 0.7,
        loadDimensions: { length: 1.2, width: 0.8, height: 1 },
        boundingBoxReference: { x: 0, y: 0, z: 0.45, theta: 0 },
      },
    ] },
    mobileRobotConfiguration: {
      versions: [{ key: 'softwareVersion', value: 'Demo' }],
      batteryCharging: {
        criticalLowChargingLevel: 10, minimumDesiredChargingLevel: 30, maximumDesiredChargingLevel: 90,
        minimumChargingTime: 300,
      },
    },
    protocolFeatures: {
      optionalParameters: [
        { parameter: 'order.edges.maximumSpeed', support: 'SUPPORTED' },
        { parameter: 'order.nodes.nodePosition', support: 'REQUIRED' },
      ],
      mobileRobotActions: ['pick', 'drop'].map(actionType => ({
        actionType, actionScopes: ['NODE'], blockingTypes: ['HARD'], pauseAllowed: true, cancelAllowed: false,
        actionParameters: [{ key: 'loadId', valueDataType: 'STRING', isOptional: true }],
      })),
    },
  }
}

function checkMap(id) {
  if (!maps.listMaps().some(m => m.id === id)) throw new ApiError(404, 'MAP_NOT_FOUND', 'Unknown map')
}

export function registerRobot({ id, name, manufacturer, serialNumber, labels, assignedMapId }) {
  if (assignedMapId !== undefined) checkMap(assignedMapId)
  if (MOCK_ROBOTS.some((r) => r.id === id || (r.manufacturer === manufacturer && r.serialNumber === serialNumber))) {
    throw new ApiError(409, 'ALREADY_EXISTS', 'robot_id or manufacturer + serial_number already registered')
  }
  const now = new Date().toISOString()
  const registrationId = 'mock-' + globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-')
  const robot = {
    id,
    registrationId,
    configRevision: 1,
    name: name || id,
    manufacturer,
    serialNumber,
    labels: labels || {},
    assignedMapId: assignedMapId || null,
    lifecycle: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
    status: {
      registrationId,
      connection: 'ONLINE', operatingMode: 'AUTOMATIC',
      pose: { x: 0, y: 0, theta: 0, mapId: assignedMapId ? '' : maps.listMaps()[0]?.id || '' },
      localized: !assignedMapId, lastNodeId: '',
      driving: false, paused: false,
      power: { stateOfCharge: 80, charging: false, voltage: 48, range: null },
      safety: { emergencyStop: 'NONE', fieldViolation: false },
      errors: [], loads: [], missionId: null,
      factsheetReceivedAt: now, lastStateAt: now,
    },
    graphPosition: null,
    info: null,
  }
  MOCK_ROBOTS.push(robot)
  return withAvailability(robot)
}

function verifyRegistration(robot, expected) {
  if (expected !== undefined && robot.registrationId !== expected)
    throw new ApiError(409, 'REGISTRATION_CHANGED', 'Reload the robot')
}

export function updateRobot(id, { name, labels, assignedMapId }, expected) {
  const robot = find(id)
  verifyRegistration(robot, expected)
  if (assignedMapId !== undefined) {
    checkMap(assignedMapId)
    if (robot.status.missionId || robot.status.driving) throw new ApiError(409, 'ROBOT_BUSY', 'Robot is busy')
    robot.assignedMapId = assignedMapId
  }
  if (name !== undefined) robot.name = name || robot.id
  if (labels !== undefined) robot.labels = labels
  robot.configRevision++
  robot.updatedAt = new Date().toISOString()
  return withAvailability(robot)
}

export function deleteRobot(id, force, expected) {
  const robot = find(id)
  verifyRegistration(robot, expected)
  if (robot.status.missionId && !force) {
    throw new ApiError(409, 'ROBOT_BUSY', `robot ${id} is executing mission ${robot.status.missionId}`)
  }
  MOCK_ROBOTS.splice(MOCK_ROBOTS.indexOf(robot), 1)
  return { ...copy(robot), lifecycle: 'PENDING_DELETE', availability: { state: 'DELETING', reasons: [] } }
}

export function setPaused(id, paused) {
  const { status } = find(id)
  status.paused = paused
  status.lastStateAt = new Date().toISOString()
  return {}
}

// Порядок проверок — как в control (api/RobotApi.cpp, set_position)
export function setPosition(id, { mapId, nodeId, theta }) {
  const errors = {}
  if (!mapId) errors.mapId = 'required'
  if (!nodeId) errors.nodeId = 'required'
  if (theta !== undefined && typeof theta !== 'number') errors.theta = 'must be a number, radians'
  if (Object.keys(errors).length) throw new ApiError(400, 'INVALID_INPUT', 'some fields are invalid', errors)

  const map = maps.getMap(mapId)   // нет — 404 NOT_FOUND
  const node = findNode(map, nodeId)
  if (!node) throw new ApiError(400, 'INVALID_INPUT', 'some fields are invalid', { nodeId: `no node ${nodeId} on map ${mapId}` })

  const robot = find(id)
  if (robot.assignedMapId && robot.assignedMapId !== mapId) throw new ApiError(409, 'MAP_MISMATCH', 'Check the assigned map')
  if (robot.status.missionId) {
    throw new ApiError(409, 'ROBOT_BUSY', `robot ${id} is executing mission ${robot.status.missionId}; cancel it first`)
  }
  if (robot.status.connection !== 'ONLINE') throw new ApiError(409, 'INVALID_STATE', `robot ${id} is not online`)

  const { x, y } = pixelToWorld(map.meta, node.u, node.v, map.height)
  robot.status.pose = { x, y, theta: theta ?? node.theta ?? robot.status.pose.theta, mapId }
  robot.status.localized = true
  robot.status.lastStateAt = new Date().toISOString()
  robot.status.lastNodeId = nodeId
  return {}
}
