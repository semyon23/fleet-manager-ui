import { z } from 'zod'

// Keep usable sections of a partial factsheet. Discard unused data such as 3D files.
const text = z.string().trim().min(1).catch(null)
const number = z.number().finite().nonnegative().catch(null)
const flag = z.boolean().catch(null)
const list = item => z.array(item).catch(null)
const names = list(z.string().trim().min(1))
const section = fields => z.object(fields).catch({})
const percent = z.number().min(0).max(100).catch(null)
const vertex = z.object({ x: z.number().finite(), y: z.number().finite() })

export const RobotFactsheet = z.object({
  manufacturer: text, serialNumber: text, version: text,
  typeSpecification: section({
    seriesName: text, seriesDescription: text, mobileRobotClass: text, mobileRobotKinematics: text,
    maximumLoadMass: number, localizationTypes: names, navigationTypes: names, supportedZones: names,
  }),
  physicalParameters: section({
    length: number, width: number, minimumHeight: number, maximumHeight: number,
    minimumSpeed: number, maximumSpeed: number, maximumAngularSpeed: number,
    maximumAcceleration: number, maximumDeceleration: number,
  }),
  mobileRobotGeometry: section({
    envelopes2d: list(section({ envelope2dId: text, vertices: list(vertex), description: text })),
  }),
  loadSpecification: section({
    loadPositions: names,
    loadSets: list(section({
      setName: text, loadType: text, loadPositions: names, maximumWeight: number,
      pickTime: number, dropTime: number,
      loadDimensions: section({ length: number, width: number, height: number }),
    })),
  }),
  mobileRobotConfiguration: section({
    versions: list(section({ key: text, value: text })),
    batteryCharging: section({
      criticalLowChargingLevel: percent, minimumDesiredChargingLevel: percent, maximumDesiredChargingLevel: percent,
      minimumChargingTime: z.number().int().min(0).max(0xffffffff).catch(null),
    }),
  }),
  protocolFeatures: section({
    mobileRobotActions: list(section({
      actionType: text, actionDescription: text, actionScopes: names, actionResult: text,
      blockingTypes: names, pauseAllowed: flag, cancelAllowed: flag,
      actionParameters: list(section({ key: text, valueDataType: text, isOptional: flag, description: text })),
    })),
  }),
}).refine(data => data.version || data.manufacturer || data.serialNumber ||
  Object.values(data).some(part => part && Object.keys(part).length > 0), 'Unrecognized factsheet')
