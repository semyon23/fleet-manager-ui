const tools = {
  p: 'route', j: 'junction', c: 'smooth', v: 'select', z: 'zone', r: 'zone-rect',
  n: 'node', b: 'batch-points', l: 'batch-lines', e: 'edge', w: 'road', a: 'arc',
  s: 'station', o: 'set-origin', k: 'background', i: 'array', d: 'measure',
}

function cancel(state) {
  if (state.context) return 'closeMenu'
  if (state.zoneOperation) return 'cancelZone'
  if (state.station) return 'cancelStation'
  if (state.edit) return 'cancelEdit'
  if (state.exact) return 'cancelExact'
  if (['route', 'smooth', 'junction'].includes(state.tool)) return 'selectTool'
  if (state.approach) return 'cancelApproach'
  if (state.path) return 'finishPath'
  return 'reset'
}

function confirm(state) {
  if (state.roadZone) return 'applyRoadZone'
  if (state.station) return 'applyStation'
  if (state.edit) return 'applyEdit'
  if (state.exact) return 'placeExact'
  if (['smooth', 'junction'].includes(state.tool)) return 'applyRoad'
  if (state.zone) return 'finishZone'
  if (state.path) return 'finishPath'
}

// Form controls own their text editing and native button shortcuts.
export function editorShortcut(event, state) {
  const { key, ctrlKey, metaKey, altKey, shiftKey, target } = event
  const tag = target?.tagName
  if (event.isComposing || target?.isContentEditable || tag === 'TEXTAREA') return
  if (key === 'Escape') return cancel(state)
  if (key === 'Enter' && tag !== 'BUTTON' && tag !== 'SELECT') return confirm(state)
  if (state.station || tag === 'SELECT' || tag === 'INPUT' || altKey) return
  if (ctrlKey || metaKey) {
    return { z: shiftKey ? 'redo' : 'undo', y: 'redo', c: 'copy', v: 'paste' }[key.toLowerCase()]
  }
  if (key === 'Backspace' && state.zone) return 'removeVertex'
  if (key === 'Backspace' || key === 'Delete') return state.edit ? 'ignore' : 'delete'
  if (key === 'm') return 'box'
  if (key === '?') return 'help'
  if (Object.hasOwn(tools, key)) return { tool: tools[key] }
}

export const SHORTCUTS = [
  { keys: 'P', desc: 'Route Check · pick A and B, then add intermediate stops as needed' },
  { keys: 'J', desc: 'Intersection · pick a center and confirm with Enter' },
  { keys: 'C', desc: 'Smooth road · drag or click two ends, then Enter to apply' },
  { keys: 'I / D', desc: 'Array of points / measure distance' },
  { keys: 'V', desc: 'Roam / Select — pan by drag, click node to select' },
  { keys: 'N', desc: 'Node — single point' },
  { keys: 'B', desc: 'Batch Points — chain of standalone points' },
  { keys: 'L', desc: 'Batch Lines — polyline (point + edge to previous)' },
  { keys: 'W', desc: 'Road — click points; near-right angles snap to 90° and round to R. Shift — 15° steps. Connect crossings joins intersecting roads.' },
  { keys: 'A', desc: 'Arc / turn up to 90° — Radius set: turn of that radius, angle in 15° steps (Shift — any); Radius empty: the click sets the turn' },
  { keys: 'Esc / Enter', desc: 'Finish the road' },
  { keys: 'E', desc: 'Edge — connect two existing nodes' },
  { keys: 'S', desc: 'Station' },
  { keys: 'Z', desc: 'Zone — click corners; click the first corner, double-click or Enter to finish' },
  { keys: 'R', desc: 'Rectangle zone — two opposite corners' },
  { keys: 'Backspace', desc: 'While drawing a zone — remove the last corner' },
  { keys: 'M', desc: 'Box select — rectangle-select nodes' },
  { keys: 'O', desc: 'Set Origin — click sets world (0, 0)' },
  { keys: 'K', desc: 'SLAM Map · paint, clean, resize and calibrate' },
  { keys: 'Del', desc: 'Delete selection' },
  { keys: 'Esc', desc: 'Clear selection / cancel draft edge or zone' },
  { keys: 'Ctrl+Z', desc: 'Undo' },
  { keys: 'Ctrl+Y or Ctrl+Shift+Z', desc: 'Redo' },
  { keys: 'Ctrl+C', desc: 'Copy selected nodes' },
  { keys: 'Ctrl+V', desc: 'Paste with offset' },
  { keys: '?', desc: 'This help' },
]
