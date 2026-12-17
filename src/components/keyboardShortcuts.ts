import type { SimulationSpeed } from '../game/state'
import type { DwarfState } from '../game/types'

export type CameraShortcutKind = 'fit' | 'recenter' | 'zoom-in' | 'zoom-out'
export type DwarfCycleDirection = 'prev' | 'next'

export type KeyboardShortcutAction =
  | { kind: 'toggle-pause' }
  | { kind: 'set-speed'; speed: SimulationSpeed }
  | { kind: 'camera'; cameraKind: CameraShortcutKind }
  | { kind: 'cycle-dwarf'; direction: DwarfCycleDirection }

export type ShortcutDescriptor = {
  keys: string
  description: string
}

export const KEYBOARD_SHORTCUTS: readonly ShortcutDescriptor[] = [
  { keys: 'Space', description: 'Pause / resume simulation' },
  { keys: '1 / 2 / 3', description: 'Set speed to 1× / 2× / 4×' },
  { keys: 'F', description: 'Fit world in view' },
  { keys: 'R', description: 'Recenter on colony activity' },
  { keys: '+ / −', description: 'Zoom in / out' },
  { keys: '[ / ]', description: 'Cycle selected dwarf' },
]

export type KeyboardShortcutEvent = Pick<
  KeyboardEvent,
  | 'key'
  | 'code'
  | 'ctrlKey'
  | 'metaKey'
  | 'altKey'
  | 'repeat'
  | 'defaultPrevented'
  | 'target'
>

export type KeyboardShortcutContext = {
  target?: EventTarget | null
  activeElement?: Element | null
  hasOpenDialog?: boolean
}

const SPACE_ACTIVATED_SELECTOR =
  'button, a[href], summary, [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"], [role="radio"]'

/**
 * Returns true when `target` is inside a text input, select, textarea, or
 * contenteditable region where keyboard shortcuts must not intercept typing.
 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('input, textarea, select')) return true
  if (target instanceof HTMLElement && target.isContentEditable) return true
  const editableAncestor = target.closest('[contenteditable]')
  if (editableAncestor) {
    const value = editableAncestor.getAttribute('contenteditable')
    return value === '' || value === 'true' || value === 'plaintext-only'
  }
  return false
}

/**
 * Returns true when `target` resides inside a `<dialog>` element.
 */
export function isInsideDialog(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest('dialog') !== null
}

/**
 * Returns true when any `<dialog open>` modal is currently open in `root`.
 */
export function hasOpenDialog(
  root: Pick<Document, 'querySelector'> | null | undefined,
): boolean {
  return Boolean(root?.querySelector('dialog[open]'))
}

/**
 * Returns true when Space should activate the focused control (e.g. a button
 * or tab) rather than toggling global simulation pause.
 */
export function isSpaceActivatedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  return target.closest(SPACE_ACTIVATED_SELECTOR) !== null
}

/**
 * Maps a `keydown` event to a global simulation/camera/dwarf shortcut action,
 * or `null` when guarded (modifiers, editable focus, open modal, or Space on a
 * button/tab control).
 */
export function resolveKeyboardShortcut(
  event: KeyboardShortcutEvent,
  context: KeyboardShortcutContext = {},
): KeyboardShortcutAction | null {
  if (event.defaultPrevented) return null
  if (event.ctrlKey || event.metaKey || event.altKey) return null

  const rawTarget = context.target !== undefined ? context.target : event.target
  const activeElement =
    context.activeElement !== undefined
      ? context.activeElement
      : typeof document !== 'undefined'
        ? document.activeElement
        : null
  const effectiveTarget =
    rawTarget instanceof Element ? rawTarget : activeElement
  const dialogOpen =
    context.hasOpenDialog ??
    (typeof document !== 'undefined' ? hasOpenDialog(document) : false)

  if (dialogOpen || isInsideDialog(effectiveTarget)) return null
  if (isEditableTarget(effectiveTarget)) return null

  if (event.key === ' ' || event.code === 'Space') {
    if (event.repeat) return null
    if (isSpaceActivatedTarget(effectiveTarget)) return null
    return { kind: 'toggle-pause' }
  }

  switch (event.key) {
    case '1':
      return { kind: 'set-speed', speed: 1 }
    case '2':
      return { kind: 'set-speed', speed: 2 }
    case '3':
      return { kind: 'set-speed', speed: 4 }
    case 'f':
    case 'F':
      return { kind: 'camera', cameraKind: 'fit' }
    case 'r':
    case 'R':
      return { kind: 'camera', cameraKind: 'recenter' }
    case '+':
    case '=':
      return { kind: 'camera', cameraKind: 'zoom-in' }
    case '-':
      return { kind: 'camera', cameraKind: 'zoom-out' }
    case '[':
      return { kind: 'cycle-dwarf', direction: 'prev' }
    case ']':
      return { kind: 'cycle-dwarf', direction: 'next' }
    default:
      break
  }

  if (event.code === 'NumpadAdd') {
    return { kind: 'camera', cameraKind: 'zoom-in' }
  }
  if (event.code === 'NumpadSubtract') {
    return { kind: 'camera', cameraKind: 'zoom-out' }
  }

  return null
}

/**
 * Cycles through `dwarves` forward (`next`) or backward (`prev`) with wrap-around.
 * Returns `null` when there are no dwarves.
 */
export function cycleDwarfSelection(
  dwarves: readonly Pick<DwarfState, 'id'>[],
  selectedDwarfId: string | null,
  direction: DwarfCycleDirection,
): string | null {
  if (dwarves.length === 0) return null
  const currentIndex = selectedDwarfId
    ? dwarves.findIndex((dwarf) => dwarf.id === selectedDwarfId)
    : -1
  if (currentIndex < 0) {
    return direction === 'next' ? dwarves[0].id : dwarves[dwarves.length - 1].id
  }
  const offset = direction === 'next' ? 1 : -1
  const nextIndex = (currentIndex + offset + dwarves.length) % dwarves.length
  return dwarves[nextIndex].id
}
