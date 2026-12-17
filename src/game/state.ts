import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
  SIMULATION_TICK_MS,
  STARTER_DWARVES,
  STARTER_EMERGENCY_STONE,
  STARTER_STONE_SUPPLY,
} from './content'
import { stepSimulation } from './engine'
import { EMPTY_EVENTS, type SimulationEvent } from './events'
import { generateWorld, randomStarterSeed } from './generation'
import {
  applyOfflineCatchup,
  canPrestige,
  DEFAULT_UPGRADES,
  type OfflineSummary,
  purchaseUpgrade,
  resetRunLogistics,
  startPrestige,
} from './progression'
import {
  parseSave,
  parseSaveWithMetadata,
  serializeState,
} from './serialization'
import {
  type ConstructionPolicy,
  cloneInventory,
  EMPTY_INVENTORY,
  type PolicyState,
  type PrestigeMode,
  type ShipmentMode,
  type SimulationState,
  type UpgradeLevels,
} from './types'

export { SIMULATION_TICK_MS }
export const GAME_STORAGE_KEY = 'pixel-dwarves-digging/save-v2'
export const LEGACY_GAME_STORAGE_KEY = 'pixel-dwarves-digging/save-v1'
const AUTOSAVE_INTERVAL_TICKS = 20
export type SimulationSpeed = 1 | 2 | 4

const DEFAULT_POLICY: PolicyState = {
  workPreference: 'nearest',
  haulingPreference: 'nearest-stockpile',
  materialPriority: { coal: false, iron: false, crystal: false, relic: false },
}

export type SaveStatus =
  | 'UNSAVED'
  | 'DIRTY'
  | 'SAVED'
  | 'EXPORTED'
  | 'IMPORTED'
  | 'IMPORTED WITH RECOVERY'
  | 'IMPORT FAILED'
  | 'SAVE FAILED'
  | 'NEW RUN'
  | 'RESET'
  | 'PRESTIGED'

export type GameStore = {
  simulation: SimulationState
  lastEvents: readonly SimulationEvent[]
  paused: boolean
  speed: SimulationSpeed
  dynamicCameraEnabled: boolean
  saveStatus: SaveStatus
  saveError: string | null
  offlineSummary: OfflineSummary | null
  setPaused: (paused: boolean) => void
  dismissOfflineSummary: () => void
  setSpeed: (speed: SimulationSpeed) => void
  setDynamicCameraEnabled: (enabled: boolean) => void
  setPolicy: (policy: Partial<PolicyState>) => void
  setMaterialPriority: (
    material: keyof PolicyState['materialPriority'],
    enabled: boolean,
  ) => void
  setConstructionPolicy: (policy: ConstructionPolicy) => void
  setShipmentMode: (mode: ShipmentMode) => void
  setFreightEnabled: (enabled: boolean) => void
  setWorkshopEnabled: (enabled: boolean) => void
  setSecondCrew: (enabled: boolean) => void
  tickSimulation: () => void
  startSimulation: () => void
  stopSimulation: () => void
  saveLocally: () => void
  loadLocalSave: () => boolean
  exportSave: () => string
  importSave: (payload: string) => boolean
  newRun: (seed?: string) => void
  resetProgress: () => void
  prestige: (mode: PrestigeMode) => boolean
  buyUpgrade: (upgrade: keyof UpgradeLevels) => void
}

function createDwarves(
  world: SimulationState['world'],
  count: number,
): SimulationState['dwarves'] {
  return Array.from({ length: count }, (_, index) => ({
    id: `dwarf-${index + 1}`,
    position: { ...world.start },
    movement: 'grounded' as const,
    task: { kind: 'idle' as const, path: [], progress: 0 },
    carrying: null,
  }))
}

export function createInitialSimulation(
  seed: string,
  runNumber = 1,
  upgrades: UpgradeLevels = DEFAULT_UPGRADES,
  prestigeCurrency = 0,
  policy: PolicyState = DEFAULT_POLICY,
  constructionPolicy: ConstructionPolicy = 'balanced',
): SimulationState {
  const world = generateWorld(seed, runNumber, upgrades.prospecting)
  const inventory = cloneInventory(EMPTY_INVENTORY)
  inventory.stone = STARTER_STONE_SUPPLY
  return {
    world,
    dwarves: createDwarves(world, STARTER_DWARVES + upgrades.extraBunks),
    inventory,
    policy: {
      ...policy,
      materialPriority: { ...policy.materialPriority },
    },
    constructionOrders: [],
    constructionPolicy,
    accessRequests: [],
    worldRevision: 0,
    safety: {
      phase: 'bootstrap',
      emergencyStone: STARTER_EMERGENCY_STONE,
      noProgressTicks: 0,
    },
    tick: 0,
    totalCleared: 0,
    completed: false,
    discoveredRelics: 0,
    prestigeCurrency,
    upgrades: { ...upgrades },
  }
}

