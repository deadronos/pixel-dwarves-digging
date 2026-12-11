import {
  BASE_CARRY_CAPACITY,
  STARTER_DWARVES,
  STARTER_EMERGENCY_STONE,
  STARTER_STONE_SUPPLY,
} from './content'
import { generateWorld } from './generation'
import {
  cloneInventory,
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

export const UPGRADE_COSTS = {
  toolPower: 20,
  moveSpeed: 25,
  satchel: 30,
  extraBunks: 40,
  prospecting: 35,
} as const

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
  if (mode === 'full-clear') return 25 + Math.floor(state.totalCleared / 100)
  return 10 + Math.min(state.discoveredRelics, 1) * 5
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
  const world = generateWorld(
    state.world.seed,
    state.world.runNumber + 1,
    state.upgrades.prospecting,
  )
  return {
    ...state,
    world,
    dwarves: createDwarves(state, world),
    inventory: { ...EMPTY_INVENTORY, stone: STARTER_STONE_SUPPLY },
    ...resetRunLogistics(state),
    constructionOrders: [],
    accessRequests: [],
    worldRevision: 0,
    safety: { phase: 'bootstrap', emergencyStone: STARTER_EMERGENCY_STONE },
    tick: 0,
    totalCleared: 0,
    completed: false,
    discoveredRelics: 0,
    prestigeCurrency: state.prestigeCurrency + prestigeReward(state, mode),
    upgrades: { ...state.upgrades },
  }
}

export function purchaseUpgrade(
  state: SimulationState,
  upgrade: keyof UpgradeLevels,
): SimulationState {
  const cost = UPGRADE_COSTS[upgrade]
  if (state.prestigeCurrency < cost) return state

  return {
    ...state,
    prestigeCurrency: state.prestigeCurrency - cost,
    upgrades: { ...state.upgrades, [upgrade]: state.upgrades[upgrade] + 1 },
  }
}

export function cloneProgressionState(state: SimulationState): SimulationState {
  return {
    ...state,
    inventory: cloneInventory(state.inventory),
    upgrades: { ...state.upgrades },
  }
}
