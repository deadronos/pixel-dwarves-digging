import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STARTER_DWARVES } from './content'
import { EMPTY_EVENTS } from './events'
import { OFFLINE_MAX_CATCHUP_TICKS } from './progression'
import { serializeState } from './serialization'
import {
  createGameStore,
  createInitialSimulation,
  GAME_STORAGE_KEY,
} from './state'

beforeEach(() => {
  window.localStorage.clear()
})

describe('createGameStore', () => {
  it('starts a deterministic run with default policies', () => {
    const store = createGameStore('state-seed')
    const state = store.getState()

    expect(state.simulation.world.seed).toBe('state-seed')
    expect(state.simulation.policy.workPreference).toBe('nearest')
    expect(state.simulation.dwarves).toHaveLength(STARTER_DWARVES)
    expect(state.dynamicCameraEnabled).toBe(true)
  })

  it('toggles dynamic camera without changing simulation or save data', () => {
    const store = createGameStore('dynamic-camera-state-seed')
    const simulation = store.getState().simulation

    store.getState().setDynamicCameraEnabled(false)

    expect(store.getState().dynamicCameraEnabled).toBe(false)
    expect(store.getState().simulation).toBe(simulation)
    expect(JSON.stringify(store.getState().simulation)).not.toContain(
      'dynamicCamera',
    )
  })

  it('increments the run number for each manual new run', () => {
    const store = createGameStore('run-one')

    store.getState().newRun('run-two')
    expect(store.getState().simulation.world.runNumber).toBe(2)

    store.getState().newRun('run-three')
    expect(store.getState().simulation.world.runNumber).toBe(3)
  })

  it('starts with empty access planning state and no active task purpose', () => {
    const state = createGameStore('access-state-seed').getState().simulation

    expect(state.accessRequests).toEqual([])
    expect(state.worldRevision).toBe(0)
    expect(state.dwarves[0].task.purpose).toBeUndefined()
  })

  it('starts with bootstrap protection and a reserved emergency stone block', () => {
    const state = createGameStore('bootstrap-state-seed').getState().simulation
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )

    expect(state.safety).toEqual({
      phase: 'bootstrap',
      emergencyStone: 1,
      noProgressTicks: 0,
    })
    expect(state.inventory.stone).toBe(2)
    expect(stockpile?.storage?.inventory.stone).toBe(2)
  })

  it('advances only when unpaused', () => {
    const store = createGameStore('pause-test')
    store.getState().setPaused(true)
    store.getState().tickSimulation()
    expect(store.getState().simulation.tick).toBe(0)

    store.getState().setPaused(false)
    store.getState().tickSimulation()
    expect(store.getState().simulation.tick).toBe(1)
  })

  it.each([1, 2, 4] as const)(
    'advances %i ticks at the selected speed',
    (speed) => {
      const store = createGameStore('speed-test')
      store.getState().setPaused(false)
      store.getState().setSpeed(speed)
      store.getState().tickSimulation()

      expect(store.getState().simulation.tick).toBe(speed)
    },
  )

  it('updates a policy without replacing unrelated state', () => {
    const store = createGameStore('policy-test')
    const worldBefore = store.getState().simulation.world

    store.getState().setPolicy({ workPreference: 'ore-first' })

    expect(store.getState().simulation.policy.workPreference).toBe('ore-first')
    expect(store.getState().simulation.world).toBe(worldBefore)
  })

  it('updates construction policy without replacing the world', () => {
    const store = createGameStore('construction-policy-test')
    const worldBefore = store.getState().simulation.world

    store.getState().setConstructionPolicy('expand')

    expect(store.getState().simulation.constructionPolicy).toBe('expand')
    expect(store.getState().simulation.world).toBe(worldBefore)
  })

  it('exports and imports the active save', () => {
    const store = createGameStore('save-test')
    const exported = store.getState().exportSave()

    store.getState().newRun('other-seed')
    expect(store.getState().simulation.world.seed).toBe('other-seed')

    expect(store.getState().importSave(exported)).toBe(true)
    expect(store.getState().simulation.world.seed).toBe('save-test')
  })

  it('marks an imported save when it repaired an orphaned access order', () => {
    const store = createGameStore('recovery-save-test')
    const parsed = JSON.parse(store.getState().exportSave()) as {
      schemaVersion: number
      state: ReturnType<typeof store.getState>['simulation']
    }
    parsed.state.world.buildings.push({
      id: 'orphaned-access-ladder',
      type: 'ladder',
      position: { x: 10, y: 10 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    parsed.state.constructionOrders = [
      {
        id: 'orphaned-access-order',
        buildingId: 'orphaned-access-ladder',
        type: 'ladder',
        required: { stone: 1 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'access',
        accessRequestId: 'missing-access-request',
      },
    ]

    expect(store.getState().importSave(JSON.stringify(parsed))).toBe(true)
    expect(store.getState().saveStatus).toBe('IMPORTED WITH RECOVERY')
    expect(store.getState().simulation.constructionOrders).toEqual([])
  })

  it('restores the latest local save when a fresh store starts', () => {
    const saved = createGameStore('saved-seed')
    saved.getState().saveLocally()

    const fresh = createGameStore('fresh-seed')

    expect(fresh.getState().simulation.world.seed).toBe('saved-seed')
    expect(window.localStorage.getItem(GAME_STORAGE_KEY)).toContain(
      'saved-seed',
    )
  })

  it('persists a manual new run immediately', () => {
    const store = createGameStore('before-new-run-seed')

    store.getState().newRun('after-new-run-seed')

    expect(store.getState().simulation.world.seed).toBe('after-new-run-seed')
    expect(window.localStorage.getItem(GAME_STORAGE_KEY)).toContain(
      'after-new-run-seed',
    )
  })

  it('persists a reset immediately', () => {
    const store = createGameStore('before-reset-seed')

    store.getState().resetProgress()

    expect(window.localStorage.getItem(GAME_STORAGE_KEY)).toContain(
      store.getState().simulation.world.seed,
    )
    expect(store.getState().simulation.world.seed).not.toBe('before-reset-seed')
  })

  it('marks the save dirty after the simulation advances', () => {
    const store = createGameStore('dirty-save-seed')
    store.getState().saveLocally()
    expect(store.getState().saveStatus).toBe('SAVED')

    store.getState().tickSimulation()

    expect(store.getState().saveStatus).toBe('DIRTY')
  })

  it('keeps saveStatus stable between autosaves and flips it on the autosave tick', () => {
    const store = createGameStore('save-status-churn-seed')
    store.getState().saveLocally()

    store.getState().tickSimulation()
    expect(store.getState().saveStatus).toBe('DIRTY')
    store.getState().tickSimulation()
    expect(store.getState().saveStatus).toBe('DIRTY')

    while (store.getState().simulation.tick < 20) {
      store.getState().tickSimulation()
    }
    expect(store.getState().saveStatus).toBe('SAVED')

    store.getState().tickSimulation()
    expect(store.getState().saveStatus).toBe('DIRTY')
  })

  it('writes and reloads an autosave when 4× steps over the save boundary', () => {
    const store = createGameStore('autosave-speed-switch')
    store.getState().saveLocally()
    const savedAtStart = window.localStorage.getItem(GAME_STORAGE_KEY)
    store.getState().tickSimulation()
    store.getState().setSpeed(4)

    for (let index = 0; index < 4; index += 1) store.getState().tickSimulation()
    expect(store.getState().simulation.tick).toBe(17)
    expect(window.localStorage.getItem(GAME_STORAGE_KEY)).toBe(savedAtStart)

    store.getState().tickSimulation()

    expect(store.getState().simulation.tick).toBe(21)
    expect(store.getState().saveStatus).toBe('SAVED')
    expect(createGameStore('reload').getState().simulation.tick).toBe(21)
  })

  it('preserves the active simulation and persisted bytes after a rejected import', () => {
    const store = createGameStore('reject-import')
    store.getState().saveLocally()
    const saved = window.localStorage.getItem(GAME_STORAGE_KEY)
    store.getState().tickSimulation()
    const active = store.getState().simulation

    expect(store.getState().importSave('{"schemaVersion":5}')).toBe(false)
    expect(store.getState().simulation).toBe(active)
    expect(window.localStorage.getItem(GAME_STORAGE_KEY)).toBe(saved)
  })

  it('marks the top-level save status as dirty when updating work preference', () => {
    const store = createGameStore('policy-work-pref-seed')
    store.getState().saveLocally()
    expect(store.getState().saveStatus).toBe('SAVED')

    store.getState().setPolicy({ workPreference: 'ore-first' })

    expect(store.getState().saveStatus).toBe('DIRTY')
    expect(
      'saveStatus' in
        (store.getState().simulation as unknown as Record<string, unknown>),
    ).toBe(false)
  })

  it('marks the top-level save status as dirty when updating hauling preference', () => {
    const store = createGameStore('policy-hauling-pref-seed')
    store.getState().saveLocally()
    expect(store.getState().saveStatus).toBe('SAVED')

    store.getState().setPolicy({ haulingPreference: 'finish-current-route' })

    expect(store.getState().saveStatus).toBe('DIRTY')
    expect(
      'saveStatus' in
        (store.getState().simulation as unknown as Record<string, unknown>),
    ).toBe(false)
  })

  it('marks the top-level save status as dirty when updating material priority', () => {
    const store = createGameStore('material-priority-seed')
    store.getState().saveLocally()
    expect(store.getState().saveStatus).toBe('SAVED')

    store.getState().setMaterialPriority('iron', true)

    expect(store.getState().saveStatus).toBe('DIRTY')
    expect(store.getState().simulation.policy.materialPriority.iron).toBe(true)
    expect(
      'saveStatus' in
        (store.getState().simulation as unknown as Record<string, unknown>),
    ).toBe(false)
  })

  it('marks the top-level save status as dirty when updating construction policy', () => {
    const store = createGameStore('construction-policy-dirty-seed')
    store.getState().saveLocally()
    expect(store.getState().saveStatus).toBe('SAVED')

    store.getState().setConstructionPolicy('conserve')

    expect(store.getState().saveStatus).toBe('DIRTY')
    expect(store.getState().simulation.constructionPolicy).toBe('conserve')
    expect(
      'saveStatus' in
        (store.getState().simulation as unknown as Record<string, unknown>),
    ).toBe(false)
  })

  it('strips stray saveStatus when importing a polluted save payload', () => {
    const store = createGameStore('import-polluted-seed')
    const exported = JSON.parse(store.getState().exportSave()) as {
      schemaVersion: number
      state: Record<string, unknown>
    }
    exported.state.saveStatus = 'DIRTY'

    expect(store.getState().importSave(JSON.stringify(exported))).toBe(true)
    expect(
      'saveStatus' in
        (store.getState().simulation as unknown as Record<string, unknown>),
    ).toBe(false)
    expect(store.getState().saveStatus).toBe('IMPORTED')
  })

  it('reports SAVE FAILED instead of throwing when setItem throws', () => {
    const store = createGameStore('quota-test')
    // jsdom: spying on the localStorage instance does not intercept calls.
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota exceeded', 'QuotaExceededError')
      })
    try {
      expect(() => store.getState().saveLocally()).not.toThrow()
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
      expect(store.getState().saveError).not.toBeNull()

      // A non-autosave tick must not downgrade SAVE FAILED to DIRTY with the
      // stale message attached; the failure stays until the next retry.
      store.getState().tickSimulation()
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
      expect(store.getState().saveError).not.toBeNull()

      expect(() => store.getState().setShipmentMode('spoil')).not.toThrow()
      expect(store.getState().simulation.shipments?.mode).toBe('spoil')
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
      expect(store.getState().saveError).not.toBeNull()

      store.getState().setPaused(false)
      expect(() => {
        while (store.getState().simulation.tick < 20) {
          store.getState().tickSimulation()
        }
      }).not.toThrow()
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
      expect(store.getState().saveError).not.toBeNull()

      expect(() => store.getState().setFreightEnabled(true)).not.toThrow()
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
      expect(() => store.getState().setWorkshopEnabled(true)).not.toThrow()
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
      expect(() => store.getState().setSecondCrew(true)).not.toThrow()
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
    } finally {
      setItem.mockRestore()
    }
  })

  it('importSave applies state and returns true when persisting fails', () => {
    const store = createGameStore('import-quota-test')
    const exported = store.getState().exportSave()
    store.getState().newRun('other-seed')
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('quota exceeded', 'QuotaExceededError')
      })
    try {
      expect(store.getState().importSave(exported)).toBe(true)
      expect(store.getState().simulation.world.seed).toBe('import-quota-test')
      expect(store.getState().saveStatus).toBe('SAVE FAILED')
      expect(store.getState().saveError).not.toBeNull()
    } finally {
      setItem.mockRestore()
    }
  })

  it('returns false instead of throwing when getItem throws on load', () => {
    const store = createGameStore('load-throws-test')
    // jsdom: spying on the localStorage instance does not intercept calls.
    const getItem = vi
      .spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new DOMException('storage blocked', 'SecurityError')
      })
    try {
      expect(() => store.getState().loadLocalSave()).not.toThrow()
      expect(store.getState().loadLocalSave()).toBe(false)
    } finally {
      getItem.mockRestore()
    }
  })

  it('strips stray saveStatus when initializing store from a polluted local save', () => {
    const store = createGameStore('local-polluted-seed')
    const exported = JSON.parse(store.getState().exportSave()) as {
      schemaVersion: number
      state: Record<string, unknown>
    }
    exported.state.saveStatus = 'DIRTY'
    window.localStorage.setItem(GAME_STORAGE_KEY, JSON.stringify(exported))

    const freshStore = createGameStore('fresh-init-seed')
    expect(
      'saveStatus' in
        (freshStore.getState().simulation as unknown as Record<
          string,
          unknown
        >),
    ).toBe(false)
    expect(freshStore.getState().simulation.world.seed).toBe(
      'local-polluted-seed',
    )
  })
})

