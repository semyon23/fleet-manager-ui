import { describe, expect, it } from 'vitest'
import { defaultLayers } from '../../src/lib/mapLayers'
import { profiles, readMapProfile } from '../../src/lib/mapProfiles'

describe('Live Map display profiles', () => {
  it('uses the existing defaults until a profile is selected', () => {
    expect(readMapProfile(null).profile).toBe('Operator')
    expect(profiles.Operator).toEqual(defaultLayers)
    expect(profiles.Operator.sharedRoutes).toBe(false)
    expect(profiles.Traffic).toMatchObject({ sharedRoutes: true, roads: true, zones: true, routeMode: 'all' })
    expect(profiles.Stations).toMatchObject({ equipment: true, storage: true, interactions: true, routes: false })
    expect(profiles.Monitoring).toMatchObject({ grid: false, planned: false, missions: false, robotLabels: true })
  })

  it('preserves legacy flat preferences including the old combined path toggle', () => {
    const saved = { robotPath: false, zoneOpacity: 0, routeMode: 'selected', storage: false }
    expect(readMapProfile(saved)).toEqual({
      profile: 'Custom', custom: { ...defaultLayers, ...saved, intermediate: false },
    })
    expect(readMapProfile({ ...saved, intermediate: true }).custom.intermediate).toBe(true)
  })

  it('keeps the custom snapshot independent of the active preset', () => {
    const saved = { ...profiles.Traffic, profile: 'Traffic', custom: { zones: false, grid: true } }
    const { profile, custom } = readMapProfile(saved)
    expect(profile).toBe('Traffic')
    expect(custom).toMatchObject({ zones: false, grid: true, sharedRoutes: false })
    expect(profiles.Traffic.zones).toBe(true)
  })

  it('ignores malformed fields and bounds opacity', () => {
    const bad = { profile: 'constructor', robotLabels: 'false', routeMode: 'none', zoneOpacity: 99 }
    expect(readMapProfile(bad)).toEqual({ profile: 'Custom', custom: { ...defaultLayers, zoneOpacity: 60 } })
    expect(readMapProfile([]).profile).toBe('Operator')
  })
})
