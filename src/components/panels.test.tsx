import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_PROGRESS_TICK_LIMIT, STARTER_DWARVES } from '../game/content'
import { EMPTY_EVENTS } from '../game/events'
import { getUpgradeCost, UPGRADE_MAX_LEVELS } from '../game/progression'
import { getDiscoveredRelics } from '../game/relics'
import { createInitialSimulation, useGameStore } from '../game/state'
import ControlBar from './ControlBar'
import Hud from './Hud'
import Inspector from './Inspector'
import SettingsModal from './SettingsModal'
import SoundController from './SoundController'
import type { SoundEngine } from './soundEngine'
import {
  DEFAULT_SOUND_VOLUME,
  SOUND_STORAGE_KEY,
  useSoundStore,
} from './soundPreferences'

describe('live UI panel components', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    window.localStorage.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useGameStore.setState({
      simulation: createInitialSimulation('panel-test-seed'),
      lastEvents: EMPTY_EVENTS,
      paused: false,
      speed: 1,
      dynamicCameraEnabled: true,
      saveStatus: 'SAVED',
      saveError: null,
      offlineSummary: null,
    })
    useSoundStore.setState({
      soundEnabled: false,
      soundVolume: DEFAULT_SOUND_VOLUME,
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

  it('groups minerals separately and hides zero-count spoils until expanded (#74, #144)', () => {
    act(() => {
      root?.render(<Hud />)
    })

    const minerals = container?.querySelector(
      '[aria-label="Minerals"]',
    ) as HTMLElement
    const materials = container?.querySelector(
      '[aria-label="Materials"]',
    ) as HTMLElement
    const toggleBtn = container?.querySelector(
      '.inventory-toggle-btn',
    ) as HTMLButtonElement
    expect(minerals).not.toBeNull()
    expect(materials).not.toBeNull()
    expect(toggleBtn).not.toBeNull()
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')
    expect(toggleBtn.textContent).toBe('+11 empty')

    const labels = (group: HTMLElement) =>
      Array.from(group.querySelectorAll('.inventory-item')).map(
        (item) => item.querySelector('.inventory-name')?.textContent,
      )
    expect(labels(minerals)).toEqual(['Coal', 'Iron', 'Crystal', 'Relic'])
    expect(labels(materials)).toEqual(['Stone'])
    expect(labels(materials)).not.toContain('Coal')

    act(() => {
      toggleBtn.click()
    })

    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')
    expect(toggleBtn.textContent).toBe('Hide empty')
    expect(labels(materials)).toHaveLength(12)
    expect(labels(materials)).toContain('Mushroom cap')
    expect(labels(materials)).not.toContain('Coal')

    act(() => {
      toggleBtn.click()
    })

    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')
    expect(labels(materials)).toEqual(['Stone'])
  })

  it('always pins Stone and reveals non-zero spoils automatically (#144)', () => {
    const base = useGameStore.getState().simulation

    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          inventory: {
            ...base.inventory,
            stone: 0,
            dirt: 5,
          },
        },
      })
      root?.render(<Hud />)
    })

    const materials = container?.querySelector(
      '[aria-label="Materials"]',
    ) as HTMLElement
    const items = Array.from(materials.querySelectorAll('.inventory-item'))
    const names = items.map(
      (item) => item.querySelector('.inventory-name')?.textContent,
    )
    expect(names).toEqual(['Stone', 'Dirt'])
    expect(items[0]?.classList.contains('is-empty')).toBe(true)
    expect(items[1]?.classList.contains('is-empty')).toBe(false)

    const toggleBtn = container?.querySelector(
      '.inventory-toggle-btn',
    ) as HTMLButtonElement
    expect(toggleBtn.textContent).toBe('+10 empty')

    // When every common spoil is stocked, no toggle button is needed.
    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          inventory: {
            ...base.inventory,
            grass: 1,
            dirt: 1,
            sand: 1,
            sandstone: 1,
            'red-stone': 1,
            snow: 1,
            'packed-soil': 1,
            ice: 1,
            mushroom: 1,
            loam: 1,
            clay: 1,
            stone: 1,
          },
        },
      })
    })

    expect(container?.querySelector('.inventory-toggle-btn')).toBeNull()
    expect(
      container?.querySelectorAll('[aria-label="Materials"] .inventory-item'),
    ).toHaveLength(12)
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
    expect(container?.textContent).toContain('THROUGHPUT')
    expect(container?.textContent).toContain('STORAGE')
    expect(container?.textContent).toContain('DIRECTIVE')
    expect(container?.textContent).toContain('PRESTIGE')
    expect(container?.textContent).toContain('PERMANENT UPGRADES')
    expect(container?.querySelector('svg.throughput-sparkline')).not.toBeNull()

    // Advance simulation tick to ensure re-renders remain stable
    act(() => {
      useGameStore.getState().tickSimulation()
    })

    expect(container?.textContent).toContain('EXCAVATION')
  })

  it('allows switching between Colony, Logistics, and Upgrades tabs in Inspector', () => {
    act(() => {
      root?.render(<Inspector />)
    })

    const tabColony = container?.querySelector<HTMLButtonElement>('#tab-colony')
    const tabLogistics =
      container?.querySelector<HTMLButtonElement>('#tab-logistics')
    const tabUpgrades =
      container?.querySelector<HTMLButtonElement>('#tab-upgrades')
    const panelColony =
      container?.querySelector<HTMLDivElement>('#panel-colony')
    const panelLogistics =
      container?.querySelector<HTMLDivElement>('#panel-logistics')
    const panelUpgrades =
      container?.querySelector<HTMLDivElement>('#panel-upgrades')

    expect(tabColony).not.toBeNull()
    expect(tabLogistics).not.toBeNull()
    expect(tabUpgrades).not.toBeNull()
    expect(tabColony?.getAttribute('aria-selected')).toBe('true')
    expect(tabLogistics?.getAttribute('aria-selected')).toBe('false')
    expect(tabUpgrades?.getAttribute('aria-selected')).toBe('false')
    expect(panelColony?.hidden).toBe(false)
    expect(panelLogistics?.hidden).toBe(true)
    expect(panelUpgrades?.hidden).toBe(true)

    // Switch to Logistics tab
    act(() => {
      tabLogistics?.click()
    })

    expect(tabColony?.getAttribute('aria-selected')).toBe('false')
    expect(tabLogistics?.getAttribute('aria-selected')).toBe('true')
    expect(tabUpgrades?.getAttribute('aria-selected')).toBe('false')
    expect(panelColony?.hidden).toBe(true)
    expect(panelLogistics?.hidden).toBe(false)
    expect(panelUpgrades?.hidden).toBe(true)

    // Switch to Upgrades tab
    act(() => {
      tabUpgrades?.click()
    })

    expect(tabColony?.getAttribute('aria-selected')).toBe('false')
    expect(tabLogistics?.getAttribute('aria-selected')).toBe('false')
    expect(tabUpgrades?.getAttribute('aria-selected')).toBe('true')
    expect(panelColony?.hidden).toBe(true)
    expect(panelLogistics?.hidden).toBe(true)
    expect(panelUpgrades?.hidden).toBe(false)

    // Keyboard ArrowRight wraps from Upgrades back to Colony
    act(() => {
      tabUpgrades?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      )
    })

    expect(tabColony?.getAttribute('aria-selected')).toBe('true')
    expect(panelColony?.hidden).toBe(false)
    expect(panelLogistics?.hidden).toBe(true)
    expect(panelUpgrades?.hidden).toBe(true)
  })

  it('renders throughput sparkline and live rates in Colony tab', () => {
    const base = useGameStore.getState().simulation
    act(() => {
      root?.render(<Inspector />)
    })

    const panelColony =
      container?.querySelector<HTMLDivElement>('#panel-colony')
    expect(panelColony?.textContent).toContain('THROUGHPUT')
    expect(panelColony?.textContent).toContain('blocks cleared0/min')
    expect(panelColony?.textContent).toContain('net stone flow0/min')
    expect(panelColony?.textContent).toContain(
      'dwarf activity0% active · 100% idle',
    )

    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          tick: 60,
          totalCleared: 6,
          inventory: { ...base.inventory, stone: base.inventory.stone - 3 },
          dwarves: base.dwarves.map((dwarf, index) =>
            index < base.dwarves.length / 2
              ? { ...dwarf, task: { kind: 'dig', path: [], progress: 1 } }
              : dwarf,
          ),
        },
      })
    })

    expect(panelColony?.textContent).toContain('blocks cleared60/min')
    expect(panelColony?.textContent).toContain('net stone flow-30/min')
    expect(panelColony?.textContent).toContain('50% active · 50% idle')
    const sparkline = panelColony?.querySelector('svg.throughput-sparkline')
    expect(sparkline?.getAttribute('role')).toBe('img')
    expect(sparkline?.querySelector('polyline.sparkline-line')).not.toBeNull()
  })

  it('renders storage bars, friendly expansion text, and logistics controls on Logistics tab', () => {
    act(() => {
      root?.render(<Inspector />)
    })

    const tabLogistics =
      container?.querySelector<HTMLButtonElement>('#tab-logistics')
    const panelLogistics =
      container?.querySelector<HTMLDivElement>('#panel-logistics')

    // Initially no logistics automation is active and storage is not tight
    expect(tabLogistics?.querySelector('.tab-indicator')).toBeNull()

    act(() => {
      tabLogistics?.click()
    })

    expect(panelLogistics?.hidden).toBe(false)
    expect(panelLogistics?.textContent).toContain('Main stockpile')
    expect(panelLogistics?.textContent).toContain('Colony storage')
    expect(panelLogistics?.textContent).toContain('occupied')
    expect(panelLogistics?.textContent).toContain('reserved')
    expect(panelLogistics?.textContent).toContain('free')
    expect(
      panelLogistics?.querySelectorAll('[role="progressbar"]').length,
    ).toBe(2)

    const primaryExpansion = panelLogistics?.querySelector(
      '.expansion-status-list',
    )
    expect(primaryExpansion?.textContent).toContain('Overflow depot')
    expect(primaryExpansion?.textContent).toContain('Storage upgrade')
    expect(primaryExpansion?.textContent).toContain('Frontier outpost')
    expect(primaryExpansion?.textContent).toContain(
      'Storage still has plenty of room.',
    )

    // All 4 logistics controls are reachable and interactive on Logistics tab
    const shipmentSelect =
      panelLogistics?.querySelector<HTMLSelectElement>('#shipment-mode')
    const freightInput = panelLogistics?.querySelector<HTMLInputElement>(
      'input[name="depot-freight"]',
    )
    const workshopInput = panelLogistics?.querySelector<HTMLInputElement>(
      'input[name="spoil-workshop"]',
    )
    const secondCrewInput = panelLogistics?.querySelector<HTMLInputElement>(
      'input[name="second-mining-crew"]',
    )
    expect(shipmentSelect).not.toBeNull()
    expect(freightInput).not.toBeNull()
    expect(workshopInput).not.toBeNull()
    expect(secondCrewInput).not.toBeNull()

    act(() => {
      if (shipmentSelect) {
        shipmentSelect.value = 'spoil'
        shipmentSelect.dispatchEvent(new Event('change', { bubbles: true }))
      }
      freightInput?.click()
      workshopInput?.click()
      secondCrewInput?.click()
    })

    const state = useGameStore.getState().simulation
    expect(state.shipments?.mode).toBe('spoil')
    expect(state.freight?.enabled).toBe(true)
    expect(state.workshop?.enabled).toBe(true)
    expect(state.secondCrew).toBe(true)
    expect(tabLogistics?.querySelector('.tab-indicator')).not.toBeNull()
  })

  it('displays freight ready, backpressure, and disconnected states in Logistics tab', () => {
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

    const tabLogistics =
      container?.querySelector<HTMLButtonElement>('#tab-logistics')
    const panelLogistics =
      container?.querySelector<HTMLDivElement>('#panel-logistics')
    act(() => {
      tabLogistics?.click()
    })
    expect(panelLogistics?.hidden).toBe(false)
    expect(panelLogistics?.textContent).toContain('10 ready (max 12/batch)')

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
    expect(panelLogistics?.textContent).toContain(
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
    expect(panelLogistics?.textContent).toContain(
      'Route disconnected: waiting for a walking route to the main stockpile.',
    )
  })

  it('toggles opt-in audio from Hud and persists preference in localStorage', () => {
    act(() => {
      root?.render(<Hud />)
    })

    const audioBtn =
      container?.querySelector<HTMLButtonElement>('.audio-toggle-btn')
    expect(audioBtn).not.toBeNull()
    expect(audioBtn?.getAttribute('aria-label')).toBe('Unmute sound')
    expect(audioBtn?.getAttribute('aria-pressed')).toBe('false')
    expect(useSoundStore.getState().soundEnabled).toBe(false)

    act(() => {
      audioBtn?.click()
    })

    expect(useSoundStore.getState().soundEnabled).toBe(true)
    expect(audioBtn?.getAttribute('aria-label')).toBe('Mute sound')
    expect(audioBtn?.getAttribute('aria-pressed')).toBe('true')
    expect(
      JSON.parse(window.localStorage.getItem(SOUND_STORAGE_KEY) ?? '{}'),
    ).toEqual({
      enabled: true,
      volume: DEFAULT_SOUND_VOLUME,
    })

    act(() => {
      audioBtn?.click()
    })

    expect(useSoundStore.getState().soundEnabled).toBe(false)
    expect(audioBtn?.getAttribute('aria-label')).toBe('Unmute sound')
    expect(audioBtn?.getAttribute('aria-pressed')).toBe('false')
  })

  it('syncs SettingsModal audio toggle and volume slider with Hud and localStorage', () => {
    act(() => {
      root?.render(<Hud />)
    })

    const gearBtn = container?.querySelector<HTMLButtonElement>('.gear-btn')
    act(() => {
      gearBtn?.click()
    })

    expect(container?.textContent).toContain('AUDIO')
    const soundCheckbox = container?.querySelector<HTMLInputElement>(
      'input[name="sound-enabled"]',
    )
    const volumeSlider = container?.querySelector<HTMLInputElement>(
      'input[name="sound-volume"]',
    )
    expect(soundCheckbox?.checked).toBe(false)
    expect(volumeSlider?.value).toBe('60')

    act(() => {
      soundCheckbox?.click()
    })
    expect(useSoundStore.getState().soundEnabled).toBe(true)
    expect(
      container
        ?.querySelector<HTMLButtonElement>('.audio-toggle-btn')
        ?.getAttribute('aria-pressed'),
    ).toBe('true')

    act(() => {
      if (volumeSlider) {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )?.set
        setter?.call(volumeSlider, '35')
        volumeSlider.dispatchEvent(new Event('change', { bubbles: true }))
      }
    })
    expect(useSoundStore.getState().soundVolume).toBe(0.35)
    expect(container?.textContent).toContain('35%')
    expect(
      JSON.parse(window.localStorage.getItem(SOUND_STORAGE_KEY) ?? '{}'),
    ).toEqual({
      enabled: true,
      volume: 0.35,
    })
  })

  it('drives SoundController from lastEvents only when enabled and unpaused, and disposes on unmount', () => {
    let running = false
    const engine: SoundEngine = {
      isSupported: () => true,
      isRunning: () => running,
      unlock: vi.fn(() => {
        running = true
        return true
      }),
      setVolume: vi.fn(),
      playCues: vi.fn((cues) => cues.length),
      dispose: vi.fn(() => {
        running = false
      }),
    }

    act(() => {
      root?.render(<SoundController engine={engine} />)
    })

    const digEvents = [
      {
        type: 'dig-hit' as const,
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 4, y: 10 },
        block: 'stone' as const,
        progress: 1,
        duration: 3,
      },
    ]

    // Disabled by default -> silent.
    act(() => {
      useGameStore.setState({ lastEvents: digEvents })
    })
    expect(engine.playCues).not.toHaveBeenCalled()

    // Enabled + paused -> silent.
    act(() => {
      useSoundStore.getState().setSoundEnabled(true)
      useGameStore.setState({
        paused: true,
        lastEvents: [{ ...digEvents[0], tick: 2 }],
      })
    })
    expect(engine.playCues).not.toHaveBeenCalled()

    // Enabled + unpaused -> plays cues.
    act(() => {
      useGameStore.setState({
        paused: false,
        lastEvents: [{ ...digEvents[0], tick: 3 }],
      })
    })
    expect(engine.unlock).toHaveBeenCalled()
    expect(engine.playCues).toHaveBeenCalledTimes(1)

    // Unmount disposes the engine.
    act(() => {
      root?.unmount()
    })
    root = null
    expect(engine.dispose).toHaveBeenCalledTimes(1)
  })

  it('documents all keyboard shortcuts in SettingsModal', () => {
    act(() => {
      root?.render(<SettingsModal isOpen onClose={() => {}} />)
    })

    expect(container?.textContent).toContain('KEYBOARD SHORTCUTS')
    expect(container?.textContent).toContain('Space')
    expect(container?.textContent).toContain('Pause / resume simulation')
    expect(container?.textContent).toContain('1 / 2 / 3')
    expect(container?.textContent).toContain('Set speed to 1× / 2× / 4×')
    expect(container?.textContent).toContain('F')
    expect(container?.textContent).toContain('Fit world in view')
    expect(container?.textContent).toContain('R')
    expect(container?.textContent).toContain('Recenter on colony activity')
    expect(container?.textContent).toContain('+ / −')
    expect(container?.textContent).toContain('Zoom in / out')
    expect(container?.textContent).toContain('[ / ]')
    expect(container?.textContent).toContain('Cycle selected dwarf')
  })

  it('opens PrestigeSummaryModal on full clear, preserves run on cancel, and resets on confirm', () => {
    const base = useGameStore.getState().simulation
    act(() => {
      root?.render(<Inspector />)
    })

    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          tick: 650,
          totalCleared: 320,
          completed: true,
          discoveredRelics: 2,
          prestigeCurrency: 10,
        },
      })
    })

    // Switch to Upgrades tab
    const tabUpgrades =
      container?.querySelector<HTMLButtonElement>('#tab-upgrades')
    act(() => {
      tabUpgrades?.click()
    })

    const fullClearBtn = Array.from(
      container?.querySelectorAll<HTMLButtonElement>(
        '.prestige-actions button',
      ) ?? [],
    ).find((button) => button.textContent === 'full clear')
    expect(fullClearBtn).toBeDefined()
    expect(fullClearBtn?.disabled).toBe(false)

    fullClearBtn?.focus()
    expect(document.activeElement).toBe(fullClearBtn)

    // Clicking full clear opens the summary modal without immediately resetting the run
    act(() => {
      fullClearBtn?.click()
    })

    expect(useGameStore.getState().simulation.world.runNumber).toBe(1)
    const dialog =
      container?.querySelector<HTMLDialogElement>('.prestige-modal')
    expect(dialog).not.toBeNull()
    expect(dialog?.hasAttribute('open')).toBe(true)
    expect(dialog?.textContent).toContain('PRESTIGE RUN SUMMARY')
    expect(dialog?.textContent).toContain('Full Clear')
    expect(dialog?.textContent).toContain('RUN 01')
    expect(dialog?.textContent).toContain('panel-test-seed')
    expect(dialog?.textContent).toContain('1m 05s')
    expect(dialog?.textContent).toContain('320 (')
    expect(dialog?.textContent).toContain('peak blocks/min295/min')
    expect(dialog?.textContent).toContain('relics discovered2')
    // full-clear reward: 25 + floor(320 / 100) = 28 -> new total 10 + 28 = 38
    expect(dialog?.textContent).toContain('+28 ◈')
    expect(dialog?.textContent).toContain('38 ◈')
    const expectedRelics = getDiscoveredRelics('panel-test-seed', 1, 2)
    expect(dialog?.textContent).toContain('RELICS UNEARTHED')
    expect(dialog?.textContent).toContain(expectedRelics[0].name)
    expect(dialog?.textContent).toContain(expectedRelics[1].name)

    // Canceling closes the modal, keeps the run intact, and restores focus
    const cancelBtn = Array.from(
      dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [],
    ).find((button) => button.textContent === 'Cancel')
    expect(cancelBtn).toBeDefined()

    act(() => {
      cancelBtn?.click()
    })

    expect(dialog?.hasAttribute('open')).toBe(false)
    expect(useGameStore.getState().simulation.world.runNumber).toBe(1)
    expect(useGameStore.getState().simulation.prestigeCurrency).toBe(10)
    expect(document.activeElement).toBe(fullClearBtn)

    // Reopen and confirm prestige
    act(() => {
      fullClearBtn?.click()
    })
    expect(dialog?.hasAttribute('open')).toBe(true)

    const confirmBtn = Array.from(
      dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [],
    ).find((button) => button.textContent === 'Confirm Prestige')
    expect(confirmBtn).toBeDefined()

    act(() => {
      confirmBtn?.click()
    })

    expect(dialog?.hasAttribute('open')).toBe(false)
    const nextState = useGameStore.getState().simulation
    expect(nextState.world.runNumber).toBe(2)
    expect(nextState.tick).toBe(0)
    expect(nextState.totalCleared).toBe(0)
    expect(nextState.prestigeCurrency).toBe(38)
  })

  it('opens PrestigeSummaryModal for relic reset and dismisses cleanly on Escape or backdrop click', () => {
    const base = useGameStore.getState().simulation
    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          tick: 120,
          totalCleared: 50,
          completed: false,
          discoveredRelics: 1,
          prestigeCurrency: 5,
        },
      })
      root?.render(<Inspector />)
    })

    const tabUpgrades =
      container?.querySelector<HTMLButtonElement>('#tab-upgrades')
    act(() => {
      tabUpgrades?.click()
    })

    const relicResetBtn = Array.from(
      container?.querySelectorAll<HTMLButtonElement>(
        '.prestige-actions button',
      ) ?? [],
    ).find((button) => button.textContent === 'relic reset')
    expect(relicResetBtn).toBeDefined()
    expect(relicResetBtn?.disabled).toBe(false)

    act(() => {
      relicResetBtn?.click()
    })

    const dialog =
      container?.querySelector<HTMLDialogElement>('.prestige-modal')
    expect(dialog?.hasAttribute('open')).toBe(true)
    expect(dialog?.textContent).toContain('Relic Reset')
    expect(dialog?.textContent).toContain('12s')
    expect(dialog?.textContent).toContain('+15 ◈')
    expect(dialog?.textContent).toContain('20 ◈')

    // Escape closes without resetting
    act(() => {
      dialog?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(dialog?.hasAttribute('open')).toBe(false)
    expect(useGameStore.getState().simulation.world.runNumber).toBe(1)

    // Backdrop click closes without resetting
    act(() => {
      relicResetBtn?.click()
    })
    expect(dialog?.hasAttribute('open')).toBe(true)

    act(() => {
      dialog?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(dialog?.hasAttribute('open')).toBe(false)
    expect(useGameStore.getState().simulation.world.runNumber).toBe(1)

    // Confirming triggers relic reset
    act(() => {
      relicResetBtn?.click()
    })
    const confirmBtn = Array.from(
      dialog?.querySelectorAll<HTMLButtonElement>('button') ?? [],
    ).find((button) => button.textContent === 'Confirm Prestige')

    act(() => {
      confirmBtn?.click()
    })

    const nextState = useGameStore.getState().simulation
    expect(nextState.world.runNumber).toBe(2)
    expect(nextState.prestigeCurrency).toBe(20)
  })

  it('displays dynamic scaling upgrade costs, MAX cap state, and discovered relics in Inspector', () => {
    const base = useGameStore.getState().simulation
    act(() => {
      useGameStore.setState({
        simulation: {
          ...base,
          discoveredRelics: 2,
          prestigeCurrency: 100,
          upgrades: {
            ...base.upgrades,
            extraBunks: UPGRADE_MAX_LEVELS.extraBunks,
            toolPower: 2,
          },
        },
      })
      root?.render(<Inspector />)
    })

    const expectedRelics = getDiscoveredRelics('panel-test-seed', 1, 2)
    expect(container?.querySelector('#panel-colony')?.textContent).toContain(
      expectedRelics[0].name,
    )

    const tabUpgrades =
      container?.querySelector<HTMLButtonElement>('#tab-upgrades')
    act(() => {
      tabUpgrades?.click()
    })

    const upgradeRows = Array.from(
      container?.querySelectorAll<HTMLButtonElement>('.upgrade-row') ?? [],
    )
    const extraBunkRow = upgradeRows.find((row) =>
      row.textContent?.includes('Extra bunk'),
    )
    const toolPowerRow = upgradeRows.find((row) =>
      row.textContent?.includes('Stronger tools'),
    )

    expect(extraBunkRow?.disabled).toBe(true)
    expect(extraBunkRow?.textContent).toContain('MAX')
    expect(extraBunkRow?.textContent).toContain(
      `lv ${UPGRADE_MAX_LEVELS.extraBunks}/${UPGRADE_MAX_LEVELS.extraBunks}`,
    )

    const initialToolCost = getUpgradeCost('toolPower', 2)
    expect(toolPowerRow?.disabled).toBe(false)
    expect(toolPowerRow?.textContent).toContain(`${initialToolCost} ◈`)

    act(() => {
      toolPowerRow?.click()
    })

    const nextToolCost = getUpgradeCost('toolPower', 3)
    expect(useGameStore.getState().simulation.upgrades.toolPower).toBe(3)
    expect(toolPowerRow?.textContent).toContain(`${nextToolCost} ◈`)
  })

  it('renders a dismissible offline catch-up banner in Hud', () => {
    act(() => {
      useGameStore.setState({
        offlineSummary: {
          ticksSimulated: 300,
          blocksCleared: 42,
          relicsFound: 1,
          elapsedMs: 30_000,
        },
      })
      root?.render(<Hud />)
    })

    const banner = container?.querySelector('.offline-summary-banner')
    expect(banner).not.toBeNull()
    expect(banner?.textContent).toContain('While you were away:')
    expect(banner?.textContent).toContain('simulated 30s')
    expect(banner?.textContent).toContain('+42 blocks cleared')
    expect(banner?.textContent).toContain('+1 relic')

    const dismissBtn = container?.querySelector<HTMLButtonElement>(
      '.offline-summary-dismiss',
    )
    expect(dismissBtn).not.toBeNull()
    act(() => {
      dismissBtn?.click()
    })

    expect(useGameStore.getState().offlineSummary).toBeNull()
    expect(container?.querySelector('.offline-summary-banner')).toBeNull()
  })
})
