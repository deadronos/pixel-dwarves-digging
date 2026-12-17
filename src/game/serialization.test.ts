import { describe, expect, it } from 'vitest'
import { blockToId, cellsFromBlocks, encodeCells, idToBlock } from './blocks'
import { getPrimaryStockpile } from './buildings'
import { stepSimulation } from './engine'
import {
  parseSave,
  parseSaveWithMetadata,
  SAVE_VERSION,
  serializeState,
} from './serialization'
import { createInitialSimulation } from './state'
import { EMPTY_INVENTORY, type SimulationState } from './types'

/** Serializes like schema 4: Uint8Array cells become `{ block, biome }[]`. */
function legacyJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) =>
    item instanceof Uint8Array
      ? Array.from(item, (id) => ({ block: idToBlock(id), biome: 'meadow' }))
      : item,
  )
}

function makeState(): SimulationState {
  return {
    world: {
      width: 2,
      height: 2,
      cells: Uint8Array.from([
        blockToId('air'),
        blockToId('dirt'),
        blockToId('air'),
        blockToId('stone'),
      ]),
      seed: 'round-trip',
      runNumber: 3,
      surfaceHeights: [1, 1],
      biomes: ['meadow', 'meadow'],
      start: { x: 0, y: 0 },
      stockpile: { x: 0, y: 0 },
      buildings: [],
    },
    dwarves: [],
    inventory: { ...EMPTY_INVENTORY, dirt: 3 },
    policy: {
      workPreference: 'deepest-first',
      haulingPreference: 'finish-current-route',
      materialPriority: {
        coal: true,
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
    tick: 12,
    totalCleared: 3,
    completed: false,
    discoveredRelics: 0,
    prestigeCurrency: 7,
    upgrades: {
      toolPower: 0,
      moveSpeed: 0,
      satchel: 1,
      extraBunks: 0,
      prospecting: 0,
    },
  }
}

describe('serialization', () => {
  it('round-trips a complete simulation state through JSON', () => {
    const original = makeState()

    expect(parseSave(serializeState(original))).toEqual({ state: original })
  })

  it('opens a fixed schema-five terrain payload with every historical block ID', () => {
    const original = makeState()
    const parsed = parseSave(
      JSON.stringify({
        schemaVersion: 5,
        state: {
          ...original,
          world: {
            ...original.world,
            width: 6,
            height: 3,
            biomes: Array(6).fill('meadow'),
            surfaceHeights: Array(6).fill(1),
            cells: 'AAECAwQFBgcICQoLDA0ODxAR',
          },
        },
      }),
    )

    expect(
      'state' in parsed && Array.from(parsed.state.world.cells, idToBlock),
    ).toEqual([
      'air',
      'bedrock',
      'grass',
      'dirt',
      'sand',
      'sandstone',
      'red-stone',
      'snow',
      'packed-soil',
      'ice',
      'mushroom',
      'loam',
      'clay',
      'stone',
      'coal',
      'iron',
      'crystal',
      'relic',
    ])
  })

  it('round-trips the state immediately after depositing a full satchel', () => {
    const original = createInitialSimulation('serialized-delivery')
    const stockpile = original.world.stockpile
    original.dwarves[0] = {
      ...original.dwarves[0],
      position: stockpile,
      carrying: 'stone',
      carryingCount: 3,
      task: {
        kind: 'haul',
        target: stockpile,
        path: [],
        progress: 0,
        block: 'stone',
        buildingId: 'stockpile-1',
      },
    }
    const delivered = stepSimulation(original)
    expect(delivered.inventory.stone).toBe(5)
    expect(delivered.dwarves[0].carrying).toBeNull()
    expect(delivered.dwarves[0].carryingCount).toBeUndefined()
    expect(parseSave(serializeState(delivered))).toMatchObject({
      state: { tick: 1, inventory: { stone: 5 } },
    })
  })

  it('loads older saves left with an empty dwarf and a stale satchel count', () => {
    const original = createInitialSimulation('stale-satchel-count')
    original.dwarves[0] = { ...original.dwarves[0], carryingCount: 3 }

    const parsed = parseSave(serializeState(original))

    expect('state' in parsed).toBe(true)
    if ('state' in parsed) {
      expect(parsed.state.dwarves[0].carrying).toBeNull()
      expect(parsed.state.dwarves[0].carryingCount).toBeUndefined()
    }
  })

  it('repairs an older builder save that retained its previous satchel count', () => {
    const initial = createInitialSimulation('stale-builder-count')
    const stockpile = getPrimaryStockpile(initial.world)
    if (!stockpile?.storage) throw new Error('fixture stockpile missing')
    stockpile.storage.inventory.stone = 100
    initial.inventory.stone = 100

    // Placing, funding, and assigning the depot use the same path as a run.
    const original = stepSimulation(initial)
    const builderIndex = original.dwarves.findIndex(
      ({ task }) => task.kind === 'build',
    )
    expect(builderIndex).toBeGreaterThanOrEqual(0)
    original.dwarves[builderIndex].carryingCount = 3

    const parsed = parseSave(serializeState(original))

    expect('state' in parsed).toBe(true)
    if ('state' in parsed) {
      expect(parsed.state.dwarves[builderIndex]).toMatchObject({
        carrying: 'stone',
        task: { kind: 'build' },
      })
      expect(parsed.state.dwarves[builderIndex].carryingCount).toBeUndefined()
    }
  })

  it('loads an empty dwarf returning to the stockpile after rescue', () => {
    const original = createInitialSimulation('empty-recovery-haul')
    original.dwarves[0].task = {
      kind: 'haul',
      path: [],
      progress: 0,
      target: original.world.stockpile,
      buildingId: 'stockpile-1',
      purpose: 'recovery',
      recoveryReason: 'stranded',
    }
    const parsed = parseSave(serializeState(original))

    expect(parsed).toMatchObject({ state: { dwarves: original.dwarves } })
  })

  it('migrates a schema-two world to schema three with a bedrock floor', () => {
    const current = makeState()
    const {
      accessRequests: _accessRequests,
      worldRevision: _worldRevision,
      ...legacyState
    } = current
    const result = parseSave(
      legacyJson({ schemaVersion: 2, state: legacyState }),
    )

    expect(result).toEqual({
      state: expect.objectContaining({
        accessRequests: [],
        worldRevision: 0,
        world: expect.objectContaining({
          cells: cellsFromBlocks(['bedrock', 'bedrock', 'air', 'stone']),
        }),
      }),
    })
  })

  it('round-trips access and recovery state in schema three', () => {
    const original = makeState()
    original.accessRequests = [
      {
        id: 'access-1-0',
        target: { x: 1, y: 0 },
        failure: 'support',
        priority: 20,
        worldRevision: 2,
        status: 'open',
      },
    ]
    original.worldRevision = 2
    original.dwarves = [
      {
        id: 'dwarf-1',
        position: { x: 0, y: 1 },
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

    expect(parseSave(serializeState(original))).toEqual({ state: original })
  })

  it('round-trips per-dwarf no-progress state', () => {
    const original = makeState()
    original.dwarves = [
      {
        id: 'dwarf-1',
        position: { x: 0, y: 0 },
        movement: 'stranded',
        task: {
          kind: 'idle',
          path: [],
          progress: 0,
          purpose: 'recovery',
          recoveryReason: 'stranded',
        },
        carrying: null,
        noProgressTicks: 7,
      },
    ]

    expect(parseSave(serializeState(original))).toEqual({ state: original })
  })

  it('round-trips a multi-block load', () => {
    const original = makeState()
    original.dwarves = [
      {
        id: 'dwarf-1',
        position: { x: 0, y: 0 },
        movement: 'grounded',
        task: { kind: 'idle', path: [], progress: 0 },
        carrying: 'dirt',
        carryingCount: 3,
      },
    ]

    expect(parseSave(serializeState(original))).toEqual({ state: original })
  })

  it('round-trips an anchor task', () => {
    const original = makeState()
    original.dwarves = [
      {
        id: 'dwarf-1',
        position: { x: 0, y: 0 },
        movement: 'grounded',
        task: {
          kind: 'anchor',
          target: { x: 0, y: 0 },
          path: [],
          progress: 2,
          block: 'stone',
        },
        carrying: 'dirt',
      },
    ]

    expect(parseSave(serializeState(original))).toEqual({ state: original })
  })

  it('round-trips optional dwarf continuity fields and rejects malformed ones', () => {
    const original = makeState()
    original.dwarves = [
      {
        id: 'dwarf-1',
        position: { x: 0, y: 0 },
        movement: 'grounded',
        task: { kind: 'idle', path: [], progress: 0 },
        carrying: null,
        lastRole: 'build',
        lastWorkPosition: { x: 1, y: 0 },
      },
    ]

    expect(parseSave(serializeState(original))).toEqual({ state: original })

    const badRole = JSON.parse(serializeState(original)) as {
      schemaVersion: number
      state: { dwarves: Array<Record<string, unknown>> }
    }
    badRole.state.dwarves[0].lastRole = 'scout'
    expect(parseSave(JSON.stringify(badRole))).toEqual({
      error: 'Save file is missing required simulation data.',
    })

    const badPos = JSON.parse(serializeState(original)) as {
      schemaVersion: number
      state: { dwarves: Array<Record<string, unknown>> }
    }
    badPos.state.dwarves[0].lastWorkPosition = { x: 99, y: 0 }
    expect(parseSave(JSON.stringify(badPos))).toEqual({
      error: 'Save file is missing required simulation data.',
    })
  })

  it('rejects a negative per-dwarf no-progress counter', () => {
    const original = makeState()
    original.dwarves = [
      {
        id: 'dwarf-1',
        position: { x: 0, y: 0 },
        movement: 'grounded',
        task: { kind: 'idle', path: [], progress: 0 },
        carrying: null,
        noProgressTicks: -1,
      },
    ]

    expect(
      parseSave(legacyJson({ schemaVersion: 4, state: original })),
    ).toEqual({
      error: 'Save file is missing required simulation data.',
    })
  })

  it('round-trips a storage-full safety state', () => {
    const original = makeState()
    original.safety = {
      phase: 'blocked',
      emergencyStone: 0,
      blockedReason: 'storage-full',
      noProgressTicks: 20,
    }

    expect(parseSave(serializeState(original))).toEqual({ state: original })
  })

  it('migrates a schema-three save without safety state into bootstrap recovery state', () => {
    const current = makeState()
    const { safety: _safety, ...legacyState } = current

    const result = parseSave(
      legacyJson({ schemaVersion: 3, state: legacyState }),
    )

    expect(result).toEqual({
      state: expect.objectContaining({
        safety: { phase: 'bootstrap', emergencyStone: 0 },
      }),
    })
  })

  it('rejects malformed or unsupported saves', () => {
    expect(parseSave('{ nope')).toEqual({
      error: 'Save file is not valid JSON.',
    })
    expect(parseSave(legacyJson({ schemaVersion: 99 }))).toEqual({
      error: 'Save version is not supported.',
    })
  })

  it('rejects semantically invalid nested save records', () => {
    const invalidBuilding = makeState()
    invalidBuilding.world.buildings = [
      {
        id: 'invalid-building',
        type: 'not-real' as never,
        position: { x: 0, y: 0 },
        width: -1,
        height: 1,
        level: 1,
        construction: 'completed',
      },
    ]
    expect(
      parseSave(legacyJson({ schemaVersion: 4, state: invalidBuilding })),
    ).toEqual({ error: 'Save file is missing required simulation data.' })

    const invalidDwarf = makeState()
    invalidDwarf.dwarves = [{} as never]
    expect(
      parseSave(legacyJson({ schemaVersion: 4, state: invalidDwarf })),
    ).toEqual({ error: 'Save file is missing required simulation data.' })

    const invalidCell = JSON.parse(
      legacyJson({ schemaVersion: 4, state: makeState() }),
    )
    invalidCell.state.world.cells[0] = { block: 'not-real', biome: 'meadow' }
    expect(parseSave(JSON.stringify(invalidCell))).toEqual({
      error: 'Save terrain data has an invalid cell at 0.',
    })
  })

  it('rejects a targeted haul that has lost its destination building', () => {
    const original = createInitialSimulation('missing-haul-destination')
    const task = {
      kind: 'haul' as const,
      target: original.world.stockpile,
      path: [],
      progress: 0,
      block: 'stone' as const,
    }
    original.dwarves[0] = {
      ...original.dwarves[0],
      carrying: 'stone',
      task: { ...task, buildingId: 'stockpile-1' },
    }
    expect(parseSave(serializeState(original))).toMatchObject({
      state: { dwarves: original.dwarves },
    })

    original.dwarves[0].task = task
    expect(parseSave(serializeState(original))).toEqual({
      error: 'Save file is missing required simulation data.',
    })
  })

  it('rejects construction orders that reference missing buildings', () => {
    const state = makeState()
    state.constructionOrders = [
      {
        id: 'missing-building-order',
        buildingId: 'missing-building',
        type: 'ladder',
        required: { stone: 1 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'policy',
      },
    ]

    expect(parseSave(legacyJson({ schemaVersion: 4, state }))).toEqual({
      error: 'Save file is missing required simulation data.',
    })
  })

  it('round-trips a pending storage upgrade against a completed storage building', () => {
    const state = makeState()
    state.world.buildings = [
      {
        id: 'stockpile-1',
        type: 'stockpile',
        position: { x: 0, y: 0 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'completed',
        storage: { capacity: 120, inventory: { dirt: 4 } },
      },
    ]
    state.constructionOrders = [
      {
        id: 'stockpile-upgrade-order',
        buildingId: 'stockpile-1',
        type: 'stockpile',
        required: { stone: 8 },
        reserved: { stone: 8 },
        delivered: {},
        progress: 0,
        reason: 'storage-upgrade',
        targetLevel: 2,
      },
    ]

    const result = parseSave(legacyJson({ schemaVersion: 4, state }))

    expect(result).toEqual({
      state: expect.objectContaining({
        constructionOrders: [
          expect.objectContaining({
            type: 'stockpile',
            reason: 'storage-upgrade',
            targetLevel: 2,
          }),
        ],
      }),
    })
  })

  it('repairs an orphaned schema-four access order and reports the recovery', () => {
    const state = makeState()
    state.world.buildings.push({
      id: 'orphaned-access-ladder',
      type: 'ladder',
      position: { x: 1, y: 1 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'planned',
    })
    state.constructionOrders = [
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

    const result = parseSave(legacyJson({ schemaVersion: 4, state }))

    expect(result).toEqual({
      state: expect.objectContaining({
        constructionOrders: [],
        world: expect.objectContaining({
          buildings: [],
        }),
      }),
      recoveredAccessOrders: 1,
    })
  })

  it('repairs an orphaned access order whose planned building is missing', () => {
    const state = makeState()
    state.constructionOrders = [
      {
        id: 'missing-access-building-order',
        buildingId: 'missing-access-building',
        type: 'ladder',
        required: { stone: 1 },
        reserved: {},
        delivered: {},
        progress: 0,
        reason: 'access',
        accessRequestId: 'missing-access-request',
      },
    ]

    const result = parseSave(legacyJson({ schemaVersion: 4, state }))

    expect(result).toEqual({
      state: expect.objectContaining({ constructionOrders: [] }),
      recoveredAccessOrders: 1,
    })
  })

  it('rejects an orphaned access order when reserved material cannot be returned', () => {
    const state = makeState()
    state.world.buildings = [
      {
        id: 'stockpile-1',
        type: 'stockpile',
        position: { x: 0, y: 0 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'completed',
        storage: { capacity: 1, inventory: { stone: 1 } },
      },
      {
        id: 'orphaned-access-ladder',
        type: 'ladder',
        position: { x: 1, y: 1 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'planned',
      },
    ]
    state.constructionOrders = [
      {
        id: 'orphaned-access-order',
        buildingId: 'orphaned-access-ladder',
        type: 'ladder',
        required: { stone: 1 },
        reserved: { stone: 1 },
        delivered: {},
        progress: 0,
        reason: 'access',
        accessRequestId: 'missing-access-request',
      },
    ]

    expect(parseSave(legacyJson({ schemaVersion: 4, state }))).toEqual({
      error: 'Save file is missing required simulation data.',
    })
  })

  it('migrates a version-one global inventory into the main stockpile', () => {
    const current = makeState()
    const { buildings: _buildings, ...legacyWorld } = {
      ...current.world,
      width: 4,
      height: 3,
      cells: Uint8Array.from({ length: 12 }, (_, index) =>
        blockToId(index === 0 ? 'bedrock' : 'air'),
      ),
      surfaceHeights: [1, 1, 1, 1],
      biomes: ['meadow', 'meadow', 'meadow', 'meadow'] as const,
      start: { x: 1, y: 1 },
      stockpile: { x: 0, y: 1 },
    }
    const legacyPayload = legacyJson({
      schemaVersion: 1,
      state: {
        ...current,
        world: legacyWorld,
        dwarves: [],
        inventory: { ...EMPTY_INVENTORY, dirt: 3 },
      },
    })

    const result = parseSave(legacyPayload)

    expect('state' in result).toBe(true)
    if ('state' in result) {
      const stockpile = result.state.world.buildings.find(
        (building) => building.type === 'stockpile',
      )
      expect(stockpile?.storage?.inventory.dirt).toBe(3)
      expect(result.state.constructionOrders).toEqual([])
      expect(result.state.constructionPolicy).toBe('balanced')
    }
  })

  it('rejects saves with malformed non-object topologyKey', () => {
    const current = makeState()
    const payload = legacyJson({
      schemaVersion: 4,
      state: {
        ...current,
        world: {
          ...current.world,
          topologyKey: 1,
        },
      },
    })

    const result = parseSave(payload)
    expect(result).toEqual({
      error: 'Save file is missing required simulation data.',
    })
  })

  it('strips stray saveStatus from polluted simulation state on import and re-export', () => {
    const original = makeState()
    const pollutedPayload = legacyJson({
      schemaVersion: 4,
      state: {
        ...original,
        saveStatus: 'DIRTY',
      },
    })

    const result = parseSave(pollutedPayload)
    expect('state' in result).toBe(true)
    if ('state' in result) {
      expect(
        'saveStatus' in (result.state as unknown as Record<string, unknown>),
      ).toBe(false)
      expect(result.state).toEqual(original)

      const reExported = JSON.parse(serializeState(result.state)) as {
        state: Record<string, unknown>
      }
      expect('saveStatus' in reExported.state).toBe(false)
    }
  })

  it('writes schema eight with compact base64 cells and no per-cell biome', () => {
    const original = makeState()
    const parsed = JSON.parse(serializeState(original))

    expect(parsed.schemaVersion).toBe(SAVE_VERSION)
    expect(SAVE_VERSION).toBe(8)
    expect(parsed.state.world.cells).toBe(encodeCells(original.world.cells))
    expect(typeof parsed.state.world.cells).toBe('string')
  })

  it('round-trips optional savedAt metadata and preserves backward compatibility with schema 7', () => {
    const original = makeState()
    const savedAt = 1_750_000_000_000
    const withTimestamp = serializeState(original, savedAt)
    expect(parseSave(withTimestamp)).toEqual({ state: original })
    expect(parseSaveWithMetadata(withTimestamp)).toEqual({
      state: original,
      savedAt,
    })

    const schema7Payload = JSON.parse(serializeState(original)) as {
      schemaVersion: number
      state: Record<string, unknown>
    }
    schema7Payload.schemaVersion = 7
    expect(parseSaveWithMetadata(JSON.stringify(schema7Payload))).toEqual({
      state: original,
    })

    // Corrupt or negative savedAt is ignored rather than breaking save loading.
    const negativeTimestamp = JSON.stringify({
      ...schema7Payload,
      schemaVersion: SAVE_VERSION,
      savedAt: -500,
    })
    expect(parseSaveWithMetadata(negativeTimestamp)).toEqual({
      state: original,
    })
  })

  it('round-trips a generated world byte for byte', () => {
    const original = createInitialSimulation('save-roundtrip')
    original.world.cells[5] = blockToId('relic')

    const result = parseSave(serializeState(original))

    expect('state' in result).toBe(true)
    if ('state' in result) {
      expect(result.state.world.cells).toBeInstanceOf(Uint8Array)
      expect(result.state.world.cells).toEqual(original.world.cells)
      expect(serializeState(result.state)).toBe(serializeState(original))
    }
  })

  it('loads a schema-four save with object cells into schema five', () => {
    const original = makeState()
    const result = parseSave(legacyJson({ schemaVersion: 4, state: original }))

    expect(result).toEqual({ state: original })
    if ('state' in result) {
      expect(result.state.world.cells).toBeInstanceOf(Uint8Array)
      expect(JSON.parse(serializeState(result.state)).schemaVersion).toBe(8)
    }
  })

  it('rejects corrupt schema-five cell data with a clear error', () => {
    const base = JSON.parse(serializeState(makeState()))
    const withCells = (cells: unknown) =>
      JSON.stringify({
        ...base,
        state: { ...base.state, world: { ...base.state.world, cells } },
      })

    expect(parseSave(withCells('!!not base64!!'))).toEqual({
      error: 'Save terrain data is not valid base64.',
    })
    expect(parseSave(withCells(btoa('\u0000\u0001')))).toEqual({
      error: 'Save terrain data has 2 cells, expected 4.',
    })
    expect(parseSave(withCells(btoa('\u0000\u0001\u0063\u0000')))).toEqual({
      error: 'Save terrain data has unknown block id 99 at cell 2.',
    })
    expect(parseSave(withCells(12))).toEqual({
      error: 'Save terrain data must be a base64 string.',
    })
  })

  it('rejects a schema-four save whose cell array has the wrong length', () => {
    const base = JSON.parse(
      legacyJson({ schemaVersion: 4, state: makeState() }),
    )
    base.state.world.cells.pop()

    expect(parseSave(JSON.stringify(base))).toEqual({
      error: 'Save terrain data has the wrong number of cells, expected 4.',
    })
  })
})

it('preserves opt-in logistics but keeps the new features off for a schema six save', () => {
  const state = makeState()
  state.shipments = { mode: 'surplus', shipped: 9 }
  state.freight = { enabled: true, depotId: 'depot-1', moved: 12 }
  state.workshop = { enabled: true, produced: 4 }
  state.secondCrew = true

  expect(parseSave(serializeState(state))).toEqual({ state })
  const legacy = JSON.parse(serializeState(state))
  legacy.schemaVersion = 6
  const {
    freight: _freight,
    workshop: _workshop,
    secondCrew: _secondCrew,
    ...previous
  } = state
  expect(parseSave(JSON.stringify(legacy))).toEqual({ state: previous })
})

it('excludes transient simulation events from serialized saves and strips stray events on parse', () => {
  const state = makeState()
  const withEvents: SimulationState = {
    ...state,
    events: [
      {
        type: 'block-mined',
        tick: 12,
        dwarfId: 'dwarf-1',
        position: { x: 1, y: 0 },
        block: 'dirt',
        isMineral: false,
      },
    ],
  }

  const serialized = serializeState(withEvents)
  expect(serialized).not.toContain('"events"')
  expect(JSON.parse(serialized).schemaVersion).toBe(SAVE_VERSION)
  expect(parseSave(serialized)).toEqual({ state })

  const polluted = JSON.parse(serialized) as {
    schemaVersion: number
    state: Record<string, unknown>
  }
  polluted.state.events = withEvents.events
  expect(parseSave(JSON.stringify(polluted))).toEqual({ state })
})