it('persists the shipment mode while paused and resets the count with a new run', () => {
  const store = createGameStore('shipping-settings')
  store.getState().setPaused(true)
  store.getState().setShipmentMode('spoil')
  const loaded = createGameStore('unused').getState().simulation
  expect(loaded.shipments).toEqual({ mode: 'spoil', shipped: 0 })

  store.setState({
    simulation: { ...loaded, shipments: { mode: 'spoil', shipped: 24 } },
  })
  store.getState().setShipmentMode('off')
  expect(store.getState().simulation.shipments).toEqual({
    mode: 'off',
    shipped: 24,
  })
  store.getState().newRun('another-mine')
  expect(store.getState().simulation.shipments).toEqual({
    mode: 'off',
    shipped: 0,
  })
})

it('keeps logistics directives and clears their ledgers when starting another mine', () => {
  const store = createGameStore('new-logistics-controls')
  store.getState().setFreightEnabled(true)
  store.getState().setWorkshopEnabled(true)
  store.getState().setSecondCrew(true)

  const loaded = createGameStore('unused').getState().simulation
  expect(loaded).toMatchObject({
    freight: { enabled: true, moved: 0 },
    workshop: { enabled: true, produced: 0 },
    secondCrew: true,
  })

  store.setState({
    simulation: {
      ...loaded,
      freight: { enabled: true, moved: 20, depotId: 'old-depot' },
      workshop: { enabled: true, produced: 5 },
      discoveredRelics: 1,
    },
  })
  expect(store.getState().prestige('relic')).toBe(true)
  const next = store.getState().simulation
  expect(next.freight).toEqual({ enabled: true, moved: 0 })
  expect(next.workshop).toEqual({ enabled: true, produced: 0 })
  expect(next.secondCrew).toBe(true)
})

