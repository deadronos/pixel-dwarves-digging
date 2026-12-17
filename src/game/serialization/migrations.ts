import {
  BLOCK_IDS,
  CellDataError,
  cellsFromLegacyArray,
  decodeCells,
} from '../blocks'
import { BUILDING_DEFINITIONS, STARTER_BOOTSTRAP_CLEAR_COUNT } from '../content'
import { recoverOrphanedAccessOrders } from '../logistics/access'
import {
  type BuildingState,
  cloneInventory,
  type SimulationState,
} from '../types'
import { isRecord, isSimulationState } from './validation'

function normalizeSafety(
  value: Record<string, unknown>,
): SimulationState['safety'] {
  const safety = value.safety
  if (
    isRecord(safety) &&
    (safety.phase === 'bootstrap' ||
      safety.phase === 'operational' ||
      safety.phase === 'blocked') &&
    typeof safety.emergencyStone === 'number'
  ) {
    const noProgressTicks =
      typeof safety.noProgressTicks === 'number' &&
      Number.isInteger(safety.noProgressTicks) &&
      safety.noProgressTicks >= 0
        ? safety.noProgressTicks
        : undefined
    return {
      phase: safety.phase,
      emergencyStone: Math.max(0, safety.emergencyStone),
      ...(noProgressTicks === undefined ? {} : { noProgressTicks }),
      ...(typeof safety.blockedReason === 'string'
        ? {
            blockedReason:
              safety.blockedReason as SimulationState['safety']['blockedReason'],
          }
        : {}),
    }
  }

  const inventory = value.inventory
  const stone =
    isRecord(inventory) && typeof inventory.stone === 'number'
      ? inventory.stone
      : 0
  const totalCleared =
    typeof value.totalCleared === 'number' ? value.totalCleared : 0
  return {
    phase:
      totalCleared >= STARTER_BOOTSTRAP_CLEAR_COUNT
        ? 'operational'
        : 'bootstrap',
    emergencyStone: Math.min(1, Math.max(0, stone)),
  }
}

/**
 * Schema 5 stores cells as a base64 string; older schemas store an array of
 * `{ block, biome }` objects. Both become a Uint8Array of block ids here
 * (a Uint8Array passes through, as after the V1 migration). Throws
 * CellDataError, reported by parseSave, on corrupt terrain data.
 */
function resolveCells(world: {
  width: number
  height: number
  cells?: unknown
}): Uint8Array {
  const expectedLength = world.width * world.height
  if (world.cells instanceof Uint8Array) {
    if (world.cells.length !== expectedLength) {
      throw new CellDataError(
        `Save terrain data has ${world.cells.length} cells, expected ${expectedLength}.`,
      )
    }
    return world.cells.slice()
  }
  return Array.isArray(world.cells)
    ? cellsFromLegacyArray(world.cells, expectedLength)
    : decodeCells(world.cells, expectedLength)
}

export function migrateV1State(value: unknown): SimulationState | null {
  if (!isRecord(value)) return null
  const {
    saveStatus: _straySaveStatus,
    events: _strayEvents,
    ...cleanValue
  } = value
  const world = cleanValue.world
  if (
    !isRecord(world) ||
    typeof world.width !== 'number' ||
    typeof world.height !== 'number'
  ) {
    return null
  }
  const cells = resolveCells(world as { width: number; height: number })
  if (
    !isRecord(cleanValue.inventory) ||
    !isSimulationState({
      ...cleanValue,
      world: { ...world, cells, buildings: [] },
      constructionOrders: [],
      constructionPolicy: 'balanced',
      accessRequests: [],
      worldRevision: 0,
      safety: { phase: 'bootstrap', emergencyStone: 0 },
    })
  ) {
    return null
  }

  const legacyStockpile = world.stockpile
  if (!isRecord(legacyStockpile)) return null
  const x = legacyStockpile.x
  const y = legacyStockpile.y
  if (typeof x !== 'number' || typeof y !== 'number') return null

  const stockpileDefinition = BUILDING_DEFINITIONS.stockpile
  const inventory = cloneInventory(
    cleanValue.inventory as SimulationState['inventory'],
  )
  const stockpile: BuildingState = {
    id: 'stockpile-1',
    type: 'stockpile',
    position: { x, y },
    width: stockpileDefinition.width,
    height: stockpileDefinition.height,
    level: 1,
    construction: 'completed',
    storage: {
      capacity: stockpileDefinition.capacity,
      inventory,
    },
  }

  return {
    ...(cleanValue as SimulationState),
    world: {
      ...(world as SimulationState['world']),
      cells,
      buildings: [stockpile],
    },
    dwarves: (cleanValue.dwarves as SimulationState['dwarves']).map(
      (dwarf) => ({
        ...dwarf,
        movement: 'grounded' as const,
      }),
    ),
    inventory,
    constructionOrders: [],
    constructionPolicy: 'balanced',
    accessRequests: [],
    worldRevision: 0,
    safety: { phase: 'bootstrap', emergencyStone: 0 },
  }
}

export function normalizeV3State(
  value: unknown,
  addBedrockFloor: boolean,
  schemaVersion: number,
): { state: SimulationState; recoveredAccessOrders: number } | null {
  if (!isRecord(value)) return null
  const world = value.world
  if (
    !isRecord(world) ||
    typeof world.width !== 'number' ||
    typeof world.height !== 'number'
  ) {
    return null
  }

  const width = world.width
  const cells = resolveCells(world as { width: number; height: number })
  if (addBedrockFloor) {
    cells.fill(BLOCK_IDS.bedrock, 0, Math.min(width, cells.length))
  }
  const {
    saveStatus: _straySaveStatus,
    events: _strayEvents,
    shipments,
    freight,
    workshop,
    secondCrew,
    ...cleanValue
  } = value
  const normalized = {
    ...cleanValue,
    ...(schemaVersion >= 6 && shipments !== undefined && { shipments }),
    ...(schemaVersion >= 7 && freight !== undefined && { freight }),
    ...(schemaVersion >= 7 && workshop !== undefined && { workshop }),
    ...(schemaVersion >= 7 && secondCrew !== undefined && { secondCrew }),
    world: { ...world, cells },
    dwarves: Array.isArray(value.dwarves)
      ? value.dwarves.map((dwarf: unknown) => {
          if (
            isRecord(dwarf) &&
            typeof dwarf.carryingCount === 'number' &&
            Number.isInteger(dwarf.carryingCount) &&
            dwarf.carryingCount > 0 &&
            (dwarf.carrying === null ||
              (isRecord(dwarf.task) && dwarf.task.kind === 'build'))
          ) {
            // Older saves can retain a previous haul's count after unloading
            // or while carrying a single construction material.
            const { carryingCount: _staleCount, ...rest } = dwarf
            return rest
          }
          return dwarf
        })
      : value.dwarves,
    accessRequests: Array.isArray(value.accessRequests)
      ? value.accessRequests
      : [],
    worldRevision:
      typeof value.worldRevision === 'number' ? value.worldRevision : 0,
    safety: normalizeSafety(value),
  }

  if (isSimulationState(normalized)) {
    return { state: normalized, recoveredAccessOrders: 0 }
  }
  if (!isSimulationState(normalized, true)) return null

  const orphanedAccessOrderCount = normalized.constructionOrders.filter(
    (order) => order.reason === 'access',
  ).length
  const repaired = recoverOrphanedAccessOrders(normalized)
  if (!isSimulationState(repaired)) return null

  return {
    state: repaired,
    recoveredAccessOrders:
      orphanedAccessOrderCount -
      repaired.constructionOrders.filter((order) => order.reason === 'access')
        .length,
  }
}
