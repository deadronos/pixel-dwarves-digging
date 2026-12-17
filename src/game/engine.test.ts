import { describe, expect, it, vi } from 'vitest'
import { blockAt, blockToId } from './blocks'
import {
  BASE_CARRY_CAPACITY,
  BUILD_TICKS_PER_MATERIAL,
  DIG_DURATION,
} from './content'
import { stepSimulation } from './engine'
import { planAccessRequests } from './engine/accessRequests'
import { advanceDwarf } from './engine/advancement'
import { advanceDig } from './engine/digAdvancement'
import { planFrontierRecovery } from './engine/frontierRecovery'
import {
  createTargetPlanningContext,
  getTargetPlanningSnapshot,
} from './engine/targeting'
import { EMPTY_INVENTORY, type SimulationState, type World } from './types'

function makeState(rows: string[]): SimulationState {
  const height = rows.length
  const width = rows[0].length
  const cells: number[] = rows.flatMap((row) =>
    [...row].map((value) =>
      blockToId(value === '.' ? 'air' : value === 'I' ? 'iron' : 'dirt'),
    ),
  )
  const supportBuildings = [
    ...Array.from({ length: width }, (_, x) => ({
      id: `bridge-${x}`,
      type: 'bridge' as const,
      position: { x, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed' as const,
    })),
    {
      id: 'stockpile-1',
      type: 'stockpile' as const,
      position: { x: 1, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed' as const,
      storage: { capacity: 120, inventory: {} },
    },
  ]
  const world: World = {
    width,
    height,
    cells: Uint8Array.from(cells),
    seed: 'fixture',
    runNumber: 1,
    surfaceHeights: Array(width).fill(1),
    biomes: Array(width).fill('meadow'),
    start: { x: 1, y: 1 },
    stockpile: { x: 1, y: 1 },
    buildings: supportBuildings,
  }

  return {
    world,
    dwarves: [
      {
        id: 'dwarf-1',
        position: { x: 1, y: 1 },
        movement: 'grounded',
        task: { kind: 'idle', path: [], progress: 0 },
        carrying: null,
      },
    ],
    inventory: { ...EMPTY_INVENTORY },
    policy: {
      workPreference: 'nearest',
      haulingPreference: 'nearest-stockpile',
      materialPriority: {
        coal: false,
        iron: false,
        crystal: false,
        relic: false,
      },
    },
    constructionOrders: [],
    constructionPolicy: 'balanced',
    accessRequests: [],
    worldRevision: 0,
    safety: { phase: 'operational', emergencyStone: 0 },
    tick: 0,
    totalCleared: 0,
    completed: false,
    discoveredRelics: 0,
    prestigeCurrency: 0,
    upgrades: {
      toolPower: 0,
      moveSpeed: 0,
      satchel: 0,
      extraBunks: 0,
      prospecting: 0,
    },
  }
}

function makeEmergencyDropState(dropDistance: number): SimulationState {
  const width = 6
  const targetY = dropDistance === 3 ? 4 : dropDistance
  const height = targetY + 2
  const cells: number[] = Array.from({ length: width * height }, (_, index) => {
    const y = Math.floor(index / width)
    return blockToId(y === 0 ? ('bedrock' as const) : ('air' as const))
  })
  cells[targetY * width + 2] = blockToId('dirt')

  const stockpile = {
    id: 'stockpile-1',
    type: 'stockpile' as const,
    position: { x: 0, y: 1 },
    width: 1,
    height: 1,
    level: 1,
    construction: 'completed' as const,
    storage: { capacity: 120, inventory: {} },
  }

  return {
    world: {
      width,
      height,
      cells: Uint8Array.from(cells),
      seed: `engine-drop-${dropDistance}`,
      runNumber: 1,
      surfaceHeights: Array(width).fill(0),
      biomes: Array(width).fill('meadow'),
      start: { x: 1, y: 1 },
      stockpile: { x: 0, y: 1 },
      buildings: [stockpile],
    },
    dwarves: [
      {
        id: 'dwarf-1',
        position: { x: 2, y: targetY + 1 },
        movement: 'grounded',
        task: { kind: 'idle', path: [], progress: 0 },
        carrying: null,
      },
      {
        id: 'dwarf-helper',
        position: { x: 1, y: 1 },
        movement: 'grounded',
        task: { kind: 'idle', path: [], progress: 0 },
        carrying: null,
      },
    ],
    inventory: { ...EMPTY_INVENTORY, dirt: 1 },
    policy: {
      workPreference: 'nearest',
      haulingPreference: 'nearest-stockpile',
      materialPriority: {
        coal: false,
        iron: false,
        crystal: false,
        relic: false,
      },
    },
    constructionOrders: [],
    constructionPolicy: 'balanced',
    accessRequests: [],
    worldRevision: 0,
    safety: { phase: 'operational', emergencyStone: 0 },
    tick: 0,
    totalCleared: 0,
    completed: false,
    discoveredRelics: 0,
    prestigeCurrency: 0,
    upgrades: {
      toolPower: 0,
      moveSpeed: 0,
      satchel: 0,
      extraBunks: 0,
      prospecting: 0,
    },
  }
}

function makeStrandedStockRecoveryState(
  withActiveDwarf = false,
): SimulationState {
  const width = 5
  const height = 3
  const cells = Array.from({ length: width * height }, (_, index) => {
    const y = Math.floor(index / width)
    const x = index % width
    return blockToId(
      x === 1 && y === 2
        ? ('dirt' as const)
        : x === 4 && y === 2 && withActiveDwarf
          ? ('relic' as const)
          : ('air' as const),
    )
  })
  const stockpile = {
    id: 'stockpile-1',
    type: 'stockpile' as const,
    position: { x: 3, y: 2 },
    width: 1,
    height: 1,
    level: 1,
    construction: 'completed' as const,
    storage: { capacity: 120, inventory: {} },
  }
  const dwarves: SimulationState['dwarves'] = [
    {
      id: 'dwarf-stranded',
      position: { x: 2, y: 2 },
      movement: 'stranded',
      task: {
        kind: 'idle',
        path: [],
        progress: 0,
        purpose: 'recovery',
        recoveryReason: 'stranded',
      },
      carrying: null,
    },
  ]
  if (withActiveDwarf) {
    dwarves.push({
      id: 'dwarf-active',
      position: { x: 3, y: 2 },
      movement: 'grounded',
      task: {
        kind: 'dig',
        target: { x: 4, y: 2 },
        path: [],
        progress: 0,
        purpose: 'ordinary',
      },
      carrying: null,
    })
  }
  return {
    world: {
      width,
      height,
      cells: Uint8Array.from(cells),
      seed: 'stranded-stock-recovery',
      runNumber: 1,
      surfaceHeights: Array(width).fill(0),
      biomes: Array(width).fill('meadow'),
      start: { x: 2, y: 2 },
      stockpile: { x: 3, y: 2 },
      buildings: [stockpile],
    },
    dwarves,
    inventory: { ...EMPTY_INVENTORY, dirt: withActiveDwarf ? 0 : 1 },
    policy: {
      workPreference: 'nearest',
      haulingPreference: 'nearest-stockpile',
      materialPriority: {
        coal: false,
        iron: false,
        crystal: false,
        relic: false,
      },
    },
    constructionOrders: [],
    constructionPolicy: 'balanced',
    accessRequests: [],
    worldRevision: 0,
    safety: { phase: 'operational', emergencyStone: 0 },
    tick: 0,
    totalCleared: 0,
    completed: false,
    discoveredRelics: 0,
    prestigeCurrency: 0,
    upgrades: {
      toolPower: 0,
      moveSpeed: 0,
      satchel: 0,
      extraBunks: 0,
      prospecting: 0,
    },
  }
}

describe('stepSimulation', () => {
  it('shares target planning across access and idle phases without changing decisions', () => {
    const makeUnsafeState = () => {
      const state = makeState(['.....', '.....', '.....'])
      state.world.buildings = state.world.buildings.filter(
        (building) =>
          building.position.x !== state.dwarves[0].position.x ||
          building.position.y !== state.dwarves[0].position.y,
      )
      state.world.cells[1] = blockToId('dirt')
      return state
    }

    const isolatedState = makeUnsafeState()
    const isolatedPlanned = planAccessRequests(isolatedState)
    const isolatedAdvanced = advanceDwarf(
      isolatedPlanned,
      isolatedPlanned.dwarves[0],
    )

    const sharedState = makeUnsafeState()
    const context = createTargetPlanningContext(sharedState)
    const snapshot = getTargetPlanningSnapshot(
      context,
      sharedState,
      sharedState.dwarves[0],
    )
    const snapshotAccessor = vi.spyOn(context, 'getSnapshot')
    const sharedPlanned = planAccessRequests(sharedState, context)
    const sharedAdvanced = advanceDwarf(
      sharedPlanned,
      sharedPlanned.dwarves[0],
      context,
    )

    expect(snapshotAccessor).toHaveBeenCalledTimes(3)
    expect(sharedPlanned).toEqual(isolatedPlanned)
    expect(sharedAdvanced).toEqual(isolatedAdvanced)
    expect(
      getTargetPlanningSnapshot(context, sharedState, sharedState.dwarves[0]),
    ).toBe(snapshot)
  })

  it('moves, digs, hauls, and increments global inventory', () => {
    const initial = makeState(['.....', '..d..', '.....'])
    const result = stepSimulation(initial, 30)

    expect(result.inventory.dirt).toBe(1)
    expect(result.totalCleared).toBe(1)
    expect(blockAt(result.world, 1 * result.world.width + 2)).toBe('air')
    expect(result.dwarves[0].position).toEqual(result.world.stockpile)
    expect(result.dwarves[0].carrying).toBeNull()
  })

  it('uses ore-first policy when an ore target is exposed', () => {
    const initial = makeState(['.....', 'I.d..', '.....'])
    const policyState = {
      ...initial,
      policy: {
        ...initial.policy,
        workPreference: 'ore-first' as const,
        materialPriority: { ...initial.policy.materialPriority, iron: true },
      },
    }

    const result = stepSimulation(policyState, 1)

    expect(result.dwarves[0].task.kind).toBe('dig')
    expect(result.dwarves[0].task.target).toEqual({ x: 0, y: 1 })
  })

  it('assigns a diagonal mining target and reaches its diagonal stand', () => {
    const state = makeState(['#####', '.....', '..d..'])
    state.world.cells.fill(blockToId('bedrock'), 0, state.world.width)
    state.dwarves[0].position = { x: 0, y: 1 }

    const assigned = stepSimulation(state, 1)
    expect(assigned.dwarves[0].task.kind).toBe('dig')
    expect(assigned.dwarves[0].task.target).toEqual({ x: 2, y: 2 })
    expect(assigned.dwarves[0].task.path).toEqual([{ x: 1, y: 1 }])

    const moved = stepSimulation(assigned, 1)
    expect(moved.dwarves[0].position).toEqual({ x: 1, y: 1 })
    expect(moved.dwarves[0].task.kind).toBe('dig')
  })

  it('completes a diagonal dig instead of invalidating it', () => {
    const state = makeState(['#####', '.....', '..d..'])
    state.world.cells.fill(blockToId('bedrock'), 0, state.world.width)

    const result = stepSimulation(state, 6)

    expect(result.totalCleared).toBe(1)
    expect(blockAt(result.world, 2 * result.world.width + 2)).toBe('air')
  })

  it('lands a dwarf after a one-cell emergency support drop', () => {
    const result = stepSimulation(makeEmergencyDropState(1), 6)

    expect(result.totalCleared).toBe(1)
    expect(result.dwarves[0].movement).toBe('grounded')
  })

  it('recovers a compact blocked support-chain save without expanding', () => {
    const state = makeEmergencyDropState(1)
    state.safety = {
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'no-safe-work',
    }
    state.constructionPolicy = 'expand'

    const result = stepSimulation(state, 20)

    expect(result.totalCleared).toBe(1)
    expect(result.safety.phase).toBe('operational')
    expect(result.constructionOrders).not.toContainEqual(
      expect.objectContaining({ type: 'outpost' }),
    )
  })

  it('does not allow a support-breaking dig to fall three cells', () => {
    const result = stepSimulation(makeEmergencyDropState(3), 20)

    expect(result.totalCleared).toBe(0)
    expect(result.dwarves[0].task.kind).toBe('idle')
  })

  it('does not count assignment alone as watchdog progress', () => {
    const result = stepSimulation(makeState(['.....', '..d..', '.....']), 1)

    expect(result.dwarves[0].task.kind).toBe('dig')
    expect(result.safety.noProgressTicks).toBe(1)
  })

  it('reports completed when every solid block is air', () => {
    const initial = makeState(['.....', '.....', '.....'])

    expect(stepSimulation(initial, 1).completed).toBe(true)
  })

  it('does not report completion while a construction plan remains', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.id !== 'bridge-3',
    )
    state.world.buildings.push({
      id: 'pending-ladder',
      type: 'ladder',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
      {
        id: 'pending-ladder-order',
        buildingId: 'pending-ladder',
        type: 'ladder',
        required: { stone: 1 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'policy',
      },
    ]

    expect(stepSimulation(state, 1).completed).toBe(false)
  })

  it('applies tool and movement upgrades to active dwarves', () => {
    const toolState = makeState(['.....', '..d..', '.....'])
    const upgradedToolState = {
      ...toolState,
      upgrades: { ...toolState.upgrades, toolPower: 2 },
    }
    expect(stepSimulation(upgradedToolState, 2).totalCleared).toBe(1)

    const movementState = makeState(['........', '.....d..', '........'])
    const upgradedMovementState = {
      ...movementState,
      upgrades: { ...movementState.upgrades, moveSpeed: 2 },
    }
    const moved = stepSimulation(upgradedMovementState, 2)
    expect(moved.dwarves[0].position.x).toBe(4)
  })

  it('deposits the whole load in one trip', () => {
    const initial = makeState(['.....', '.....', '.....'])
    const dwarf = {
      ...initial.dwarves[0],
      position: { x: 1, y: 1 },
      carrying: 'dirt' as const,
      carryingCount: 3,
      task: {
        kind: 'haul' as const,
        target: { x: 1, y: 1 },
        path: [],
        progress: 0,
        block: 'dirt' as const,
        buildingId: 'stockpile-1',
      },
    }

    const result = stepSimulation({ ...initial, dwarves: [dwarf] }, 1)

    expect(result.inventory.dirt).toBe(3)
    expect(result.dwarves[0].carrying).toBeNull()
  })

  it('redirects an in-flight load if its destination fills before arrival', () => {
    const state = makeState(['######', '......', '......'])
    const full = state.world.buildings[state.world.buildings.length - 1]
    full.storage = { capacity: 1, inventory: { stone: 1 } }
    const depot = {
      ...full,
      id: 'depot-overflow',
      type: 'depot' as const,
      position: { x: 3, y: 1 },
      storage: { capacity: 24, inventory: {} },
    }
    state.world.buildings.push(depot)
    state.dwarves[0] = {
      ...state.dwarves[0],
      carrying: 'dirt',
      carryingCount: 3,
      task: {
        kind: 'haul',
        target: full.position,
        path: [],
        progress: 0,
        block: 'dirt',
        buildingId: full.id,
      },
    }

    const result = stepSimulation(state, 4)

    expect(result.inventory.dirt).toBe(3)
    expect(result.dwarves[0].carrying).toBeNull()
    expect(
      result.world.buildings.find(({ id }) => id === depot.id)?.storage,
    ).toMatchObject({ inventory: { dirt: 3 } })
  })

  it('hauls as soon as the satchel is full', () => {
    const initial = makeState(['#####', '.....', '..d..'])
    const target = { x: 2, y: 2 }
    const ready = (carryingCount: number) => ({
      ...initial,
      dwarves: [
        {
          ...initial.dwarves[0],
          position: { x: 1, y: 2 },
          carrying: 'dirt' as const,
          carryingCount,
          task: {
            kind: 'dig' as const,
            target,
            path: [],
            progress: DIG_DURATION.dirt - 1,
          },
        },
      ],
    })

    const full = advanceDig(
      ready(BASE_CARRY_CAPACITY - 1),
      ready(BASE_CARRY_CAPACITY - 1).dwarves[0],
    )
    expect(full.dwarf.carryingCount).toBe(BASE_CARRY_CAPACITY)
    expect(full.dwarf.task.kind).toBe('haul')

    const partial = advanceDig(ready(1), ready(1).dwarves[0])
    expect(partial.dwarf.carryingCount).toBe(2)
    expect(partial.dwarf.task.kind).toBe('idle')
  })

  it('keeps a support block when another dwarf would lose its storage route', () => {
    const state = makeState(['######', '...##.', '......'])
    state.world.buildings = [
      ...state.world.buildings.filter(({ type }) => type === 'stockpile'),
      {
        id: 'route-ladder',
        type: 'ladder',
        position: { x: 2, y: 2 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'completed',
      },
    ]
    const target = { x: 3, y: 1 }
    const miner = {
      ...state.dwarves[0],
      position: { x: 2, y: 1 },
      task: {
        kind: 'dig' as const,
        target,
        path: [],
        progress: DIG_DURATION.dirt - 1,
      },
    }
    const coworker = {
      ...state.dwarves[0],
      id: 'dwarf-2',
      position: { x: 4, y: 2 },
    }

    const alone = advanceDig({ ...state, dwarves: [miner] }, miner)
    expect(alone.minedBlock).toBe('dirt')

    const together = advanceDig({ ...state, dwarves: [miner, coworker] }, miner)
    expect(together.minedBlock).toBeNull()
    expect(together.world).toBe(state.world)
  })

  it('protects a coworker during the ticks before a return ladder is anchored', () => {
    const state = makeState(['#####', '#####', '###..', '.....'])
    state.world.buildings = state.world.buildings
      .filter(({ type }) => type === 'stockpile')
      .map((building) => ({ ...building, position: { x: 0, y: 3 } }))
    state.inventory.dirt = 1
    const miner = {
      ...state.dwarves[0],
      position: { x: 1, y: 3 },
      task: {
        kind: 'dig' as const,
        target: { x: 1, y: 2 },
        path: [],
        progress: DIG_DURATION.dirt - 1,
      },
    }
    const coworker = {
      ...state.dwarves[0],
      id: 'dwarf-2',
      position: { x: 2, y: 3 },
    }

    const alone = advanceDig({ ...state, dwarves: [miner] }, miner)
    expect(alone.dwarf.task).toMatchObject({
      kind: 'anchor',
      target: miner.position,
    })

    const together = advanceDig({ ...state, dwarves: [miner, coworker] }, miner)
    expect(together.minedBlock).toBeNull()
  })

  it.each(['under-construction', 'completed'] as const)(
    'keeps the route to a frontier depot %s open',
    (construction) => {
      const state = makeState([
        '################',
        '...############.',
        '................',
      ])
      state.world.buildings = [
        ...state.world.buildings.filter(({ type }) => type === 'stockpile'),
        {
          id: 'route-ladder',
          type: 'ladder',
          position: { x: 2, y: 2 },
          width: 1,
          height: 1,
          level: 1,
          construction: 'completed',
        },
        {
          id: 'depot-frontier-1',
          type: 'depot',
          position: { x: 13, y: 2 },
          width: 1,
          height: 1,
          level: 1,
          construction,
          ...(construction === 'completed' && {
            storage: { capacity: 24, inventory: {} },
          }),
        },
      ]
      if (construction === 'under-construction') {
        state.constructionOrders = [
          {
            id: 'depot-frontier-1-order',
            buildingId: 'depot-frontier-1',
            type: 'depot',
            required: { stone: 4 },
            reserved: { stone: 3 },
            delivered: { stone: 1 },
            progress: 1,
            reason: 'capacity',
          },
        ]
      }
      const miner = {
        ...state.dwarves[0],
        position: { x: 2, y: 1 },
        task: {
          kind: 'dig' as const,
          target: { x: 3, y: 1 },
          path: [],
          progress: DIG_DURATION.dirt - 1,
        },
      }
      state.dwarves = [miner]

      expect(advanceDig(state, miner).minedBlock).toBeNull()

      const ordinaryDepot = {
        ...state,
        world: {
          ...state.world,
          buildings: state.world.buildings.map((building) =>
            building.id === 'depot-frontier-1'
              ? { ...building, id: 'depot-1' }
              : building,
          ),
        },
        constructionOrders: state.constructionOrders.map((order) => ({
          ...order,
          id: 'depot-1-order',
          buildingId: 'depot-1',
        })),
      }
      expect(advanceDig(ordinaryDepot, miner).minedBlock).toBe('dirt')
    },
  )

  it('preserves the world reference during movement-only ticks', () => {
    const initial = makeState(['........', '.....d..', '........'])
    const assigned = stepSimulation(initial, 1)
    const moved = stepSimulation(assigned, 1)

    expect(moved.world).toBe(assigned.world)
    expect(moved.world.cells).toBe(assigned.world.cells)
  })

  it('drops a dwarf onto the nearest supported cell when support is removed', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings
      .filter((building) => building.position.x !== 2)
      .concat({
        id: 'floor-2',
        type: 'bridge',
        position: { x: 2, y: 0 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'completed',
      })
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 2, y: 2 },
    }

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].position).toEqual({ x: 2, y: 1 })
    expect(result.dwarves[0].movement).toBe('falling')
  })

  it('retries emergency recovery for a grounded stranded task', () => {
    const state = makeState(['#####', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      ({ id }) => id === 'stockpile-1' || id === 'bridge-2',
    )
    state.world.stockpile = { x: 0, y: 1 }
    const stockpile = state.world.buildings.find(
      ({ id }) => id === 'stockpile-1',
    )
    if (stockpile) stockpile.position = state.world.stockpile
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 2, y: 2 },
      movement: 'grounded',
      task: {
        kind: 'idle',
        path: [],
        progress: 0,
        purpose: 'recovery',
        recoveryReason: 'stranded',
      },
    }
    state.inventory.dirt = 1
    state.safety = { phase: 'operational', emergencyStone: 1 }

    const result = stepSimulation(state, 1)

    expect(result.world.buildings).toContainEqual(
      expect.objectContaining({
        type: 'ladder',
        position: { x: 2, y: 2 },
        construction: 'completed',
      }),
    )
    expect(result.dwarves[0].task).toEqual(
      expect.objectContaining({
        kind: 'haul',
        purpose: 'recovery',
        recoveryReason: 'stranded',
      }),
    )
    expect(result.safety.emergencyStone).toBe(0)
  })

  it('returns a grounded stranded dwarf to ordinary work without rescue resources', () => {
    const state = makeState(['#####', '.....', '..d..'])
    state.world.cells.fill(blockToId('bedrock'), 0, state.world.width)
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 1, y: 1 },
      movement: 'grounded',
      task: {
        kind: 'idle',
        path: [],
        progress: 0,
        purpose: 'recovery',
        recoveryReason: 'stranded',
      },
    }
    state.safety = { phase: 'operational', emergencyStone: 0 }

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].task).toEqual(
      expect.objectContaining({
        kind: 'dig',
        target: { x: 2, y: 2 },
      }),
    )
  })

  it('rescues a truly stranded dwarf from stocked common material without emergency reserve', () => {
    const result = stepSimulation(makeStrandedStockRecoveryState(), 1)

    expect(result.world.buildings).toContainEqual(
      expect.objectContaining({
        type: 'ladder',
        position: { x: 2, y: 2 },
        construction: 'completed',
      }),
    )
    expect(result.dwarves[0]?.task).toEqual(
      expect.objectContaining({
        kind: 'haul',
        purpose: 'recovery',
        recoveryReason: 'stranded',
      }),
    )
    expect(result.inventory.dirt).toBe(0)
    expect(result.safety.emergencyStone).toBe(0)
  })

  it('preserves the emergency reserve when excess common material is stocked', () => {
    const state = makeStrandedStockRecoveryState()
    state.inventory.dirt = 2
    state.safety.emergencyStone = 1

    const result = stepSimulation(state, 1)

    expect(result.inventory.dirt).toBe(1)
    expect(result.safety.emergencyStone).toBe(1)
  })

  it('reports a stalled stranded dwarf while another dwarf is still working', () => {
    const result = stepSimulation(makeStrandedStockRecoveryState(true), 20)

    expect(result.dwarves[0]?.noProgressTicks).toBeGreaterThanOrEqual(20)
    expect(result.safety).toEqual(
      expect.objectContaining({
        phase: 'blocked',
        blockedReason: 'awaiting-recovery',
      }),
    )
  })

  it('does not assign the only-support block below a dwarf as a dig', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) =>
        building.position.x !== state.dwarves[0].position.x ||
        building.position.y !== state.dwarves[0].position.y,
    )
    state.world.cells[1] = blockToId('dirt')

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].task.kind).toBe('idle')
    expect(blockAt(result.world, 1)).toBe('dirt')
  })

  it('chooses safe work over a deeper unsafe target', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.cells[1] = blockToId('dirt')
    state.world.cells[1 * state.world.width + 2] = blockToId('dirt')

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].task.target).toEqual({ x: 2, y: 1 })
  })

  it('creates one deduplicated access request for unsafe valuable work', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) =>
        building.position.x !== state.dwarves[0].position.x ||
        building.position.y !== state.dwarves[0].position.y,
    )
    state.world.cells[1] = blockToId('dirt')

    const result = stepSimulation(state, 2)

    expect(result.accessRequests).toHaveLength(1)
    expect(result.accessRequests[0]).toEqual(
      expect.objectContaining({
        target: { x: 1, y: 0 },
        status: 'open',
      }),
    )
  })

  it('reopens a resolved access request when the target becomes unsafe again', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) =>
        building.position.x !== state.dwarves[0].position.x ||
        building.position.y !== state.dwarves[0].position.y,
    )
    state.world.cells[1] = blockToId('dirt')
    const created = stepSimulation(state, 1)
    expect(created.accessRequests).toHaveLength(1)
    const resolved = {
      ...created,
      dwarves: created.dwarves.map((dwarf) => ({
        ...dwarf,
        task: { kind: 'idle' as const, path: [], progress: 0 },
        carrying: null,
      })),
      accessRequests: created.accessRequests.map((request) => ({
        ...request,
        status: 'resolved' as const,
      })),
    }

    const result = stepSimulation(resolved, 1)

    expect(result.accessRequests[0]).toEqual(
      expect.objectContaining({ status: 'open' }),
    )
  })

  it('assigns a safe side dig as access work before the unsafe target', () => {
    const state = makeState(['.....', '.....', '.....'])
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )
    if (!stockpile) throw new Error('stockpile missing')
    stockpile.position = { x: 0, y: 1 }
    state.world.stockpile = { x: 0, y: 1 }
    state.world.buildings = state.world.buildings.filter(
      (building) => building.type === 'stockpile' || building.position.x !== 1,
    )
    state.world.cells[1] = blockToId('dirt')
    state.world.cells[1 * state.world.width + 2] = blockToId('dirt')

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].task.target).toEqual({ x: 2, y: 1 })
    expect(result.dwarves[0].task.purpose).toBe('access')
  })

  it('does not clear a target when storage is unreachable or full', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.cells[1 * state.world.width + 2] = blockToId('dirt')
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )
    if (!stockpile?.storage) throw new Error('stockpile storage missing')
    stockpile.storage = { capacity: 0, inventory: {} }

    const result = stepSimulation(state, 1)

    expect(blockAt(result.world, 1 * result.world.width + 2)).toBe('dirt')
    expect(result.dwarves[0].task.kind).toBe('idle')
  })

  it('keeps carried material in recovery when storage cannot accept it', () => {
    const state = makeState(['.....', '.....', '.....'])
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )
    if (!stockpile?.storage) throw new Error('stockpile storage missing')
    stockpile.storage = { capacity: 0, inventory: {} }
    state.dwarves[0] = {
      ...state.dwarves[0],
      carrying: 'dirt',
      task: {
        kind: 'haul',
        target: { x: 1, y: 1 },
        path: [],
        progress: 0,
        block: 'dirt',
        buildingId: 'stockpile-1',
      },
    }

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].carrying).toBe('dirt')
    expect(result.dwarves[0].task.purpose).toBe('recovery')
    expect(result.dwarves[0].task.recoveryReason).toBe('storage-route')
  })

  it('uses carried stone to place an anchored emergency ladder before recovery', () => {
    const state = makeState(['ddddd', '..d..', '....d'])
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )
    if (!stockpile) throw new Error('stockpile missing')
    state.world.buildings = [
      { ...stockpile, position: { x: 1, y: 2 }, width: 1, height: 1 },
    ]
    state.world.stockpile = { x: 1, y: 2 }
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 3, y: 1 },
      carrying: 'stone',
      task: {
        kind: 'haul',
        path: [],
        progress: 0,
        block: 'stone',
        purpose: 'recovery',
        recoveryReason: 'storage-route',
      },
    }

    const result = stepSimulation(state, 1)

    expect(result.world.buildings).toContainEqual(
      expect.objectContaining({
        type: 'ladder',
        position: { x: 3, y: 2 },
        construction: 'completed',
      }),
    )
    expect(result.dwarves[0].carrying).toBeNull()
    expect(result.dwarves[0].task.kind).toBe('haul')
  })

  it('uses carried dirt to place an anchored emergency ladder before recovery', () => {
    const state = makeState(['ddddd', '..d..', '....d'])
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )
    if (!stockpile) throw new Error('stockpile missing')
    state.world.buildings = [
      { ...stockpile, position: { x: 1, y: 2 }, width: 1, height: 1 },
    ]
    state.world.stockpile = { x: 1, y: 2 }
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 3, y: 1 },
      carrying: 'dirt',
      task: {
        kind: 'haul',
        path: [],
        progress: 0,
        block: 'dirt',
        purpose: 'recovery',
        recoveryReason: 'storage-route',
      },
    }

    const result = stepSimulation(state, 1)

    expect(result.world.buildings).toContainEqual(
      expect.objectContaining({
        type: 'ladder',
        construction: 'completed',
      }),
    )
    expect(result.dwarves[0].carrying).toBeNull()
  })

  it('leaves bootstrap only after the starter haul loop has cleared enough work', () => {
    const state = makeState(['.....', '..d..', '.....'])
    state.safety = { phase: 'bootstrap', emergencyStone: 1 }
    state.totalCleared = 4

    expect(stepSimulation(state, 1).safety.phase).toBe('operational')
  })

  it('reports a waiting-for-stone deadlock instead of assigning unsafe work', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.safety = { phase: 'operational', emergencyStone: 0 }
    state.inventory.stone = 0
    state.accessRequests = [
      {
        id: 'access-waiting',
        target: { x: 4, y: 0 },
        failure: 'support',
        priority: 10,
        worldRevision: 0,
        status: 'open',
        blockedReason: 'waiting-for-stone',
      },
    ]
    state.world.cells.fill(blockToId('air'))
    state.world.cells[1 * state.world.width + 4] = blockToId('air')
    state.world.cells[4] = blockToId('dirt')
    state.world.buildings = state.world.buildings.filter(
      (building) => building.type === 'stockpile' || building.position.x !== 4,
    )
    state.dwarves[0].position = { x: 4, y: 1 }

    const result = stepSimulation(state, 1)

    expect(result.safety).toEqual({
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'waiting-for-stone',
      noProgressTicks: 1,
    })
  })

  it('bounds a bootstrap deadlock instead of leaving the colony in bootstrap forever', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.dwarves = []
    state.safety = { phase: 'bootstrap', emergencyStone: 1 }
    state.world.cells[0] = blockToId('dirt')

    const result = stepSimulation(state, 3)

    expect(result.safety).toEqual({
      phase: 'blocked',
      emergencyStone: 1,
      blockedReason: 'no-safe-work',
      noProgressTicks: 3,
    })
  })

  it('reports a storage deadlock separately from terrain access', () => {
    const state = makeState(['.....', '.....', '.....'])
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )
    if (!stockpile?.storage) throw new Error('stockpile storage missing')
    stockpile.storage = { capacity: 0, inventory: {} }
    state.world.cells[1 * state.world.width + 2] = blockToId('dirt')

    const result = stepSimulation(state, 1)

    expect(result.accessRequests).toEqual([])
    expect(result.safety).toEqual({
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'storage-full',
      noProgressTicks: 1,
    })
  })

  it('reports missing materials for a non-access construction order', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.id !== 'bridge-3',
    )
    state.world.buildings.push({
      id: 'unfunded-ladder',
      type: 'ladder',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
      {
        id: 'unfunded-ladder-order',
        buildingId: 'unfunded-ladder',
        type: 'ladder',
        required: { stone: 1 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'policy',
      },
    ]

    const result = stepSimulation(state, 1)

    expect(result.safety.blockedReason).toBe('waiting-for-material')
  })

  it('does not let a blocked state plan new expansion work', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.id !== 'bridge-4' && building.id !== 'bridge-5',
    )
    state.world.cells[4] = blockToId('stone')
    state.world.cells[5] = blockToId('stone')
    state.safety = {
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'no-safe-work',
    }
    state.constructionPolicy = 'expand'
    state.inventory.stone = 12

    const result = stepSimulation(state, 1)

    expect(result.constructionOrders).toEqual([])
  })

  it('plans existing access recovery while blocked but skips new outposts', () => {
    const state = makeState(['#####', '.....', '.....', '..d..'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.type !== 'bridge' || building.position.x !== 2,
    )
    state.world.buildings.push({
      id: 'completed-ladder',
      type: 'ladder',
      position: { x: 2, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed',
    })
    state.inventory.dirt = 1
    state.accessRequests = [
      {
        id: 'blocked-access',
        target: { x: 2, y: 3 },
        failure: 'support',
        priority: 10,
        worldRevision: 0,
        status: 'open',
      },
    ]
    state.safety = {
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'no-safe-work',
    }
    state.constructionPolicy = 'expand'

    const result = stepSimulation(state, 1)

    expect(result.constructionOrders).toContainEqual(
      expect.objectContaining({
        type: 'ladder',
        reason: 'access',
        accessRequestId: 'blocked-access',
      }),
    )
    expect(result.constructionOrders).not.toContainEqual(
      expect.objectContaining({ type: 'outpost' }),
    )
  })

  it('allows a blocked storage-full state to plan a capacity depot', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.type !== 'bridge' || building.position.x > 1,
    )
    const stockpile = state.world.buildings.find(
      (building) => building.type === 'stockpile',
    )
    if (!stockpile?.storage) throw new Error('fixture stockpile missing')
    stockpile.storage = { capacity: 120, inventory: { stone: 120 } }
    state.inventory.stone = 120
    state.safety = {
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'storage-full',
    }

    const result = stepSimulation(state, 1)

    expect(result.constructionOrders[0]).toEqual(
      expect.objectContaining({ type: 'depot', reason: 'capacity' }),
    )
  })

  it('skips an unreachable access order when a reachable depot can be built', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.id !== 'bridge-2' && building.id !== 'bridge-3',
    )
    state.world.cells[2] = blockToId('bedrock')
    state.world.cells[1 * state.world.width + 3] = blockToId('bedrock')
    state.world.cells[0 * state.world.width + 4] = blockToId('bedrock')
    state.world.cells[2 * state.world.width + 4] = blockToId('bedrock')
    state.world.cells[2 * state.world.width + 3] = blockToId('bedrock')
    state.world.buildings.push(
      {
        id: 'unreachable-access-ladder',
        type: 'ladder',
        position: { x: 4, y: 1 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'under-construction',
      },
      {
        id: 'reachable-depot',
        type: 'depot',
        position: { x: 2, y: 1 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'planned',
      },
    )
    state.accessRequests = [
      {
        id: 'unreachable-access',
        target: { x: 4, y: 0 },
        failure: 'support',
        priority: 10,
        worldRevision: 0,
        status: 'open',
      },
    ]
    state.constructionOrders = [
      {
        id: 'unreachable-access-order',
        buildingId: 'unreachable-access-ladder',
        type: 'ladder',
        required: { dirt: 1 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'access',
        accessRequestId: 'unreachable-access',
      },
      {
        id: 'reachable-depot-order',
        buildingId: 'reachable-depot',
        type: 'depot',
        required: { stone: 4 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'capacity',
      },
    ]
    state.inventory.dirt = 1
    state.inventory.stone = 4
    state.safety = {
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'storage-full',
    }

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].task).toEqual(
      expect.objectContaining({
        kind: 'build',
        constructionOrderId: 'reachable-depot-order',
      }),
    )
  })

  it('reports an unroutable access request instead of silently idling', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.dwarves = []
    state.world.cells[0] = blockToId('dirt')
    state.accessRequests = [
      {
        id: 'unroutable-access',
        target: { x: 100, y: 100 },
        failure: 'support',
        priority: 10,
        worldRevision: 0,
        status: 'open',
        blockedReason: 'no-builder-route',
      },
    ]

    const result = stepSimulation(state, 1)

    expect(result.safety).toEqual({
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'no-safe-work',
      noProgressTicks: 1,
    })
  })

  it('cancels a stale movement path into unsupported space while preserving cargo', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.id !== 'bridge-2',
    )
    state.dwarves[0] = {
      ...state.dwarves[0],
      carrying: 'dirt',
      task: {
        kind: 'haul',
        target: { x: 2, y: 1 },
        path: [{ x: 2, y: 1 }],
        progress: 0,
        block: 'dirt',
      },
    }

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].position).toEqual({ x: 1, y: 1 })
    expect(result.dwarves[0].carrying).toBe('dirt')
    expect(result.dwarves[0].task.purpose).toBe('recovery')
    expect(result.dwarves[0].task.recoveryReason).toBe('storage-route')
  })

  it('caps open access requests when several dwarves see unsafe work together', () => {
    const state = makeState(['ddddd', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.type === 'stockpile',
    )
    state.dwarves = [0, 2, 3, 4].map((x, index) => ({
      ...state.dwarves[0],
      id: `dwarf-${index + 1}`,
      position: { x, y: 1 },
    }))

    const result = stepSimulation(state, 1)

    expect(
      result.accessRequests.filter((request) => request.status === 'open'),
    ).toHaveLength(3)
  })

  it('trims a legacy pile of open access requests to the active frontier', () => {
    const state = makeState(['ddddd', '.....', '.....'])
    state.dwarves = []
    state.accessRequests = Array.from({ length: 5 }, (_, index) => ({
      id: `legacy-access-${index}`,
      target: { x: index, y: 0 },
      failure: 'storage-route' as const,
      priority: index,
      worldRevision: 0,
      status: 'open' as const,
    }))

    const result = stepSimulation(state, 1)

    expect(
      result.accessRequests.filter((request) => request.status === 'open'),
    ).toHaveLength(3)
    expect(result.accessRequests.map((request) => request.id)).toEqual([
      'legacy-access-2',
      'legacy-access-3',
      'legacy-access-4',
    ])
  })

  it('recovers construction tied to an access request trimmed from the frontier', () => {
    const state = makeState(['ddddd', '.....', '.....'])
    state.dwarves = []
    state.world.buildings = state.world.buildings.filter(
      (building) => building.id !== 'bridge-4',
    )
    state.world.buildings.push({
      id: 'trimmed-ladder',
      type: 'ladder',
      position: { x: 4, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.accessRequests = Array.from({ length: 5 }, (_, index) => ({
      id: `trim-access-${index}`,
      target: { x: index, y: 0 },
      failure: 'storage-route' as const,
      priority: index,
      worldRevision: 0,
      status: 'open' as const,
    }))
    state.constructionOrders = [
      {
        id: 'trimmed-ladder-order',
        buildingId: 'trimmed-ladder',
        type: 'ladder',
        required: { stone: 1 },
        reserved: { stone: 1 },
        delivered: {},
        progress: 0,
        reason: 'access',
        accessRequestId: 'trim-access-0',
      },
    ]

    const result = stepSimulation(state, 1)
    const stockpile = result.world.buildings.find(
      (building) => building.id === 'stockpile-1',
    )

    expect(result.accessRequests.map((request) => request.id)).not.toContain(
      'trim-access-0',
    )
    expect(result.constructionOrders).toEqual([])
    expect(result.world.buildings).not.toContainEqual(
      expect.objectContaining({ id: 'trimmed-ladder' }),
    )
    expect(result.inventory.stone).toBe(1)
    expect(stockpile?.storage?.inventory.stone).toBe(1)
  })

  it('marks a dwarf stranded instead of assigning new mining work', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = []
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 2, y: 2 },
    }

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].movement).toBe('stranded')
    expect(result.dwarves[0].task.purpose).toBe('recovery')
    expect(result.dwarves[0].task.recoveryReason).toBe('stranded')
  })

  it('reserves different exposed targets for dwarves assigned in one tick', () => {
    const initial = makeState(['.....', '..dd.', '.....'])
    const secondDwarf = {
      ...initial.dwarves[0],
      id: 'dwarf-2',
    }
    const twoDwarves = {
      ...initial,
      dwarves: [initial.dwarves[0], secondDwarf],
    }

    const result = stepSimulation(twoDwarves, 1)
    const targets = result.dwarves.map((dwarf) => dwarf.task.target)

    expect(
      new Set(targets.map((target) => `${target?.x}:${target?.y}`)).size,
    ).toBe(2)
  })

  it('assigns a builder and completes a reserved outpost order', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.cells[0] = blockToId('stone')
    state.world.cells[3] = blockToId('stone')
    state.world.cells[4] = blockToId('stone')
    state.inventory.stone = 12
    state.world.buildings = state.world.buildings.filter(
      (building) =>
        building.type !== 'bridge' ||
        (building.position.x !== 3 && building.position.x !== 4),
    )
    state.world.buildings.push({
      id: 'outpost-1',
      type: 'outpost',
      position: { x: 3, y: 1 },
      width: 2,
      height: 2,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
      {
        id: 'outpost-order',
        buildingId: 'outpost-1',
        type: 'outpost',
        required: { stone: 12 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'outpost',
      },
    ]

    const assigned = stepSimulation(state, 2)
    expect(assigned.dwarves[0].task.kind).toBe('build')
    expect(assigned.dwarves[0].carrying).toBe('stone')

    let completed = assigned
    for (let index = 0; index < 200; index += 1) {
      completed = stepSimulation(completed, 1)
      if (completed.constructionOrders.length === 0) break
    }

    expect(completed.constructionOrders).toHaveLength(0)
    expect(completed.world.buildings).toContainEqual(
      expect.objectContaining({
        id: 'outpost-1',
        construction: 'completed',
      }),
    )
  })

  it('assigns a capacity depot before an optional outpost', () => {
    const state = makeState(['.......', '.......', '.......'])
    state.world.cells.fill(blockToId('bedrock'), 0, state.world.width)
    state.world.buildings = state.world.buildings.filter(
      ({ position }) => position.x < 3 || position.x > 5,
    )
    state.world.buildings.push(
      {
        id: 'outpost-optional',
        type: 'outpost',
        position: { x: 3, y: 1 },
        width: 2,
        height: 2,
        level: 1,
        construction: 'planned',
      },
      {
        id: 'depot-capacity',
        type: 'depot',
        position: { x: 5, y: 1 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'planned',
      },
    )
    state.inventory.stone = 16
    state.constructionOrders = [
      {
        id: 'outpost-optional-order',
        buildingId: 'outpost-optional',
        type: 'outpost',
        required: { stone: 12 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'outpost',
      },
      {
        id: 'depot-capacity-order',
        buildingId: 'depot-capacity',
        type: 'depot',
        required: { stone: 4 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'capacity',
      },
    ]

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].task.constructionOrderId).toBe(
      'depot-capacity-order',
    )
  })

  it('assigns common material to a ladder construction order', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.inventory.dirt = 1
    state.world.buildings.push({
      id: 'ladder-1',
      type: 'ladder',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
      {
        id: 'ladder-order',
        buildingId: 'ladder-1',
        type: 'ladder',
        required: { dirt: 1 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'policy',
      },
    ]

    const result = stepSimulation(state, 1)

    expect(result.dwarves[0].carrying).toBe('dirt')
    expect(result.dwarves[0].task.kind).toBe('build')
  })

  it('keeps a multi-material order open until every material is delivered', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      (building) => building.id !== 'bridge-3',
    )
    state.world.buildings.push({
      id: 'multi-ladder',
      type: 'ladder',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 2, y: 1 },
      carrying: 'stone',
      task: {
        kind: 'build',
        target: { x: 2, y: 1 },
        path: [],
        progress: 0,
        block: 'stone',
        buildingId: 'multi-ladder',
        constructionOrderId: 'multi-order',
      },
    }
    state.constructionOrders = [
      {
        id: 'multi-order',
        buildingId: 'multi-ladder',
        type: 'ladder',
        required: { stone: 1, dirt: 1 },
        reserved: { stone: 1 },
        delivered: {},
        progress: 0,
        reason: 'policy',
      },
    ]

    const result = stepSimulation(state, BUILD_TICKS_PER_MATERIAL)

    expect(result.constructionOrders).toHaveLength(1)
    expect(result.constructionOrders[0].delivered.stone).toBe(1)
    expect(result.world.buildings).toContainEqual(
      expect.objectContaining({
        id: 'multi-ladder',
        construction: 'under-construction',
      }),
    )
  })

  it('does not assign one reserved construction unit to multiple dwarves', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings.push({
      id: 'ladder-one-unit',
      type: 'ladder',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
      {
        id: 'ladder-one-unit-order',
        buildingId: 'ladder-one-unit',
        type: 'ladder',
        required: { stone: 1 },
        reserved: { stone: 1 },
        delivered: {},
        progress: 0,
        reason: 'policy',
      },
    ]
    state.dwarves = [0, 1, 2].map((index) => ({
      ...state.dwarves[0],
      id: `builder-${index}`,
    }))

    const result = stepSimulation(state, 1)

    expect(
      result.dwarves.filter((dwarf) => dwarf.task.kind === 'build'),
    ).toHaveLength(1)
    expect(
      result.dwarves.filter((dwarf) => dwarf.carrying === 'stone'),
    ).toHaveLength(1)
  })

  it('returns carried construction material when its order disappears', () => {
    const state = makeState(['.....', '.....', '.....'])
    state.world.buildings.push({
      id: 'ladder-cancelled',
      type: 'ladder',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
      {
        id: 'ladder-cancelled-order',
        buildingId: 'ladder-cancelled',
        type: 'ladder',
        required: { stone: 1 },
        reserved: { stone: 1 },
        delivered: {},
        progress: 0,
        reason: 'policy',
      },
    ]

    const assigned = stepSimulation(state, 2)
    const cancelled = {
      ...assigned,
      constructionOrders: [],
    }
    const result = stepSimulation(cancelled, 1)

    expect(result.inventory.stone).toBe(1)
    expect(
      result.world.buildings.find((building) => building.id === 'stockpile-1')
        ?.storage?.inventory.stone,
    ).toBe(1)
    expect(result.dwarves[0].carrying).toBeNull()
  })
})