describe('store transient lastEvents lifecycle', () => {
  it('exposes tick events via lastEvents, preserves reference stability on quiet updates, and clears on reset actions', () => {
    const store = createGameStore('store-events-seed')
    expect(store.getState().lastEvents).toBe(EMPTY_EVENTS)

    // Stepping 4x collects events across all 4 ticks once dwarves reach diggable blocks.
    store.getState().setSpeed(4)
    let sawEvents = false
    for (let step = 0; step < 15; step += 1) {
      store.getState().tickSimulation()
      if (store.getState().lastEvents.length > 0) {
        sawEvents = true
        break
      }
    }
    expect(sawEvents).toBe(true)

    // Unrelated state setters do not churn lastEvents reference identity.
    const eventsBeforePolicy = store.getState().lastEvents
    store.getState().setPolicy({ workPreference: 'ore-first' })
    store.getState().setPaused(true)
    expect(store.getState().lastEvents).toBe(eventsBeforePolicy)

    // Quiet completed ticks collapse to EMPTY_EVENTS and stay referentially identical.
    store.setState({
      paused: false,
      simulation: { ...store.getState().simulation, completed: true },
    })
    store.getState().tickSimulation()
    expect(store.getState().lastEvents).toBe(EMPTY_EVENTS)
    store.getState().tickSimulation()
    expect(store.getState().lastEvents).toBe(EMPTY_EVENTS)

    // Exporting save excludes transient events even if simulation.events is populated.
    store.setState({
      simulation: {
        ...store.getState().simulation,
        completed: false,
        events: eventsBeforePolicy,
      },
      lastEvents: eventsBeforePolicy,
    })
    const exported = store.getState().exportSave()
    expect(exported).not.toContain('"events"')

    // importSave, newRun, resetProgress, and prestige all clear lastEvents and simulation.events.
    expect(store.getState().importSave(exported)).toBe(true)
    expect(store.getState().lastEvents).toBe(EMPTY_EVENTS)
    expect(store.getState().simulation.events).toBeUndefined()

    store.setState({ lastEvents: eventsBeforePolicy })
    store.getState().newRun('store-events-new-run')
    expect(store.getState().lastEvents).toBe(EMPTY_EVENTS)
    expect(store.getState().simulation.events).toBeUndefined()

    store.setState({
      lastEvents: eventsBeforePolicy,
      simulation: { ...store.getState().simulation, discoveredRelics: 1 },
    })
    expect(store.getState().prestige('relic')).toBe(true)
    expect(store.getState().lastEvents).toBe(EMPTY_EVENTS)
    expect(store.getState().simulation.events).toBeUndefined()

    store.setState({ lastEvents: eventsBeforePolicy })
    store.getState().resetProgress()
    expect(store.getState().lastEvents).toBe(EMPTY_EVENTS)
    expect(store.getState().simulation.events).toBeUndefined()
  })
})

