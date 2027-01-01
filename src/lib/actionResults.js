// Map actions can appear between mission actions. Without an explicit ID,
// require a unique type in both lists. Leave ambiguous reports visible.
export function actionResults(actions, reported, mission) {
  const matched = new Set()
  const legacy = mission?.missionRevision == null
  const results = actions.map(action => {
    const matches = item => item.actionType === action.actionType &&
      (action.actionId ? action.actionId === item.actionId : legacy)
    if (actions.filter(matches).length !== 1) return null
    const candidates = reported.filter(matches)
    if (candidates.length !== 1) return null
    matched.add(candidates[0])
    return candidates[0]
  })
  return { results, additional: reported.filter(item => !matched.has(item)) }
}