function makeMiningStall(oreRow = '...I...'): SimulationState {
  const state = makeState(['.......', '.......', '.......', oreRow, '.......'])
  for (let x = 0; x < state.world.width; x += 1) {
    state.world.cells[x] = blockToId('bedrock')
  }
  state.world.cells[2 * state.world.width + 2] = blockToId('bedrock')
  state.world.buildings = state.world.buildings.filter(
    (building) => building.type === 'stockpile',
  )
  return state
}

it('cancels an unsupported access scaffold and refunds its assigned stone once', () => {
  const state = makeMiningStall()
  state.world.buildings.push({
    id: 'lost-anchor',
    type: 'ladder',
    position: { x: 5, y: 2 },
    width: 1,
    height: 1,
    level: 1,
    construction: 'under-construction',
  })
  state.constructionOrders.push({
    id: 'lost-anchor-order',
    buildingId: 'lost-anchor',
    type: 'ladder',
    reason: 'access',
    required: { stone: 1 },
    reserved: { stone: 1 },
    delivered: {},
    progress: 0,
  })
  state.dwarves[0] = {
    ...state.dwarves[0],
    carrying: 'stone',
    task: {
      kind: 'build',
      target: { x: 1, y: 1 },
      path: [],
      progress: 0,
      block: 'stone',
      buildingId: 'lost-anchor',
      constructionOrderId: 'lost-anchor-order',
    },
  }

  const next = stepSimulation(state)
  expect(next.constructionOrders).toEqual([])
  expect(next.world.buildings.map(({ id }) => id)).toEqual(['stockpile-1'])
  expect(next.dwarves[0]).toMatchObject({
    carrying: null,
    task: { kind: 'idle' },
  })
  expect(next.inventory.stone).toBe(1)
  expect(next.world.buildings[0].storage?.inventory.stone).toBe(1)
  expect(next.safety.noProgressTicks).toBe(1)
})