describe('offline catch-up on local save load', () => {
  it('simulates capped offline ticks when local save elapsed time exceeds threshold and allows dismissing summary', () => {
    const base = createInitialSimulation('offline-store-seed')
    const now = 1_750_000_120_000
    const twoHoursAgo = now - 2 * 60 * 60 * 1_000
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(now)

    try {
      window.localStorage.setItem(
        GAME_STORAGE_KEY,
        serializeState(base, twoHoursAgo),
      )

      const store = createGameStore('unused-fallback')
      const state = store.getState()

      expect(state.simulation.world.seed).toBe('offline-store-seed')
      expect(state.simulation.tick).toBe(OFFLINE_MAX_CATCHUP_TICKS)
      expect(state.simulation.totalCleared).toBeGreaterThan(0)
      expect(state.lastEvents).toBe(EMPTY_EVENTS)
      expect(state.offlineSummary).toEqual({
        ticksSimulated: OFFLINE_MAX_CATCHUP_TICKS,
        blocksCleared: state.simulation.totalCleared,
        relicsFound: state.simulation.discoveredRelics,
        elapsedMs: 2 * 60 * 60 * 1_000,
      })

      state.dismissOfflineSummary()
      expect(store.getState().offlineSummary).toBeNull()
    } finally {
      dateNowSpy.mockRestore()
    }
  })

  it('skips offline catch-up on negative clock skew, completed saves, or manual importSave', () => {
    const base = createInitialSimulation('offline-guard-seed')
    const now = 1_750_000_120_000
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(now)

    try {
      // Negative clock skew (saved in the future) -> no catch-up.
      window.localStorage.setItem(
        GAME_STORAGE_KEY,
        serializeState(base, now + 60_000),
      )
      const futureStore = createGameStore('unused-future')
      expect(futureStore.getState().simulation.tick).toBe(0)
      expect(futureStore.getState().offlineSummary).toBeNull()

      // Completed run -> no catch-up.
      window.localStorage.setItem(
        GAME_STORAGE_KEY,
        serializeState({ ...base, completed: true, tick: 42 }, now - 60_000),
      )
      const completedStore = createGameStore('unused-completed')
      expect(completedStore.getState().simulation.tick).toBe(42)
      expect(completedStore.getState().offlineSummary).toBeNull()

      // Manual importSave with an old savedAt does NOT fast-forward.
      const manualPayload = serializeState(base, now - 600_000)
      const activeStore = createGameStore('unused-manual')
      expect(activeStore.getState().importSave(manualPayload)).toBe(true)
      expect(activeStore.getState().simulation.tick).toBe(0)
      expect(activeStore.getState().offlineSummary).toBeNull()
    } finally {
      dateNowSpy.mockRestore()
    }
  })
})
