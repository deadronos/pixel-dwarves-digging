import {
  BASE_CARRY_CAPACITY,
  SIMULATION_TICK_MS,
  STARTER_DWARVES,
  STARTER_EMERGENCY_STONE,
  STARTER_STONE_SUPPLY,
} from './content'
import { stepSimulation } from './engine'
import { generateWorld } from './generation'
import {
  type DwarfState,
  EMPTY_INVENTORY,
  type PrestigeMode,
  type SimulationState,
  type UpgradeLevels,
} from './types'

export const DEFAULT_UPGRADES: UpgradeLevels = {
  toolPower: 0,
  moveSpeed: 0,
  satchel: 0,
  extraBunks: 0,
  prospecting: 0,
}

export const UPGRADE_BASE_COSTS: Record<keyof UpgradeLevels, number> = {
  toolPower: 20,
  moveSpeed: 25,
  satchel: 30,
  extraBunks: 40,
  prospecting: 35,
}

export const UPGRADE_MAX_LEVELS: Record<keyof UpgradeLevels, number> = {
  toolPower: 8,
  moveSpeed: 6,
  satchel: 6,
  extraBunks: 6,
  prospecting: 10,
}

export const OFFLINE_MIN_ELAPSED_MS = 5_000
export const OFFLINE_MAX_CATCHUP_TICKS = 600
const OFFLINE_CHUNK_TICKS = 20

export type OfflineSummary = {
  ticksSimulated: number
  blocksCleared: number
  relicsFound: number
  elapsedMs: number
}

export type OfflineCatchupResult = {
  state: SimulationState
  summary: OfflineSummary | null
}

/** Whether the upgrade has reached or exceeded its permanent cap. */
export function isUpgradeMaxed(
  upgrade: keyof UpgradeLevels,
  level: number,
): boolean {
  return level >= UPGRADE_MAX_LEVELS[upgrade]
}

/** Prestige currency cost to purchase the next level from `level`. */
export function getUpgradeCost(
  upgrade: keyof UpgradeLevels,
  level: number,
): number {
  const safeLevel = Math.max(0, Math.floor(level))
  return Math.round(UPGRADE_BASE_COSTS[upgrade] * (1 + safeLevel * 0.5))
}

/** Blocks a dwarf hauls per trip, base plus Bigger satchels. */
export function carryCapacity(state: SimulationState): number {
  return BASE_CARRY_CAPACITY + state.upgrades.satchel
}

function createDwarves(
  state: SimulationState,
  world: SimulationState['world'],
): DwarfState[] {
  const count = STARTER_DWARVES + state.upgrades.extraBunks
  return Array.from({ length: count }, (_, index) => ({
    id: `dwarf-${index + 1}`,
    position: { ...world.start },
    movement: 'grounded' as const,
    task: { kind: 'idle' as const, path: [], progress: 0 },
    carrying: null,
  }))
}

export function canPrestige(
  state: SimulationState,
  mode: PrestigeMode,
): boolean {
  return mode === 'full-clear' ? state.completed : state.discoveredRelics > 0
}

export function prestigeReward(
  state: SimulationState,
  mode: PrestigeMode,
): number {
  const fullClearReward = 25 + Math.floor(state.totalCleared / 100)
  if (mode === 'full-clear') return fullClearReward
  const rawRelicReward =
    10 + state.discoveredRelics * 5 + Math.floor(state.totalCleared / 400)
  return Math.min(fullClearReward - 1, rawRelicReward)
}

export function resetRunLogistics(
  state: SimulationState,
): Pick<SimulationState, 'shipments' | 'freight' | 'workshop' | 'secondCrew'> {
  return {
    ...(state.shipments && {
      shipments: { mode: state.shipments.mode, shipped: 0 },
    }),
    ...(state.freight && {
      freight: { enabled: state.freight.enabled, moved: 0 },
    }),
    ...(state.workshop && {
      workshop: { enabled: state.workshop.enabled, produced: 0 },
    }),
    ...(state.secondCrew !== undefined && { secondCrew: state.secondCrew }),
  }
}

export function startPrestige(
  state: SimulationState,
  mode: PrestigeMode,
): SimulationState {
  const { events: _events, ...baseState } = state
  const world = generateWorld(
    baseState.world.seed,
    baseState.world.runNumber + 1,
    baseState.upgrades.prospecting,
  )
  return {
    ...baseState,
    world,
    dwarves: createDwarves(baseState, world),
    inventory: { ...EMPTY_INVENTORY, stone: STARTER_STONE_SUPPLY },
    ...resetRunLogistics(baseState),
    constructionOrders: [],
    accessRequests: [],
    worldRevision: 0,
    safety: { phase: 'bootstrap', emergencyStone: STARTER_EMERGENCY_STONE },
    tick: 0,
    totalCleared: 0,
    completed: false,
    discoveredRelics: 0,
    prestigeCurrency:
      baseState.prestigeCurrency + prestigeReward(baseState, mode),
    upgrades: { ...baseState.upgrades },
  }
}

export function purchaseUpgrade(
  state: SimulationState,
  upgrade: keyof UpgradeLevels,
): SimulationState {
  const level = state.upgrades[upgrade]
  if (isUpgradeMaxed(upgrade, level)) return state
  const cost = getUpgradeCost(upgrade, level)
  if (state.prestigeCurrency < cost) return state

  return {
    ...state,
    prestigeCurrency: state.prestigeCurrency - cost,
    upgrades: { ...state.upgrades, [upgrade]: level + 1 },
  }
}

/**
 * Advances a locally loaded, non-completed save across elapsed offline time
 * in bounded chunks so loading stays fast and deterministic.
 */
export function applyOfflineCatchup(
  state: SimulationState,
  elapsedMs: number,
  tickMs = SIMULATION_TICK_MS,
): OfflineCatchupResult {
  if (
    !Number.isFinite(elapsedMs) ||
    elapsedMs < OFFLINE_MIN_ELAPSED_MS ||
    state.completed
  ) {
    return { state, summary: null }
  }
  const ticksToSimulate = Math.min(
    OFFLINE_MAX_CATCHUP_TICKS,
    Math.floor(elapsedMs / tickMs),
  )
  if (ticksToSimulate <= 0) {
    return { state, summary: null }
  }

  let current = state
  let ticksSimulated = 0
  while (ticksSimulated < ticksToSimulate && !current.completed) {
    const chunk = Math.min(
      OFFLINE_CHUNK_TICKS,
      ticksToSimulate - ticksSimulated,
    )
    current = stepSimulation(current, chunk)
    ticksSimulated += chunk
  }

  const { events: _events, ...cleanState } = current
  return {
    state: cleanState,
    summary: {
      ticksSimulated,
      blocksCleared: Math.max(0, cleanState.totalCleared - state.totalCleared),
      relicsFound: Math.max(
        0,
        cleanState.discoveredRelics - state.discoveredRelics,
      ),
      elapsedMs,
    },
  }
}
