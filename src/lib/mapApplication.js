export function matchesMapApplication(map, application) {
  return !!map && !!application && application.mapId === map.id &&
    application.mapInstanceId === map.mapInstanceId && application.savedVersion === map.version
}

export function networkForMap(map, application) {
  if (!matchesMapApplication(map, application) || application.applicationStatus !== 'ACTIVE' ||
      application.activeVersion !== map.version || application.network?.version !== map.version ||
      application.network.revision !== application.activeRevision) return null
  return application.network
}

export function applicationLabel(state) {
  if (state.status === 'legacy') return 'Map application unverified'
  if (state.status === 'checking') return 'Checking map application…'
  if (state.status === 'conflict') return 'Control map version changed'
  if (state.status === 'unavailable') return 'Map application unavailable'
  const app = state.data
  return app ? ['Map ' + app.applicationStatus.toLowerCase(), 'Saved v' + app.savedVersion,
    app.activeVersion != null ? 'Active v' + app.activeVersion : 'No active version'].join(' · ') : ''
}

const kinds = { WAYPOINT: 'node', NODE: 'node', EDGE: 'edge', STATION: 'station', ZONE: 'zone' }
export function mapServerIssues(issues) {
  if (!Array.isArray(issues)) return []
  return issues.filter(issue => typeof issue?.code === 'string').map(issue => ({
    kind: kinds[issue.objectType], id: issue.objectId, error: issue.severity === 'ERROR',
    approachId: issue.approachId,
    message: [issue.objectId, issue.field, issue.code, issue.approachId || issue.relatedId].filter(Boolean).join(' · '),
  }))
}

export function unsupportedMapRules(map, rules) {
  if (!rules) return []
  const zones = (map.zones || []).filter(z => !rules.zoneTypes.includes(z.type)).map(z => z.id + ' (' + z.type + ')')
  const issues = zones.length ? ['Unsupported zones · ' + zones.join(', ')] : []
  if (!rules.manualSections && (map.sections?.length || map.trafficSections?.length)) issues.push('Manual sections are unsupported.')
  return issues
}