it('builds an access ladder and mines a previously unreachable face when idle', () => {
  const state = makeMiningStall()
  state.inventory.stone = 2
  state.world.buildings[0].storage = { capacity: 120, inventory: { stone: 2 } }
  state.safety.noProgressTicks = 100

  const next = stepSimulation(state, 300)
  expect(next.world.buildings).toContainEqual(
    expect.objectContaining({ type: 'ladder', construction: 'completed' }),
  )
  expect(next.totalCleared).toBe(1)
  expect(next.inventory.iron).toBe(1)
})

it('resolves the access request when one ladder opens a diagonal mining face', () => {
  const state = makeMiningStall('....I..')
  state.inventory.stone = 1
  state.world.buildings[0].storage = { capacity: 120, inventory: { stone: 1 } }
  state.safety.noProgressTicks = 100

  const next = stepSimulation(state, 300)
  expect(
    next.world.buildings.filter(({ type }) => type === 'ladder'),
  ).toHaveLength(1)
  expect(next.totalCleared).toBe(1)
  expect(next.accessRequests).toEqual([
    expect.objectContaining({ target: { x: 4, y: 3 }, status: 'resolved' }),
  ])
  expect(next.completed).toBe(true)
})

it('opens another face for waiting dwarves before an active crew runs out of work', () => {
  const state = makeMiningStall()
  state.tick = 40
  state.inventory.stone = 2
  state.world.buildings[0].storage = { capacity: 120, inventory: { stone: 2 } }
  state.world.cells[state.world.width + 6] = blockToId('iron')
  const dwarf = state.dwarves[0]
  state.dwarves = [
    { ...dwarf, noProgressTicks: 20 },
    { ...dwarf, id: 'waiting', noProgressTicks: 20 },
    {
      ...dwarf,
      id: 'working',
      position: { x: 5, y: 1 },
      task: { kind: 'dig', target: { x: 6, y: 1 }, path: [], progress: 1 },
    },
  ]

  const planned = planFrontierRecovery(state)
  expect(planned.accessRequests).toContainEqual(
    expect.objectContaining({ target: { x: 3, y: 3 }, status: 'open' }),
  )
  expect(planned.constructionOrders).toContainEqual(
    expect.objectContaining({ type: 'ladder', reason: 'access' }),
  )
  expect(planFrontierRecovery(planned)).toBe(planned)
})

