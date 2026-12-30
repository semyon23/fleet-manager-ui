import { it, expect } from 'vitest'
import { editorShortcut } from '../../src/lib/editor/shortcuts'

it('cancels the innermost active tool before clearing selection', () => {
  const escape = { key: 'Escape' }
  expect(editorShortcut(escape, { context: {}, edit: true })).toBe('closeMenu')
  expect(editorShortcut(escape, { edit: true })).toBe('cancelEdit')
  expect(editorShortcut(escape, { path: true })).toBe('finishPath')
  expect(editorShortcut(escape, {})).toBe('reset')
})

it('preserves the form, selection and native editing shortcuts while typing', () => {
  const target = { tagName: 'INPUT' }
  expect(editorShortcut({ key: 'Delete', target }, {})).toBeUndefined()
  expect(editorShortcut({ ctrlKey: true, key: 'z', target }, {})).toBeUndefined()
  expect(editorShortcut({ key: 'Enter', target }, { edit: true })).toBe('applyEdit')
  expect(editorShortcut({ key: 'Enter', target: { tagName: 'BUTTON' } }, { edit: true })).toBeUndefined()
  expect(editorShortcut({ key: 'Backspace' }, { zone: true })).toBe('removeVertex')
})

it('distinguishes the curve tool from copy and the zone tool from undo', () => {
  expect(editorShortcut({ key: 'c' }, {})).toEqual({ tool: 'smooth' })
  expect(editorShortcut({ key: 'c', ctrlKey: true }, {})).toBe('copy')
  expect(editorShortcut({ key: 'z' }, {})).toEqual({ tool: 'zone' })
  expect(editorShortcut({ key: 'Z', shiftKey: true, metaKey: true }, {})).toBe('redo')
})
