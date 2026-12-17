import { describe, expect, it } from 'vitest'
import { blockToId } from './blocks'
import { BUILD_TICKS_PER_MATERIAL, DIG_DURATION } from './content'
import { stepSimulation } from './engine'
import { EMPTY_EVENTS, type SimulationEvent } from './events'
import { advanceFreight } from './logistics/freight'
import { dispatchSurplus } from './logistics/shipments'
import { advanceWorkshop } from './logistics/workshop'
import { createTopologyKey, findPath } from './pathfinding'
import { createInitialSimulation } from './state'
import {
  type BlockType,
  EMPTY_INVENTORY,
  type SimulationState,
  type World,
} from './types'

function makeFlatWorld(rows: string[]): World {
  const height = rows.length
  const width = rows[0].length
  const blockMap: Record<string, BlockType> = {
    '.': 'air',
    '#': 'dirt',
    S: 'stone',
    I: 'iron',
    R: 'relic',
  }
  const cells = rows.flatMap((row) =>
    [...row].map((cell) => blockToId(blockMap[cell] ?? 'air')),
  )
  return {
    width,
    height,
    cells: Uint8Array.from(cells),
    seed: 'events-fixture',
    runNumber: 1,
    surfaceHeights: Array(width).fill(1),
    biomes: Array(width).fill('meadow'),
    start: { x: 1, y: 1 },
    stockpile: { x: 1, y: 1 },
    topologyKey: createTopologyKey(),
    buildings: [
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
    ],
  }
}