it('clears a stranded task when a grounded dwarf already has a route to storage', () => {
  const state = makeState(['.....', '.....', '.....'])
  state.dwarves[0] = {
    ...state.dwarves[0],
    noProgressTicks: 100,
    task: {
      kind: 'idle',
      path: [],
      progress: 0,
      purpose: 'recovery',
      recoveryReason: 'stranded',
    },
  }
  state.safety = {
    phase: 'blocked',
    blockedReason: 'awaiting-recovery',
    emergencyStone: 0,
  }

  const next = stepSimulation(state)
  expect(next.dwarves[0].task).toEqual({ kind: 'idle', path: [], progress: 0 })
  expect(next.safety.phase).toBe('operational')
  expect(next.world.buildings).toEqual(state.world.buildings)
})

it('cancels an unsupported outpost and returns delivered and carried materials once', () => {
  const state = makeState(['.......', '.......', '.......', '.......'])
  state.world.buildings = state.world.buildings.filter(
    ({ id }) => id !== 'bridge-5',
  )
  state.world.buildings.push({
    id: 'unsupported-outpost',
    type: 'outpost',
    position: { x: 4, y: 2 },
    width: 2,
    height: 2,
    level: 1,
    construction: 'under-construction',
  })
  state.constructionOrders = [
    {
      id: 'unsupported-outpost-order',
      buildingId: 'unsupported-outpost',
      type: 'outpost',
      required: { stone: 12 },
      reserved: { stone: 1 },
      delivered: { stone: 2 },
      progress: 2,
      reason: 'outpost',
    },
  ]
  state.dwarves[0] = {
    ...state.dwarves[0],
    position: { x: 4, y: 1 },
    carrying: 'stone',
    task: {
      kind: 'build',
      target: { x: 4, y: 1 },
      path: [],
      progress: 0,
      block: 'stone',
      buildingId: 'unsupported-outpost',
      constructionOrderId: 'unsupported-outpost-order',
    },
  }

  const next = stepSimulation(state, 2)
  expect(next.constructionOrders).toEqual([])
  expect(
    next.world.buildings.some(({ id }) => id === 'unsupported-outpost'),
  ).toBe(false)
  expect(next.dwarves[0].carrying).toBeNull()
  expect(next.inventory.stone).toBe(3)
})

