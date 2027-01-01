export function applicationFor(map, activeVersion = map.version) {
  const revision = activeVersion + 10
  return {
    mapId: map.id, mapInstanceId: map.mapInstanceId, savedVersion: map.version,
    activeVersion, activeRevision: revision, applicationStatus: activeVersion === map.version ? 'ACTIVE' : 'PENDING',
    inputsAvailable: true, network: { version: activeVersion, revision },
    validation: { version: map.version, status: 'PASSED', issues: [] },
    supportedRules: {
      compassNode: [1], compassStation: [1], compassRequirements: [1], zoneTypes: ['BLOCKED', 'SPEED_LIMIT'],
      actions: 'ACTION_TYPE_ONLY', manualSections: false,
    },
    robotConfirmationSupported: false,
  }
}
