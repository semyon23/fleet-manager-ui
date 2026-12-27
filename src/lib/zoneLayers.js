export const zoneOptions = [
  ['zones','All zones'], ['blockedZones','Blocked areas'], ['speedZones','Speed limits'],
  ['directionZones','Direction restrictions'], ['releaseZones','Permission zones'],
  ['actionZones','Action zones'], ['otherZones','Other zones'], ['zoneNames','Zone names'],
]
export const defaultZoneLayers = { ...Object.fromEntries(zoneOptions.map(([key])=>[key,true])), zoneOpacity:16 }

const groups = {
  BLOCKED:'blockedZones', SPEED_LIMIT:'speedZones', DIRECTED:'directionZones',
  BIDIRECTED:'directionZones', RELEASE:'releaseZones', ACTION:'actionZones',
}
export const zoneLayer = type=>groups[type] || 'otherZones'
export const zoneVisible = (zone,layers)=>layers.zones && layers[zoneLayer(zone.type)]!==false

export const zoneIcons = {
  BLOCKED:'M3 17 17 3M3 10 10 3M10 17 17 10',
  SPEED_LIMIT:'M2 14a8 8 0 1 1 16 0M10 12l4-6M9 13h2',
  RELEASE:'M4 9H16V18H4ZM6 9V6a4 4 0 0 1 8 0v3M10 12v3',
  DIRECTED:'M2 10H18M13 5l5 5-5 5', BIDIRECTED:'M2 10H18M13 5l5 5-5 5M7 5l-5 5 5 5',
  PRIORITY:'M3 12l7-7 7 7M3 17l7-7 7 7', PENALTY:'M3 3l7 7 7-7M3 8l7 7 7-7',
  ACTION:'M11 2 4 11h5l-1 7 8-10h-6Z', LINE_GUIDED:'M5 2v16M15 2v16M10 2v4m0 3v3m0 3v3',
  COORDINATED_REPLANNING:'M3 17V9h14M13 5l4 4-4 4M3 5V2h8',
}