it('releases a falling builder reservation while retaining the carried stone', () => {
  const state = makeState(['.....', '.....', '.....', '.....'])
  state.world.buildings.push({
    id: 'retained-ladder',
    type: 'ladder',
    position: { x: 1, y: 2 },
    width: 1,
    height: 1,
    level: 1,
    construction: 'planned',
  })
  state.constructionOrders = [
    {
      id: 'retained-ladder-order',
      buildingId: 'retained-ladder',
      type: 'ladder',
      required: { stone: 1 },
      reserved: { stone: 1 },
      delivered: {},
      progress: 0,
      reason: 'policy',
    },
  ]
  state.dwarves[0] = {
    ...state.dwarves[0],
    position: { x: 0, y: 3 },
    carrying: 'stone',
    task: {
      kind: 'build',
      target: { x: 0, y: 3 },
      path: [],
      progress: 0,
      block: 'stone',
      buildingId: 'retained-ladder',
      constructionOrderId: 'retained-ladder-order',
    },
  }

  const next = stepSimulation(state)
  expect(next.dwarves[0]).toMatchObject({
    movement: 'falling',
    carrying: 'stone',
    task: { kind: 'haul', purpose: 'recovery' },
  })
  expect(next.constructionOrders[0].reserved.stone).toBe(0)
  expect(next.inventory.stone).toBe(0)
})