const SAVE_FAILED_MESSAGE =
  'Could not save locally — browser storage is full or unavailable.'
const EXPORT_FAILED_MESSAGE = 'Could not export save — serialization failed.'

// Non-throwing: a quota/blocked-storage error must never escape into the
// tick interval or a setter that already applied its state change.
function writeLocalSave(simulation: SimulationState): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false
    window.localStorage.setItem(
      GAME_STORAGE_KEY,
      serializeState(simulation, Date.now()),
    )
    return true
  } catch {
    return false
  }
}

// The store fields for a local-save attempt: the caller's success status,
// or SAVE FAILED + message when storage rejected the write.
function saveFields(
  saved: boolean,
  successStatus: SaveStatus,
): Pick<GameStore, 'saveStatus' | 'saveError'> {
  return saved
    ? { saveStatus: successStatus, saveError: null }
    : { saveStatus: 'SAVE FAILED', saveError: SAVE_FAILED_MESSAGE }
}

export function createGameStore(
  seed = randomStarterSeed(),
): UseBoundStore<StoreApi<GameStore>> {
  let intervalId: ReturnType<typeof setInterval> | undefined

  const store = create<GameStore>((set, get) => {
    const commitLoadedSave = (
      state: SimulationState,
      recoveredAccessOrders?: number,
      offlineSummary: OfflineSummary | null = null,
    ) => {
      const saved = writeLocalSave(state)
      set({
        simulation: state,
        lastEvents: EMPTY_EVENTS,
        offlineSummary,
        ...saveFields(
          saved,
          recoveredAccessOrders && recoveredAccessOrders > 0
            ? 'IMPORTED WITH RECOVERY'
            : 'IMPORTED',
        ),
      })
    }

    return {
      simulation: createInitialSimulation(seed),
      lastEvents: EMPTY_EVENTS,
      paused: false,
      speed: 1,
      dynamicCameraEnabled: true,
      saveStatus: 'UNSAVED',
      saveError: null,
      offlineSummary: null,
      setPaused: (paused) => set({ paused }),
      dismissOfflineSummary: () => set({ offlineSummary: null }),
      setSpeed: (speed) => set({ speed }),
      setDynamicCameraEnabled: (dynamicCameraEnabled) =>
        set({ dynamicCameraEnabled }),
      setPolicy: (policy) =>
        set((current) => ({
          simulation: {
            ...current.simulation,
            policy: {
              ...current.simulation.policy,
              ...policy,
              materialPriority: {
                ...current.simulation.policy.materialPriority,
                ...(policy.materialPriority ?? {}),
              },
            },
          },
          saveStatus: 'DIRTY',
          saveError: null,
        })),
      setMaterialPriority: (material, enabled) =>
        set((current) => ({
          simulation: {
            ...current.simulation,
            policy: {
              ...current.simulation.policy,
              materialPriority: {
                ...current.simulation.policy.materialPriority,
                [material]: enabled,
              },
            },
          },
          saveStatus: 'DIRTY',
          saveError: null,
        })),
      setConstructionPolicy: (constructionPolicy) =>
        set((current) => ({
          simulation: { ...current.simulation, constructionPolicy },
          saveStatus: 'DIRTY',
          saveError: null,
        })),
      setShipmentMode: (mode) => {
        const current = get().simulation
        const simulation = {
          ...current,
          shipments: { mode, shipped: current.shipments?.shipped ?? 0 },
        }
        const saved = writeLocalSave(simulation)
        set({ simulation, ...saveFields(saved, 'SAVED') })
      },
      setFreightEnabled: (enabled) => {
        set(({ simulation }) => ({
          simulation: {
            ...simulation,
            freight: { moved: 0, ...simulation.freight, enabled },
          },
        }))
        get().saveLocally()
      },
      setWorkshopEnabled: (enabled) => {
        set(({ simulation }) => ({
          simulation: {
            ...simulation,
            workshop: { produced: 0, ...simulation.workshop, enabled },
          },
        }))
        get().saveLocally()
      },
      setSecondCrew: (secondCrew) => {
        set(({ simulation }) => ({ simulation: { ...simulation, secondCrew } }))
        get().saveLocally()
      },
      tickSimulation: () => {
        const current = get()
        if (current.paused) return
        const simulation = stepSimulation(current.simulation, current.speed)
        const lastEvents = simulation.events ?? EMPTY_EVENTS
        const autosaved =
          Math.floor(simulation.tick / AUTOSAVE_INTERVAL_TICKS) >
          Math.floor(current.simulation.tick / AUTOSAVE_INTERVAL_TICKS)
        // Keep a FAILED status (and its message) until the next save attempt:
        // downgrading to DIRTY here would leave the stale error text attached
        // to an innocent-looking status.
        const failed =
          current.saveStatus === 'SAVE FAILED' ||
          current.saveStatus === 'IMPORT FAILED'
        let fields: ReturnType<typeof saveFields>
        if (autosaved) {
          fields = saveFields(writeLocalSave(simulation), 'SAVED')
        } else if (failed) {
          fields = {
            saveStatus: current.saveStatus,
            saveError: current.saveError,
          }
        } else {
          fields = { saveStatus: 'DIRTY', saveError: null }
        }
        // Only touch lastEvents or saveStatus when they change, so selectors stay quiet.
        const patch: Partial<GameStore> = { simulation }
        if (lastEvents !== current.lastEvents) {
          patch.lastEvents = lastEvents
        }
        if (
          fields.saveStatus !== current.saveStatus ||
          fields.saveError !== current.saveError
        ) {
          patch.saveStatus = fields.saveStatus
          patch.saveError = fields.saveError
        }
        set(patch)
      },
      startSimulation: () => {
        if (intervalId) return
        intervalId = setInterval(
          () => get().tickSimulation(),
          SIMULATION_TICK_MS,
        )
      },
      stopSimulation: () => {
        if (intervalId) {
          clearInterval(intervalId)
          intervalId = undefined
        }
      },
      saveLocally: () => {
        set(saveFields(writeLocalSave(get().simulation), 'SAVED'))
      },
      loadLocalSave: () => {
        let payload: string | null
        try {
          // Accessing localStorage itself can throw SecurityError in a
          // storage-blocked browser/sandboxed iframe; the initialized
          // simulation is the fallback.
          if (typeof window === 'undefined' || !window.localStorage)
            return false
          payload =
            window.localStorage.getItem(GAME_STORAGE_KEY) ??
            window.localStorage.getItem(LEGACY_GAME_STORAGE_KEY)
        } catch {
          return false
        }
        if (!payload) return false
        const result = parseSaveWithMetadata(payload)
        if ('error' in result) {
          set({ saveError: result.error, saveStatus: 'IMPORT FAILED' })
          return false
        }
        const elapsedMs =
          result.savedAt !== undefined
            ? Math.max(0, Date.now() - result.savedAt)
            : 0
        const { state, summary } = applyOfflineCatchup(result.state, elapsedMs)
        commitLoadedSave(state, result.recoveredAccessOrders, summary)
        return true
      },
      exportSave: () => {
        try {
          const payload = serializeState(get().simulation, Date.now())
          set({ saveStatus: 'EXPORTED', saveError: null })
          return payload
        } catch {
          set({ saveStatus: 'SAVE FAILED', saveError: EXPORT_FAILED_MESSAGE })
          return ''
        }
      },
      importSave: (payload) => {
        const result = parseSave(payload)
        if ('error' in result) {
          set({ saveError: result.error, saveStatus: 'IMPORT FAILED' })
          return false
        }
        commitLoadedSave(result.state, result.recoveredAccessOrders, null)
        return true
      },
      newRun: (nextSeed = randomStarterSeed()) => {
        const current = get().simulation
        const simulation = {
          ...createInitialSimulation(
            nextSeed,
            current.world.runNumber + 1,
            current.upgrades,
            current.prestigeCurrency,
            current.policy,
            current.constructionPolicy,
          ),
          ...resetRunLogistics(current),
        }
        const saved = writeLocalSave(simulation)
        set({
          simulation,
          lastEvents: EMPTY_EVENTS,
          offlineSummary: null,
          ...saveFields(saved, 'NEW RUN'),
        })
      },
      resetProgress: () => {
        const simulation = createInitialSimulation(randomStarterSeed())
        const saved = writeLocalSave(simulation)
        set({
          simulation,
          lastEvents: EMPTY_EVENTS,
          offlineSummary: null,
          ...saveFields(saved, 'RESET'),
        })
      },
      prestige: (mode) => {
        const current = get().simulation
        if (!canPrestige(current, mode)) return false
        const simulation = startPrestige(current, mode)
        const saved = writeLocalSave(simulation)
        set({
          simulation,
          lastEvents: EMPTY_EVENTS,
          offlineSummary: null,
          ...saveFields(saved, 'PRESTIGED'),
        })
        return true
      },
      buyUpgrade: (upgrade) => {
        const simulation = purchaseUpgrade(get().simulation, upgrade)
        const saved = writeLocalSave(simulation)
        set({ simulation, ...saveFields(saved, 'SAVED') })
      },
    }
  })

  store.getState().loadLocalSave()

  return store
}

export const useGameStore = createGameStore()
