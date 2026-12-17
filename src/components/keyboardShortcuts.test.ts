import { afterEach, describe, expect, it } from 'vitest'
import {
  cycleDwarfSelection,
  hasOpenDialog,
  isEditableTarget,
  isInsideDialog,
  isSpaceActivatedTarget,
  KEYBOARD_SHORTCUTS,
  type KeyboardShortcutEvent,
  resolveKeyboardShortcut,
} from './keyboardShortcuts'

function makeKeyEvent(
  overrides: Partial<KeyboardShortcutEvent> = {},
): KeyboardShortcutEvent {
  return {
    key: '',
    code: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    repeat: false,
    defaultPrevented: false,
    target: document.body,
    ...overrides,
  }
}

describe('keyboardShortcuts', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('maps every documented shortcut key to its expected action', () => {
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: ' ', code: 'Space' })),
    ).toEqual({
      kind: 'toggle-pause',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: '1' }))).toEqual({
      kind: 'set-speed',
      speed: 1,
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: '2' }))).toEqual({
      kind: 'set-speed',
      speed: 2,
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: '3' }))).toEqual({
      kind: 'set-speed',
      speed: 4,
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: 'f' }))).toEqual({
      kind: 'camera',
      cameraKind: 'fit',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: 'F' }))).toEqual({
      kind: 'camera',
      cameraKind: 'fit',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: 'r' }))).toEqual({
      kind: 'camera',
      cameraKind: 'recenter',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: 'R' }))).toEqual({
      kind: 'camera',
      cameraKind: 'recenter',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: '+' }))).toEqual({
      kind: 'camera',
      cameraKind: 'zoom-in',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: '=' }))).toEqual({
      kind: 'camera',
      cameraKind: 'zoom-in',
    })
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'Add', code: 'NumpadAdd' })),
    ).toEqual({
      kind: 'camera',
      cameraKind: 'zoom-in',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: '-' }))).toEqual({
      kind: 'camera',
      cameraKind: 'zoom-out',
    })
    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: 'Subtract', code: 'NumpadSubtract' }),
      ),
    ).toEqual({
      kind: 'camera',
      cameraKind: 'zoom-out',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: '[' }))).toEqual({
      kind: 'cycle-dwarf',
      direction: 'prev',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: ']' }))).toEqual({
      kind: 'cycle-dwarf',
      direction: 'next',
    })
    expect(resolveKeyboardShortcut(makeKeyEvent({ key: 'x' }))).toBeNull()
  })

  it('ignores shortcuts when Ctrl, Meta, Alt, or defaultPrevented is set, or Space repeats', () => {
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'r', ctrlKey: true })),
    ).toBeNull()
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: '1', metaKey: true })),
    ).toBeNull()
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'f', altKey: true })),
    ).toBeNull()
    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: ' ', code: 'Space', defaultPrevented: true }),
      ),
    ).toBeNull()
    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: ' ', code: 'Space', repeat: true }),
      ),
    ).toBeNull()
  })

  it('ignores shortcuts when focus is inside input, textarea, select, or contenteditable', () => {
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    const select = document.createElement('select')
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    const editableChild = document.createElement('span')
    editable.appendChild(editableChild)
    const nonEditable = document.createElement('div')
    nonEditable.setAttribute('contenteditable', 'false')

    document.body.append(input, textarea, select, editable, nonEditable)

    for (const target of [input, textarea, select, editable, editableChild]) {
      expect(isEditableTarget(target)).toBe(true)
      expect(
        resolveKeyboardShortcut(makeKeyEvent({ key: '1', target })),
      ).toBeNull()
      expect(
        resolveKeyboardShortcut(
          makeKeyEvent({ key: ' ', code: 'Space', target }),
        ),
      ).toBeNull()
    }

    // Falls back to document.activeElement when event.target is window/non-Element
    input.focus()
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'f', target: window })),
    ).toBeNull()

    expect(isEditableTarget(nonEditable)).toBe(false)
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'f', target: nonEditable })),
    ).toEqual({ kind: 'camera', cameraKind: 'fit' })
  })

  it('ignores shortcuts when a dialog modal is open or target is inside a dialog', () => {
    const dialog = document.createElement('dialog')
    const button = document.createElement('button')
    dialog.appendChild(button)
    document.body.appendChild(dialog)

    expect(hasOpenDialog(document)).toBe(false)
    expect(isInsideDialog(button)).toBe(true)
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'f', target: button })),
    ).toBeNull()

    dialog.setAttribute('open', '')
    expect(hasOpenDialog(document)).toBe(true)
    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: ' ', code: 'Space', target: document.body }),
      ),
    ).toBeNull()
    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: '2', target: document.body }),
      ),
    ).toBeNull()
  })

  it('ignores Space when a button or tab is focused, while still allowing other shortcuts', () => {
    const button = document.createElement('button')
    const tab = document.createElement('div')
    tab.setAttribute('role', 'tab')
    const canvas = document.createElement('canvas')
    document.body.append(button, tab, canvas)

    expect(isSpaceActivatedTarget(button)).toBe(true)
    expect(isSpaceActivatedTarget(tab)).toBe(true)
    expect(isSpaceActivatedTarget(canvas)).toBe(false)

    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: ' ', code: 'Space', target: button }),
      ),
    ).toBeNull()
    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: ' ', code: 'Space', target: tab }),
      ),
    ).toBeNull()
    expect(
      resolveKeyboardShortcut(
        makeKeyEvent({ key: ' ', code: 'Space', target: canvas }),
      ),
    ).toEqual({ kind: 'toggle-pause' })

    // Non-Space shortcuts still work when a button is focused
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: 'f', target: button })),
    ).toEqual({ kind: 'camera', cameraKind: 'fit' })
    expect(
      resolveKeyboardShortcut(makeKeyEvent({ key: ']', target: button })),
    ).toEqual({ kind: 'cycle-dwarf', direction: 'next' })
  })

  it('cycles dwarf selection forward and backward with wrap-around and handles zero dwarves', () => {
    expect(cycleDwarfSelection([], null, 'next')).toBeNull()
    expect(cycleDwarfSelection([], 'dwarf-1', 'prev')).toBeNull()

    const oneDwarf = [{ id: 'dwarf-1' }]
    expect(cycleDwarfSelection(oneDwarf, null, 'next')).toBe('dwarf-1')
    expect(cycleDwarfSelection(oneDwarf, null, 'prev')).toBe('dwarf-1')
    expect(cycleDwarfSelection(oneDwarf, 'dwarf-1', 'next')).toBe('dwarf-1')
    expect(cycleDwarfSelection(oneDwarf, 'dwarf-1', 'prev')).toBe('dwarf-1')

    const dwarves = [{ id: 'dwarf-1' }, { id: 'dwarf-2' }, { id: 'dwarf-3' }]
    expect(cycleDwarfSelection(dwarves, null, 'next')).toBe('dwarf-1')
    expect(cycleDwarfSelection(dwarves, null, 'prev')).toBe('dwarf-3')
    expect(cycleDwarfSelection(dwarves, 'dwarf-1', 'next')).toBe('dwarf-2')
    expect(cycleDwarfSelection(dwarves, 'dwarf-3', 'next')).toBe('dwarf-1')
    expect(cycleDwarfSelection(dwarves, 'dwarf-1', 'prev')).toBe('dwarf-3')
    expect(cycleDwarfSelection(dwarves, 'dwarf-3', 'prev')).toBe('dwarf-2')
    expect(cycleDwarfSelection(dwarves, 'missing', 'next')).toBe('dwarf-1')
    expect(cycleDwarfSelection(dwarves, 'missing', 'prev')).toBe('dwarf-3')
  })

  it('documents all shortcut groups in KEYBOARD_SHORTCUTS', () => {
    const keys = KEYBOARD_SHORTCUTS.map((entry) => entry.keys)
    expect(keys).toEqual(['Space', '1 / 2 / 3', 'F', 'R', '+ / −', '[ / ]'])
  })
})
