import { z } from 'zod'

// Keep usable sections of a partial factsheet. Discard unused data such as 3D files.
// Missing (including JSON null) becomes undefined. A supplied but invalid field becomes null.
const reported = schema => schema.nullish().transform(value => value ?? undefined).catch(null)
const identifier = z.string().trim().min(1)
const text = reported(identifier)
const number = reported(z.number().nonnegative())
const positive = reported(z.number().positive())
const signed = reported(z.number().finite())
const flag = reported(z.boolean())
const list = item => reported(z.array(item))
const names = list(identifier)
const positions = reported(z.array(identifier).refine(items => new Set(items).size === items.length))
const section = fields => z.object(fields).catch({})
const percent = z.number().min(0).max(100).catch(null)
const vertex = z.object({ x: z.number().finite(), y: z.number().finite() })

const loadSet = z.object({
  setName: text, loadType: text, description: text, loadPositions: positions,
  maximumWeight: number, pickTime: number, dropTime: number,
  minimumLoadhandlingHeight: number, maximumLoadhandlingHeight: number,
  minimumLoadhandlingDepth: number, maximumLoadhandlingDepth: number,
  minimumLoadhandlingTilt: signed, maximumLoadhandlingTilt: signed,
  maximumSpeed: number, maximumAcceleration: number, maximumDeceleration: number,
  loadDimensions: reported(z.object({ length: positive, width: positive, height: positive })),
  boundingBoxReference: reported(z.object({ x: signed, y: signed, z: number, theta: signed })),
}).catch(null)

export const RobotFactsheet = z.object({
  manufacturer: text, serialNumber: text, version: text,
  typeSpecification: section({
    seriesName: text, seriesDescription: text, mobileRobotClass: text, mobileRobotKinematics: text,
    maximumLoadMass: number, localizationTypes: names, navigationTypes: names, supportedZones: names,
  }),
  physicalParameters: section({
    length: positive, width: positive, minimumHeight: number, maximumHeight: positive,
    minimumSpeed: number, maximumSpeed: positive,
    minimumAngularSpeed: number, maximumAngularSpeed: number,
    maximumAcceleration: number, maximumDeceleration: number,
  }),
  mobileRobotGeometry: section({
    envelopes2d: list(section({ envelope2dId: text, vertices: list(vertex), description: text })),
  }),
  loadSpecification: reported(z.object({ loadPositions: positions, loadSets: list(loadSet) })),
  mobileRobotConfiguration: section({
    versions: list(section({ key: text, value: text })),
    batteryCharging: section({
      criticalLowChargingLevel: percent, minimumDesiredChargingLevel: percent, maximumDesiredChargingLevel: percent,
      minimumChargingTime: z.number().int().min(0).max(0xffffffff).catch(null),
    }),
  }),
  protocolFeatures: section({
    optionalParameters: list(section({ parameter: text, support: reported(z.enum(['SUPPORTED', 'REQUIRED'])), description: text })),
    mobileRobotActions: list(section({
      actionType: text, actionDescription: text, actionScopes: names, actionResult: text,
      blockingTypes: names, pauseAllowed: flag, cancelAllowed: flag,
      actionParameters: list(section({ key: text, valueDataType: text, isOptional: flag, description: text })),
    })),
  }),
}).refine(data => data.version || data.manufacturer || data.serialNumber ||
  Object.values(data).some(part => part && Object.keys(part).length > 0), 'Unrecognized factsheet')