it('prefers nearby construction for recent builders while letting idle miners build when needed', () => {
  const base = makeState(['...........', '...........', '...........'])
  base.world.cells.fill(blockToId('bedrock'), 0, base.world.width)
  base.world.cells[2 * base.world.width + 5] = blockToId('dirt')
  base.inventory.stone = 4
  base.world.buildings = base.world.buildings.filter(
    ({ id }) => id !== 'bridge-2' && id !== 'bridge-8',
  )
  base.world.buildings.push(
    {
      id: 'far-ladder',
      type: 'ladder',
      position: { x: 2, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    },
    {
      id: 'near-ladder',
      type: 'ladder',
      position: { x: 8, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    },
  )
  base.constructionOrders = [
    {
      id: 'far-ladder-order',
      buildingId: 'far-ladder',
      type: 'ladder',
      required: { stone: 1 },
      reserved: { stone: 1 },
      delivered: {},
      progress: 0,
      reason: 'policy',
    },
    {
      id: 'near-ladder-order',
      buildingId: 'near-ladder',
      type: 'ladder',
      required: { stone: 1 },
      reserved: { stone: 1 },
      delivered: {},
      progress: 0,
      reason: 'policy',
    },
  ]

  // A recent builder standing midway prefers the scaffold near its last work position over digging or hopping.
  const builderOnly = stepSimulation({
    ...base,
    dwarves: [
      {
        ...base.dwarves[0],
        position: { x: 5, y: 1 },
        lastRole: 'build',
        lastWorkPosition: { x: 8, y: 1 },
      },
    ],
  })
  expect(builderOnly.dwarves[0].task).toMatchObject({
    kind: 'build',
    constructionOrderId: 'near-ladder-order',
  })

  // When a miner and a recent builder are both idle with a single order, the miner mines and the builder builds.
  const singleOrderState: SimulationState = {
    ...base,
    constructionOrders: [base.constructionOrders[1]],
    dwarves: [
      {
        ...base.dwarves[0],
        id: 'miner-1',
        position: { x: 5, y: 1 },
        lastRole: 'dig',
        lastWorkPosition: { x: 5, y: 2 },
      },
      {
        ...base.dwarves[0],
        id: 'builder-1',
        position: { x: 7, y: 1 },
        lastRole: 'build',
        lastWorkPosition: { x: 8, y: 1 },
      },
    ],
  }
  const paired = stepSimulation(singleOrderState)
  expect(paired.dwarves[0].task.kind).toBe('dig')
  expect(paired.dwarves[1].task).toMatchObject({
    kind: 'build',
    constructionOrderId: 'near-ladder-order',
  })

  // Without an idle recent builder available, an idle miner still picks up construction.
  const minerFallback = stepSimulation({
    ...singleOrderState,
    dwarves: [singleOrderState.dwarves[0]],
  })
  expect(minerFallback.dwarves[0].task).toMatchObject({
    kind: 'build',
    constructionOrderId: 'near-ladder-order',
  })
})

it('keeps urgent access construction and emergency recovery ahead of continuity', () => {
  const accessState = makeState(['...........', '...........', '...........'])
  accessState.world.cells.fill(blockToId('bedrock'), 0, accessState.world.width)
  accessState.world.cells[2 * accessState.world.width + 2] = blockToId('dirt')
  accessState.accessRequests = [
    {
      id: 'access-2:2',
      target: { x: 2, y: 2 },
      failure: 'support',
      priority: 100,
      worldRevision: 0,
      status: 'open',
    },
  ]
  accessState.world.buildings = accessState.world.buildings.filter(
    ({ id }) => id !== 'bridge-2' && id !== 'bridge-8',
  )
  accessState.world.buildings.push(
    {
      id: 'policy-ladder',
      type: 'ladder',
      position: { x: 8, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    },
    {
      id: 'access-ladder',
      type: 'ladder',
      position: { x: 2, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    },
  )
  accessState.constructionOrders = [
    {
      id: 'policy-ladder-order',
      buildingId: 'policy-ladder',
      type: 'ladder',
      required: { stone: 1 },
      reserved: { stone: 1 },
      delivered: {},
      progress: 0,
      reason: 'policy',
    },
    {
      id: 'access-ladder-order',
      buildingId: 'access-ladder',
      type: 'ladder',
      required: { stone: 1 },
      reserved: { stone: 1 },
      delivered: {},
      progress: 0,
      reason: 'access',
      accessRequestId: 'access-2:2',
    },
  ]
  accessState.dwarves[0] = {
    ...accessState.dwarves[0],
    position: { x: 7, y: 1 },
    lastRole: 'build',
    lastWorkPosition: { x: 8, y: 1 },
  }

  const prioritized = stepSimulation(accessState)
  expect(prioritized.dwarves[0].task).toMatchObject({
    kind: 'build',
    constructionOrderId: 'access-ladder-order',
  })

  const recoveryState = makeStrandedStockRecoveryState()
  recoveryState.safety.emergencyStone = 1
  recoveryState.dwarves[0] = {
    ...recoveryState.dwarves[0],
    lastRole: 'dig',
    lastWorkPosition: { x: 1, y: 2 },
  }
  const rescued = stepSimulation(recoveryState)
  expect(rescued.dwarves[0].movement).toBe('grounded')
  expect(rescued.dwarves[0].task).toMatchObject({
    kind: 'haul',
    purpose: 'recovery',
  })
})

it('tracks lastRole and lastWorkPosition across dig, build, and haul completions', () => {
  const digState = makeState(['#####', '.....', '..d..'])
  digState.dwarves[0] = {
    ...digState.dwarves[0],
    position: { x: 1, y: 2 },
    task: {
      kind: 'dig',
      target: { x: 2, y: 2 },
      path: [],
      progress: DIG_DURATION.dirt - 1,
    },
  }
  const dug = advanceDig(digState, digState.dwarves[0])
  expect(dug.dwarf.lastRole).toBe('dig')
  expect(dug.dwarf.lastWorkPosition).toEqual({ x: 2, y: 2 })

  const haulFromDig = stepSimulation({
    ...digState,
    world: dug.world,
    dwarves: [
      {
        ...dug.dwarf,
        position: { x: 1, y: 1 },
        carrying: 'dirt',
        carryingCount: 3,
        task: {
          kind: 'haul',
          target: { x: 1, y: 1 },
          path: [],
          progress: 0,
          block: 'dirt',
          buildingId: 'stockpile-1',
        },
      },
    ],
  })
  expect(haulFromDig.dwarves[0].lastRole).toBe('dig')
  expect(haulFromDig.dwarves[0].lastWorkPosition).toEqual({ x: 2, y: 2 })

  const buildState = makeState(['.....', '.....', '.....'])
  buildState.world.buildings = buildState.world.buildings.filter(
    ({ id }) => id !== 'bridge-3',
  )
  buildState.world.buildings.push({
    id: 'build-track-ladder',
    type: 'ladder',
    position: { x: 3, y: 1 },
    width: 1,
    height: 1,
    level: 1,
    construction: 'planned',
  })
  buildState.constructionOrders = [
    {
      id: 'build-track-order',
      buildingId: 'build-track-ladder',
      type: 'ladder',
      required: { stone: 1 },
      reserved: { stone: 1 },
      delivered: {},
      progress: 0,
      reason: 'policy',
    },
  ]
  buildState.dwarves[0] = {
    ...buildState.dwarves[0],
    position: { x: 2, y: 1 },
    carrying: 'stone',
    lastRole: 'dig',
    lastWorkPosition: { x: 0, y: 2 },
    task: {
      kind: 'build',
      target: { x: 2, y: 1 },
      path: [],
      progress: BUILD_TICKS_PER_MATERIAL - 1,
      block: 'stone',
      buildingId: 'build-track-ladder',
      constructionOrderId: 'build-track-order',
    },
  }
  const built = stepSimulation(buildState)
  expect(built.dwarves[0].lastRole).toBe('build')
  expect(built.dwarves[0].lastWorkPosition).toEqual({ x: 3, y: 1 })
})