function makeFixtureState(rows: string[]): SimulationState {
  return {
    world: makeFlatWorld(rows),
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

describe('simulation events', () => {
  it('emits dig-hit on progress ticks and block-mined on completion', () => {
    const state = makeFixtureState(['.....', '..I..', '.....'])
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 1, y: 1 },
      task: {
        kind: 'dig',
        target: { x: 2, y: 1 },
        path: [],
        progress: DIG_DURATION.iron - 2,
      },
    }

    const hitStep = stepSimulation(state, 1)
    expect(hitStep.events).toEqual([
      {
        type: 'dig-hit',
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 2, y: 1 },
        block: 'iron',
        progress: DIG_DURATION.iron - 1,
        duration: DIG_DURATION.iron,
      },
    ])

    const breakStep = stepSimulation(hitStep, 1)
    expect(breakStep.events).toEqual([
      {
        type: 'block-mined',
        tick: 2,
        dwarfId: 'dwarf-1',
        position: { x: 2, y: 1 },
        block: 'iron',
        isMineral: true,
      },
    ])
  })

  it('does not emit block-mined or dig-hit when a finishing dig is unsafe', () => {
    const state = makeFixtureState(['.....', '..#..', '.....'])
    // Remove stockpile so assessDigSafety fails storage check.
    state.world.buildings = state.world.buildings.filter(
      ({ id }) => id !== 'stockpile-1',
    )
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 1, y: 1 },
      task: {
        kind: 'dig',
        target: { x: 2, y: 1 },
        path: [],
        progress: DIG_DURATION.dirt - 1,
      },
    }

    const aborted = stepSimulation(state, 1)
    expect(aborted.events).toBe(EMPTY_EVENTS)
    expect(aborted.totalCleared).toBe(0)
  })

  it('emits building-completed when emergency recovery places a ladder', () => {
    const state = makeFixtureState(['#####', '.....', '.....'])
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

    const recovered = stepSimulation(state, 1)
    expect(recovered.events).toEqual([
      {
        type: 'building-completed',
        tick: 1,
        buildingId: 'emergency-ladder-2-2-0',
        buildingType: 'ladder',
        position: { x: 2, y: 2 },
        width: 1,
        height: 1,
      },
    ])
  })

  it('marks non-mineral blocks with isMineral: false and emits block-deposited on haul delivery', () => {
    const state = makeFixtureState(['.....', '..#..', '.....'])
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 1, y: 1 },
      carrying: 'dirt',
      carryingCount: 2,
      task: {
        kind: 'dig',
        target: { x: 2, y: 1 },
        path: [],
        progress: DIG_DURATION.dirt - 1,
      },
    }

    const mined = stepSimulation(state, 1)
    expect(mined.events).toEqual([
      {
        type: 'block-mined',
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 2, y: 1 },
        block: 'dirt',
        isMineral: false,
      },
    ])

    const deposited = stepSimulation(mined, 1)
    expect(deposited.events).toEqual([
      {
        type: 'block-deposited',
        tick: 2,
        dwarfId: 'dwarf-1',
        position: { x: 1, y: 1 },
        buildingId: 'stockpile-1',
        block: 'dirt',
        count: 3,
      },
    ])
  })

  it('emits build-hit during construction and building-completed on finish', () => {
    const state = makeFixtureState(['#####', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      ({ id }) => id !== 'bridge-2',
    )
    state.world.buildings.push({
      id: 'ladder-1',
      type: 'ladder',
      position: { x: 2, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
      {
        id: 'order-1',
        buildingId: 'ladder-1',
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
      position: { x: 2, y: 1 },
      carrying: 'stone',
      task: {
        kind: 'build',
        target: { x: 2, y: 1 },
        path: [],
        progress: 0,
        block: 'stone',
        buildingId: 'ladder-1',
        constructionOrderId: 'order-1',
      },
    }

    const built = stepSimulation(state, BUILD_TICKS_PER_MATERIAL)
    const hits =
      built.events?.filter((event) => event.type === 'build-hit') ?? []
    const completions =
      built.events?.filter((event) => event.type === 'building-completed') ?? []

    expect(hits).toHaveLength(BUILD_TICKS_PER_MATERIAL - 1)
    expect(hits[0]).toEqual({
      type: 'build-hit',
      tick: 1,
      dwarfId: 'dwarf-1',
      position: { x: 2, y: 1 },
      buildingId: 'ladder-1',
      buildingType: 'ladder',
    })
    expect(completions).toEqual([
      {
        type: 'building-completed',
        tick: BUILD_TICKS_PER_MATERIAL,
        buildingId: 'ladder-1',
        buildingType: 'ladder',
        position: { x: 2, y: 1 },
        width: 1,
        height: 1,
      },
    ])
  })

  it('emits build-hit on non-completing material deliveries for multi-material sites', () => {
    const state = makeFixtureState(['#####', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      ({ id }) => id !== 'bridge-3',
    )
    state.world.buildings.push({
      id: 'depot-1',
      type: 'depot',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'under-construction',
    })
    state.constructionOrders = [
      {
        id: 'order-depot',
        buildingId: 'depot-1',
        type: 'depot',
        required: { stone: 2 },
        reserved: { stone: 2 },
        delivered: {},
        progress: 0,
        reason: 'capacity',
      },
    ]
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 2, y: 1 },
      carrying: 'stone',
      task: {
        kind: 'build',
        target: { x: 2, y: 1 },
        path: [],
        progress: BUILD_TICKS_PER_MATERIAL - 1,
        block: 'stone',
        buildingId: 'depot-1',
        constructionOrderId: 'order-depot',
      },
    }

    const firstDelivery = stepSimulation(state, 1)
    expect(firstDelivery.events).toEqual([
      {
        type: 'build-hit',
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 3, y: 1 },
        buildingId: 'depot-1',
        buildingType: 'depot',
      },
    ])
  })

  it('emits build-hit and building-completed when anchoring a return ladder', () => {
    const width = 3
    const height = 6
    const cells = new Array(width * height).fill(blockToId('stone'))
    cells[2 * width + 1] = blockToId('dirt')
    for (const y of [3, 4, 5]) cells[y * width + 1] = blockToId('air')

    const state = makeFixtureState(['...'])
    state.world = {
      ...state.world,
      width,
      height,
      cells: Uint8Array.from(cells),
      surfaceHeights: Array(width).fill(0),
      biomes: Array(width).fill('meadow'),
      start: { x: 1, y: 4 },
      stockpile: { x: 1, y: 4 },
      topologyKey: createTopologyKey(),
      buildings: [
        {
          id: 'stockpile-1',
          type: 'stockpile',
          position: { x: 1, y: 4 },
          width: 1,
          height: 1,
          level: 1,
          construction: 'completed',
          storage: { capacity: 120, inventory: { stone: 1 } },
        },
      ],
    }
    state.inventory = { ...EMPTY_INVENTORY, stone: 1 }
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 1, y: 3 },
      task: {
        kind: 'dig',
        target: { x: 1, y: 2 },
        path: [],
        progress: DIG_DURATION.dirt - 1,
      },
    }

    const minedAndDropped = stepSimulation(state, 1)
    expect(minedAndDropped.events).toEqual([
      {
        type: 'block-mined',
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 1, y: 2 },
        block: 'dirt',
        isMineral: false,
      },
      {
        type: 'dwarf-landed',
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 1, y: 2 },
        fallDistance: 1,
      },
    ])

    const anchored = stepSimulation(minedAndDropped, BUILD_TICKS_PER_MATERIAL)
    expect(
      anchored.events?.filter((event) => event.type === 'build-hit'),
    ).toHaveLength(BUILD_TICKS_PER_MATERIAL - 1)
    expect(anchored.events).toContainEqual({
      type: 'building-completed',
      tick: 1 + BUILD_TICKS_PER_MATERIAL,
      buildingId: 'emergency-ladder-1-3-1',
      buildingType: 'ladder',
      position: { x: 1, y: 3 },
      width: 1,
      height: 1,
    })
  })

  it('emits dwarf-landed when an unsupported dwarf falls onto support', () => {
    const state = makeFixtureState(['.....', '.....', '.....', '.....'])
    state.world.buildings = state.world.buildings.filter(
      ({ id }) => id !== 'bridge-2',
    )
    state.world.buildings.push({
      id: 'landing-bridge',
      type: 'bridge',
      position: { x: 2, y: 0 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed',
    })
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 2, y: 3 },
    }

    const next = stepSimulation(state, 1)
    expect(next.dwarves[0].position).toEqual({ x: 2, y: 1 })
    expect(next.events).toEqual([
      {
        type: 'dwarf-landed',
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 2, y: 1 },
        fallDistance: 2,
      },
    ])
  })

  it('emits shipment-dispatched on surface shipment ticks', () => {
    const state = makeFixtureState(['.....', '.....', '.....'])
    state.dwarves = []
    state.world.buildings[0] = {
      ...state.world.buildings[0],
    }
    const stockpile = state.world.buildings.find(
      ({ id }) => id === 'stockpile-1',
    )
    if (stockpile?.storage) {
      stockpile.storage.inventory = { dirt: 14 }
    }
    state.inventory = { ...EMPTY_INVENTORY, dirt: 14 }
    state.shipments = { mode: 'spoil', shipped: 0 }
    state.tick = 99

    const events: SimulationEvent[] = []
    const direct = dispatchSurplus(state, events)
    expect(direct.shipments?.shipped).toBe(10)
    expect(events).toEqual([
      {
        type: 'shipment-dispatched',
        tick: 100,
        position: { x: 1, y: 1 },
        count: 10,
        buildingId: 'stockpile-1',
      },
    ])

    const stepped = stepSimulation(state, 1)
    expect(stepped.events).toEqual(events)
  })

  it('emits freight-transferred with an isolated route path', () => {
    const width = 20
    const height = 4
    const cells = new Uint8Array(width * height)
    cells.fill(blockToId('stone'), 0, width)
    const state = makeFixtureState(['.....'])
    state.world = {
      ...state.world,
      width,
      height,
      cells,
      surfaceHeights: Array(width).fill(1),
      biomes: Array(width).fill('meadow'),
      start: { x: 1, y: 1 },
      stockpile: { x: 1, y: 1 },
      topologyKey: createTopologyKey(),
      buildings: [
        {
          id: 'stockpile-1',
          type: 'stockpile',
          position: { x: 1, y: 1 },
          width: 1,
          height: 1,
          level: 1,
          construction: 'completed',
          storage: { capacity: 60, inventory: { stone: 10 } },
        },
        {
          id: 'depot-1',
          type: 'depot',
          position: { x: 14, y: 1 },
          width: 1,
          height: 1,
          level: 1,
          construction: 'completed',
          storage: { capacity: 30, inventory: { iron: 8 } },
        },
      ],
    }
    state.dwarves = []
    state.inventory = { ...EMPTY_INVENTORY, stone: 10, iron: 8 }
    state.freight = { enabled: true, moved: 0, depotId: 'depot-1' }
    state.tick = 19

    const events: SimulationEvent[] = []
    const transferred = advanceFreight(state, events)
    expect(transferred.freight?.moved).toBe(8)
    expect(events).toHaveLength(1)
    const event = events[0]
    expect(event).toMatchObject({
      type: 'freight-transferred',
      tick: 20,
      from: { x: 14, y: 1 },
      to: { x: 1, y: 1 },
      count: 8,
    })
    if (event.type === 'freight-transferred') {
      expect(event.path.length).toBeGreaterThan(0)
      expect(event.path[event.path.length - 1]).toEqual({ x: 1, y: 1 })
      // Mutating the event path must not corrupt cached pathfinding routes.
      event.path[0].x = 999
      const cached = findPath(state.world, { x: 14, y: 1 }, { x: 1, y: 1 })
      expect(cached?.[0]).toEqual({ x: 13, y: 1 })
    }
  })

  it('emits workshop-produced on local workshop batch ticks', () => {
    const state = makeFixtureState(['.....', '.....', '.....'])
    state.dwarves = []
    state.world.buildings.push({
      id: 'outpost-1',
      type: 'outpost',
      position: { x: 3, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed',
      storage: { capacity: 48, inventory: { dirt: 10 } },
    })
    state.inventory = { ...EMPTY_INVENTORY, dirt: 10 }
    state.workshop = { enabled: true, produced: 0 }
    state.tick = 49

    const events: SimulationEvent[] = []
    const produced = advanceWorkshop(state, events)
    expect(produced.workshop?.produced).toBe(1)
    expect(events).toEqual([
      {
        type: 'workshop-produced',
        tick: 50,
        position: { x: 3, y: 1 },
        buildingId: 'outpost-1',
        input: 'dirt',
        inputCount: 3,
        outputCount: 1,
      },
    ])
  })

  it('accumulates events across multi-tick stepSimulation and resets on the next call', () => {
    const state = makeFixtureState(['.....', '..S..', '.....'])
    state.dwarves[0] = {
      ...state.dwarves[0],
      position: { x: 1, y: 1 },
      carrying: 'stone',
      carryingCount: 2,
      task: {
        kind: 'dig',
        target: { x: 2, y: 1 },
        path: [],
        progress: DIG_DURATION.stone - 4,
      },
    }

    const batch = stepSimulation(state, 4)
    expect(batch.tick).toBe(4)
    expect(batch.events).toHaveLength(4)
    expect(batch.events?.map((event) => [event.type, event.tick])).toEqual([
      ['dig-hit', 1],
      ['dig-hit', 2],
      ['dig-hit', 3],
      ['block-mined', 4],
    ])

    // Next stepSimulation replaces prior events instead of growing unboundedly.
    const next = stepSimulation(batch, 1)
    expect(next.tick).toBe(5)
    expect(next.events).toEqual([
      {
        type: 'block-deposited',
        tick: 5,
        dwarfId: 'dwarf-1',
        position: { x: 1, y: 1 },
        buildingId: 'stockpile-1',
        block: 'stone',
        count: 3,
      },
    ])

    // A quiet completed world resets to empty events.
    const quiet = stepSimulation({ ...next, completed: true }, 2)
    expect(quiet.events).toBe(EMPTY_EVENTS)
    expect(quiet.events).toEqual([])
  })

  it('emits deterministic events for identical seeds', () => {
    const runA = stepSimulation(
      createInitialSimulation('deterministic-events'),
      40,
    )
    const runB = stepSimulation(
      createInitialSimulation('deterministic-events'),
      40,
    )
    expect(runA.events).toEqual(runB.events)
  })
})
