import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_PROGRESS_TICK_LIMIT, STARTER_DWARVES } from '../game/content'
import { createInitialSimulation, useGameStore } from '../game/state'
import ControlBar from './ControlBar'
import Hud from './Hud'
import Inspector from './Inspector'
import SettingsModal from './SettingsModal'

describe('live UI panel components', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useGameStore.setState({
      simulation: createInitialSimulation('panel-test-seed'),
      paused: false,
      speed: 1,
      dynamicCameraEnabled: true,
      saveStatus: 'SAVED',
      saveError: null,
    })
  })

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    if (container?.parentNode) {
      container.parentNode.removeChild(container)
      container = null
    }
  })

  it('renders Hud stably without infinite snapshot loops', () => {
    expect(() => {
      act(() => {
        root?.render(<Hud />)
      })
    }).not.toThrow()

    expect(container?.textContent).toContain('AUTONOMOUS EXCAVATION / RUN 01')
    expect(container?.textContent).toContain('PIXEL DWARVES')
    expect(container?.textContent).toContain('panel-test-seed')
    expect(container?.textContent).toContain('tick 0')
    expect(container?.textContent).toContain('BOOTSTRAP SAFETY')
    expect(container?.textContent).toContain('GLOBAL INVENTORY')

    // Advance simulation tick to ensure re-renders remain stable
    act(() => {
      useGameStore.getState().tickSimulation()
    })

    expect(container?.textContent).toContain('tick 1')
  })

  it('groups minerals separately so they are never hidden (#74)', () => {
    act(() => {
      root?.render(<Hud />)
    })

    const minerals = container?.querySelector(
      '[aria-label="Minerals"]',
    ) as HTMLElement
    const materials = container?.querySelector(
      '[aria-label="Materials"]',
    ) as HTMLElement
    expect(minerals).not.toBeNull()
    expect(materials).not.toBeNull()

    const labels = (group: HTMLElement) =>
      Array.from(group.querySelectorAll('.inventory-item')).map(
        (item) => item.querySelector('.inventory-name')?.textContent,
      )
    expect(labels(minerals)).toEqual(['Coal', 'Iron', 'Crystal', 'Relic'])
    expect(labels(materials)).toHaveLength(12)
    expect(labels(materials)).toContain('Mushroom cap')
    expect(labels(materials)).not.toContain('Coal')
  })

  it('shows what each waiting dwarf needs and can locate it on the map', () => {
    const { simulation } = useGameStore.getState()
    const [stranded, waiting, moving] = simulation.dwarves
    const position = { x: 15, y: 28 }
    const locate = vi.fn()
    const haul = {
      kind: 'haul' as const,
      purpose: 'recovery' as const,
      recoveryReason: 'storage-route' as const,
      block: 'stone' as const,
      path: [],
      progress: 0,
    }
    const dwarves: typeof simulation.dwarves = [
      { ...stranded, movement: 'stranded' },
      {
        ...waiting,
        position,
        carrying: 'stone',
        task: haul,
        noProgressTicks: NO_PROGRESS_TICK_LIMIT,
      },
      {
        ...moving,
        carrying: 'stone',
        task: { ...haul, target: position, path: [position] },
        noProgressTicks: NO_PROGRESS_TICK_LIMIT,
      },
      {
        ...simulation.dwarves[3],
        carrying: 'stone',
        task: haul,
        noProgressTicks: 1,
      },
    ]

    act(() => {
      useGameStore.setState({ simulation: { ...simulation, dwarves } })
      root?.render(<Hud onLocateRecovery={locate} />)
    })
    const recovery = container?.querySelector(
      '[aria-label="Dwarves awaiting recovery"]',
    )
    expect(recovery?.textContent).toContain(
      'Dwarf 1 · Waiting for a safe way out',
    )
    expect(recovery?.textContent).toContain(
      'Dwarf 2 · Waiting for reachable storage',
    )
    expect(recovery?.textContent).not.toContain('Dwarf 3')
    expect(recovery?.textContent).not.toContain('Dwarf 4')

    act(() => {
      recovery?.querySelectorAll('button')[1]?.click()
    })
    expect(locate).toHaveBeenCalledWith(position)

    act(() => {
      useGameStore.setState({ simulation })
    })
    expect(
      container?.querySelector('[aria-label="Dwarves awaiting recovery"]'),
    ).toBeNull()
  })

  it('dims empty inventory entries but keeps stocked ones bright (#74)', () => {
    act(() => {
      root?.render(<Hud />)
    })

    const item = (name: string) =>
      Array.from(container?.querySelectorAll('.inventory-item') ?? []).find(
        (entry) => entry.querySelector('.inventory-name')?.textContent === name,
      )
    // A fresh run starts with stone in the stockpile and no relics.
    expect(item('Stone')?.classList.contains('is-empty')).toBe(false)
    expect(item('Relic')?.classList.contains('is-empty')).toBe(true)
  })

  it('renders a settings button in Hud that opens SettingsModal with camera controls', () => {
    expect(() => {
      act(() => {
        root?.render(<Hud dynamicCameraPaused />)
      })
    }).not.toThrow()

    const gearBtn = container?.querySelector<HTMLButtonElement>('.gear-btn')
    expect(gearBtn).toBeDefined()
    expect(gearBtn?.getAttribute('aria-label')).toBe('Open settings')

    const dialog =
      container?.querySelector<HTMLDialogElement>('.settings-modal')
    expect(dialog).toBeDefined()
    expect(dialog?.hasAttribute('open')).toBe(false)

    // Focus and click gear button to open settings
    gearBtn?.focus()
    expect(document.activeElement).toBe(gearBtn)

    act(() => {
      gearBtn?.click()
    })

    expect(dialog?.hasAttribute('open')).toBe(true)
    expect(container?.textContent).toContain('VIEWPORT & CAMERA')
    expect(container?.textContent).toContain('manual pause')
    expect(container?.textContent).toContain('panel-test-seed')
    expect(container?.textContent).toContain('DANGER ZONE')

    const dynamicInput = Array.from(
      container?.querySelectorAll<HTMLInputElement>('input') ?? [],
    ).find((input) =>
      input.parentElement?.textContent?.includes('DYNAMIC CAMERA'),
    )

    expect(dynamicInput).toBeDefined()
    expect(dynamicInput?.checked).toBe(true)

    act(() => {
      dynamicInput?.click()
    })
    expect(useGameStore.getState().dynamicCameraEnabled).toBe(false)

    // Escape dismisses modal and restores focus to invoking gear button
    act(() => {
      dialog?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(dialog?.hasAttribute('open')).toBe(false)
    expect(document.activeElement).toBe(gearBtn)
  })

  it('resets importing and shows an error when reading the import file fails', async () => {
    act(() => {
      root?.render(<SettingsModal isOpen onClose={() => {}} />)
    })
    const input = container?.querySelector<HTMLInputElement>(
      'input[name="import-save-file"]',
    )
    expect(input).not.toBeNull()
    const file = new File(['x'], 'save.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', {
      value: vi.fn().mockRejectedValue(new Error('read failed')),
    })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => {
      input?.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(useGameStore.getState().saveError).toContain('could not read')
    expect(useGameStore.getState().saveStatus).toBe('IMPORT FAILED')
    expect(container?.textContent).toContain('could not read the file')
    const importButton = Array.from(
      container?.querySelectorAll<HTMLButtonElement>('button') ?? [],
    ).find((button) => button.textContent?.includes('import'))
    expect(importButton?.textContent).toContain('import json')
    expect(importButton?.disabled).toBe(false)
  })

  it('rejects an oversized import file without reading it', async () => {
    act(() => {
      root?.render(<SettingsModal isOpen onClose={() => {}} />)
    })
    const input = container?.querySelector<HTMLInputElement>(
      'input[name="import-save-file"]',
    )
    const text = vi.fn().mockResolvedValue('{}')
    const file = new File(['x'], 'save.json', { type: 'application/json' })
    Object.defineProperty(file, 'text', { value: text })
    Object.defineProperty(file, 'size', { value: 6 * 1024 * 1024 })
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => {
      input?.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(text).not.toHaveBeenCalled()
    expect(useGameStore.getState().saveError).toContain('too large')
    expect(useGameStore.getState().saveStatus).toBe('IMPORT FAILED')
    expect(container?.textContent).toContain('import json')
  })

  it('renders streamlined ControlBar with time and policy controls', () => {
    expect(() => {
      act(() => {
        root?.render(<ControlBar />)
      })
    }).not.toThrow()

    expect(container?.textContent).toContain('TIME')
    expect(container?.textContent).toContain('WORK')
    expect(container?.textContent).toContain('BUILD')
    expect(container?.textContent).toContain('HAUL')
    expect(container?.textContent).toContain('PRIORITY')

    const speedButtons = Array.from(
      container?.querySelectorAll<HTMLButtonElement>('.control-button') ?? [],
    )
    const twoXBtn = speedButtons.find((btn) => btn.textContent?.includes('2×'))
    expect(twoXBtn).toBeDefined()

    act(() => {
      twoXBtn?.click()
    })
    expect(useGameStore.getState().speed).toBe(2)
  })

  it('renders Inspector stably without infinite snapshot loops', () => {
    expect(() => {
      act(() => {
        root?.render(<Inspector />)
      })
    }).not.toThrow()

    expect(container?.textContent).toContain('EXCAVATION')
    expect(container?.textContent).toContain('COLONY')
    expect(container?.textContent).toContain(`dwarves${STARTER_DWARVES}`)
    expect(container?.textContent).toContain('STORAGE LOGISTICS')
    expect(container?.textContent).toContain('DIRECTIVE')
    expect(container?.textContent).toContain('PRESTIGE')
    expect(container?.textContent).toContain('PERMANENT UPGRADES')

    // Advance simulation tick to ensure re-renders remain stable
    act(() => {
      useGameStore.getState().tickSimulation()
    })

    expect(container?.textContent).toContain('EXCAVATION')
  })

  it('allows switching between Colony and Upgrades tabs in Inspector', () => {
    act(() => {
      root?.render(<Inspector />)
    })

    const tabColony = container?.querySelector<HTMLButtonElement>('#tab-colony')
    const tabUpgrades =
      container?.querySelector<HTMLButtonElement>('#tab-upgrades')
    const panelColony =
      container?.querySelector<HTMLDivElement>('#panel-colony')
    const panelUpgrades =
      container?.querySelector<HTMLDivElement>('#panel-upgrades')

    expect(tabColony).toBeDefined()
    expect(tabUpgrades).toBeDefined()
    expect(tabColony?.getAttribute('aria-selected')).toBe('true')
    expect(tabUpgrades?.getAttribute('aria-selected')).toBe('false')
    expect(panelColony?.hidden).toBe(false)
    expect(panelUpgrades?.hidden).toBe(true)

    // Switch to Upgrades tab
    act(() => {
      tabUpgrades?.click()
    })

    expect(tabColony?.getAttribute('aria-selected')).toBe('false')
    expect(tabUpgrades?.getAttribute('aria-selected')).toBe('true')
    expect(panelColony?.hidden).toBe(true)
    expect(panelUpgrades?.hidden).toBe(false)

    // Switch back to Colony tab
    act(() => {
      tabColony?.click()
    })

    expect(tabColony?.getAttribute('aria-selected')).toBe('true')
    expect(panelColony?.hidden).toBe(false)
    expect(panelUpgrades?.hidden).toBe(true)
  })

  it('displays freight ready, backpressure, and disconnected states in Inspector', () => {
    const base = useGameStore.getState().simulation
    const stockpile = base.world.buildings[0]
    const depot = {
      id: 'depot-frontier-test',
      type: 'depot' as const,
      position: { x: stockpile.position.x + 2, y: stockpile.position.y },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed' as const,
      storage: { capacity: 60, inventory: { stone: 10 } },
    }
    const world = {
      ...base.world,
      buildings: [
        {
          ...stockpile,
          storage: { capacity: 120, inventory: { stone: 40 } },
        },
        depot,
      ],
    }

    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          tick: 5,
          freight: { enabled: true, moved: 4, depotId: depot.id },
          world,
        },
      })
      root?.render(<Inspector />)
    })
    expect(container?.textContent).toContain('10 ready (max 12/batch)')

    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          tick: 5,
          freight: { enabled: true, moved: 4, depotId: depot.id },
          world: {
            ...world,
            buildings: [
              {
                ...stockpile,
                storage: { capacity: 40, inventory: { stone: 40 } },
              },
              depot,
            ],
          },
        },
      })
      root?.render(<Inspector />)
    })
    expect(container?.textContent).toContain(
      'Backpressure: main stockpile full (0 free slots) · 10 queued at depot.',
    )

    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          tick: 5,
          freight: { enabled: true, moved: 4, depotId: 'missing-depot' },
          world,
        },
      })
      root?.render(<Inspector />)
    })
    expect(container?.textContent).toContain(
      'Route disconnected: waiting for a walking route to the main stockpile.',
    )
  })
})
