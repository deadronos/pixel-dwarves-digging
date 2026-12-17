import { describe, expect, it } from 'vitest'
import { cellsFromBlocks } from '../game/blocks'
import { BUILDING_COLORS, BUILDING_DEFINITIONS } from '../game/content'
import { generateWorld } from '../game/generation'
import type {
  AccessRequest,
  BuildingState,
  DwarfState,
  World,
} from '../game/types'
import { DWARF_COLORS } from './dwarfSprite'
import {
  ACCESS_BLOCKED_COLOR,
  ACCESS_OPEN_COLOR,
  buildBiomeBands,
  buildLogisticsOverlay,
  buildRoutesOverlay,
  DEPOT_COVERAGE_RADIUS,
  OUTPOST_COVERAGE_RADIUS,
  projectBiomeLabels,
  worldPointToScreen,
} from './mapOverlays'
import { screenToWorldPoint } from './worldInspection'

function makeTestWorld(overrides: Partial<World> = {}): World {
  const width = 16
  const height = 8
  const blocks = new Array(width * height).fill('stone')
  for (let x = 0; x < width; x += 1) {
    blocks[0 * width + x] = 'bedrock'
    blocks[5 * width + x] = 'grass'
    blocks[6 * width + x] = 'air'
    blocks[7 * width + x] = 'air'
  }

  return {
    width,
    height,
    cells: cellsFromBlocks(blocks),
    seed: 'overlay-test-seed',
    runNumber: 1,
    surfaceHeights: Array(width).fill(5),
    biomes: [
      'meadow',
      'meadow',
      'meadow',
      'desert',
      'desert',
      'desert',
      'red-rock',
      'red-rock',
      'red-rock',
      'frozen',
      'frozen',
      'frozen',
      'mushroom',
      'mushroom',
      'mushroom',
      'mushroom',
    ],
    start: { x: 2, y: 6 },
    stockpile: { x: 1, y: 6 },
    buildings: [
      {
        id: 'stockpile-1',
        type: 'stockpile',
        position: { x: 1, y: 6 },
        width: BUILDING_DEFINITIONS.stockpile.width,
        height: BUILDING_DEFINITIONS.stockpile.height,
        level: 1,
        construction: 'completed',
        storage: { capacity: 120, inventory: { stone: 4 } },
      },
    ],
    ...overrides,
  }
}

function makeDwarf(
  id: string,
  position = { x: 2, y: 6 },
  overrides: Partial<DwarfState> = {},
): DwarfState {
  return {
    id,
    position,
    movement: 'grounded',
    carrying: null,
    task: { kind: 'idle', path: [], progress: 0 },
    ...overrides,
  }
}

describe('buildRoutesOverlay', () => {
  it('returns empty dashes and targets when no dwarves are active', () => {
    expect(buildRoutesOverlay([])).toEqual({ dashes: [], targets: [] })
    expect(buildRoutesOverlay([makeDwarf('dwarf-1')])).toEqual({
      dashes: [],
      targets: [],
    })
  })

  it('builds per-dwarf tinted dashes and dig/build target markers while skipping haul targets', () => {
    const dwarves: DwarfState[] = [
      makeDwarf(
        'dwarf-1',
        { x: 1, y: 6 },
        {
          task: {
            kind: 'dig',
            path: [
              { x: 2, y: 6 },
              { x: 3, y: 6 },
            ],
            target: { x: 4, y: 6 },
            progress: 0,
          },
        },
      ),
      makeDwarf(
        'dwarf-2',
        { x: 5, y: 6 },
        {
          task: {
            kind: 'build',
            path: [{ x: 6, y: 6 }],
            target: { x: 7, y: 6 },
            progress: 0,
          },
        },
      ),
      makeDwarf(
        'dwarf-3',
        { x: 8, y: 6 },
        {
          carrying: 'stone',
          task: {
            kind: 'haul',
            path: [
              { x: 7, y: 6 },
              { x: 6, y: 6 },
            ],
            target: { x: 1, y: 6 },
            progress: 0,
          },
        },
      ),
      // Adjacent dig with an empty path still renders a dash to target + target marker.
      makeDwarf(
        'dwarf-4',
        { x: 3, y: 5 },
        {
          task: {
            kind: 'dig',
            path: [],
            target: { x: 3, y: 4 },
            progress: 0,
          },
        },
      ),
    ]

    const result = buildRoutesOverlay(dwarves)
    expect(result.dashes.length).toBeGreaterThan(0)
    expect(result.dashes.some((d) => d.color === DWARF_COLORS[0])).toBe(true)
    expect(result.dashes.some((d) => d.color === DWARF_COLORS[1])).toBe(true)
    expect(result.dashes.some((d) => d.color === DWARF_COLORS[2])).toBe(true)
    expect(result.dashes.some((d) => d.color === DWARF_COLORS[3])).toBe(true)

    expect(result.targets).toEqual([
      { dwarfId: 'dwarf-1', x: 4, y: 6, kind: 'dig', color: DWARF_COLORS[0] },
      { dwarfId: 'dwarf-2', x: 7, y: 6, kind: 'build', color: DWARF_COLORS[1] },
      { dwarfId: 'dwarf-4', x: 3, y: 4, kind: 'dig', color: DWARF_COLORS[3] },
    ])
  })

  it('excludes the selected dwarf while preserving original dwarf palette colors and deduplicating targets', () => {
    const dwarves: DwarfState[] = [
      makeDwarf(
        'dwarf-1',
        { x: 1, y: 6 },
        {
          task: {
            kind: 'dig',
            path: [{ x: 2, y: 6 }],
            target: { x: 3, y: 6 },
            progress: 0,
          },
        },
      ),
      makeDwarf(
        'dwarf-2',
        { x: 5, y: 6 },
        {
          task: {
            kind: 'build',
            path: [{ x: 6, y: 6 }],
            target: { x: 7, y: 6 },
            progress: 0,
          },
        },
      ),
      makeDwarf(
        'dwarf-3',
        { x: 8, y: 6 },
        {
          task: {
            kind: 'build',
            path: [],
            target: { x: 7, y: 6 },
            progress: 0,
          },
        },
      ),
    ]

    const result = buildRoutesOverlay(dwarves, 'dwarf-1')
    expect(result.dashes.every((d) => d.color !== DWARF_COLORS[0])).toBe(true)
    expect(result.dashes.some((d) => d.color === DWARF_COLORS[1])).toBe(true)
    expect(result.targets).toEqual([
      { dwarfId: 'dwarf-2', x: 7, y: 6, kind: 'build', color: DWARF_COLORS[1] },
    ])
  })
})

describe('buildLogisticsOverlay', () => {
  it('handles disabled freight, missing depotId, and zero open access requests', () => {
    const world = makeTestWorld()
    expect(buildLogisticsOverlay(world, undefined, [])).toEqual({
      freightRoute: null,
      coverageRings: [],
      accessMarkers: [],
    })
    expect(
      buildLogisticsOverlay(
        world,
        { enabled: false, moved: 0, depotId: 'depot-1' },
        [],
      ),
    ).toEqual({
      freightRoute: null,
      coverageRings: [],
      accessMarkers: [],
    })
    expect(
      buildLogisticsOverlay(world, { enabled: true, moved: 0 }, []),
    ).toEqual({
      freightRoute: null,
      coverageRings: [],
      accessMarkers: [],
    })
  })

  it('computes a connected freight route between linked depot and primary stockpile', () => {
    const base = makeTestWorld()
    const depot: BuildingState = {
      id: 'depot-frontier-1',
      type: 'depot',
      position: { x: 12, y: 6 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed',
      storage: { capacity: 24, inventory: {} },
    }
    const world = makeTestWorld({
      buildings: [...base.buildings, depot],
    })

    const result = buildLogisticsOverlay(
      world,
      { enabled: true, moved: 12, depotId: depot.id },
      [],
    )

    expect(result.freightRoute).not.toBeNull()
    expect(result.freightRoute?.connected).toBe(true)
    expect(result.freightRoute?.depotId).toBe(depot.id)
    expect(result.freightRoute?.depotCenter).toEqual({ x: 12.5, y: 6.5 })
    expect(result.freightRoute?.stockpileCenter).toEqual({ x: 2.5, y: 7 })
    expect(result.freightRoute?.dashes.length).toBeGreaterThan(5)
  })

  it('reports disconnected freight route when path between depot and stockpile is broken', () => {
    const base = makeTestWorld()
    const blocks = new Array(base.width * base.height).fill('stone')
    for (let x = 0; x < base.width; x += 1) {
      blocks[0 * base.width + x] = 'bedrock'
      blocks[5 * base.width + x] = x === 8 ? 'air' : 'grass'
      blocks[6 * base.width + x] = 'air'
      blocks[7 * base.width + x] = 'air'
    }
    // Deep chasm at x = 8 so depot at x = 12 cannot reach stockpile at x = 1.
    for (let y = 1; y <= 5; y += 1) {
      blocks[y * base.width + 8] = 'air'
    }
    const depot: BuildingState = {
      id: 'depot-frontier-1',
      type: 'depot',
      position: { x: 12, y: 6 },
      width: 1,
      height: 1,
      level: 1,
      construction: 'completed',
      storage: { capacity: 24, inventory: {} },
    }
    const world = makeTestWorld({
      cells: cellsFromBlocks(blocks),
      buildings: [...base.buildings, depot],
    })

    const result = buildLogisticsOverlay(
      world,
      { enabled: true, moved: 0, depotId: depot.id },
      [],
    )

    expect(result.freightRoute).toEqual({
      depotId: depot.id,
      depotCenter: { x: 12.5, y: 6.5 },
      stockpileCenter: { x: 2.5, y: 7 },
      dashes: [],
      connected: false,
    })
  })

  it('builds coverage rings only for completed depots and outposts', () => {
    const base = makeTestWorld()
    const buildings: BuildingState[] = [
      ...base.buildings,
      {
        id: 'depot-completed',
        type: 'depot',
        position: { x: 10, y: 6 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'completed',
        storage: { capacity: 24, inventory: {} },
      },
      {
        id: 'outpost-completed',
        type: 'outpost',
        position: { x: 6, y: 6 },
        width: 2,
        height: 2,
        level: 1,
        construction: 'completed',
        storage: { capacity: 48, inventory: {} },
      },
      {
        id: 'depot-planned',
        type: 'depot',
        position: { x: 14, y: 6 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'planned',
      },
      {
        id: 'ladder-1',
        type: 'ladder',
        position: { x: 4, y: 6 },
        width: 1,
        height: 1,
        level: 1,
        construction: 'completed',
      },
    ]
    const world = makeTestWorld({ buildings })

    const result = buildLogisticsOverlay(world, undefined, [])
    expect(result.coverageRings).toEqual([
      {
        buildingId: 'depot-completed',
        type: 'depot',
        center: { x: 10.5, y: 6.5 },
        radius: DEPOT_COVERAGE_RADIUS,
        color: BUILDING_COLORS.depot,
      },
      {
        buildingId: 'outpost-completed',
        type: 'outpost',
        center: { x: 7, y: 7 },
        radius: OUTPOST_COVERAGE_RADIUS,
        color: BUILDING_COLORS.outpost,
      },
    ])
  })

  it('marks open access requests in amber and blocked open requests in red while ignoring resolved requests', () => {
    const world = makeTestWorld()
    const accessRequests: AccessRequest[] = [
      {
        id: 'req-open',
        target: { x: 5, y: 3 },
        failure: 'support',
        priority: 10,
        worldRevision: 1,
        status: 'open',
      },
      {
        id: 'req-blocked',
        target: { x: 9, y: 2 },
        failure: 'return-route',
        priority: 12,
        worldRevision: 1,
        status: 'open',
        blockedReason: 'waiting-for-stone',
      },
      {
        id: 'req-resolved',
        target: { x: 4, y: 4 },
        failure: 'support',
        priority: 8,
        worldRevision: 1,
        status: 'resolved',
      },
    ]

    const result = buildLogisticsOverlay(world, undefined, accessRequests)
    expect(result.accessMarkers).toEqual([
      {
        id: 'req-open',
        x: 5,
        y: 3,
        failure: 'support',
        severity: 'open',
        color: ACCESS_OPEN_COLOR,
      },
      {
        id: 'req-blocked',
        x: 9,
        y: 2,
        failure: 'return-route',
        severity: 'blocked',
        color: ACCESS_BLOCKED_COLOR,
      },
    ])
  })
})

describe('buildBiomeBands and viewport projection', () => {
  it('extracts all 5 biome bands aligned with surfaceHeights on a generated world', () => {
    const world = generateWorld('biome-band-seed', 1)
    const bands = buildBiomeBands(world)

    expect(bands).toHaveLength(5)
    expect(bands.map((band) => band.label)).toEqual([
      'Meadow',
      'Desert',
      'Red-rock',
      'Frozen',
      'Mushroom',
    ])

    for (let i = 0; i < bands.length; i += 1) {
      const band = bands[i]
      expect(band.startX).toBeLessThanOrEqual(band.endX)
      expect(band.centerX).toBeCloseTo((band.startX + band.endX + 1) / 2, 6)
      const sampleX = Math.floor(band.centerX)
      expect(band.surfaceY).toBe(world.surfaceHeights[sampleX])
      expect(band.labelY).toBeGreaterThan(band.surfaceY)
      expect(band.labelY).toBeLessThanOrEqual(world.height - 2)
      if (i > 0) {
        expect(band.startX).toBeGreaterThan(bands[i - 1].startX)
      }
    }
  })

  it('keeps at most one primary band per biome when edge wobble splits a boundary', () => {
    const world = makeTestWorld({
      width: 10,
      surfaceHeights: [50, 50, 50, 50, 50, 50, 50, 50, 50, 50],
      biomes: [
        'meadow',
        'meadow',
        'desert',
        'meadow',
        'desert',
        'desert',
        'desert',
        'red-rock',
        'frozen',
        'mushroom',
      ],
    })

    const bands = buildBiomeBands(world)
    expect(bands.map((band) => band.biomeId)).toEqual([
      'meadow',
      'desert',
      'red-rock',
      'frozen',
      'mushroom',
    ])
    expect(bands[0]).toMatchObject({ startX: 0, endX: 1, centerX: 1 })
    expect(bands[1]).toMatchObject({ startX: 4, endX: 6, centerX: 5.5 })
  })

  it('round-trips worldPointToScreen with screenToWorldPoint across zoom and pan', () => {
    const worldSize = { width: 160, height: 80 }
    const viewport = { width: 1000, height: 600 }
    const camera = { position: { x: -24, y: 12 }, zoom: 11 }
    const worldPoint = { x: 48.25, y: 57.5 }

    const screen = worldPointToScreen(worldPoint, camera, viewport, worldSize)
    expect(screen).not.toBeNull()
    if (!screen) return

    const roundTripped = screenToWorldPoint(screen, camera, viewport, worldSize)
    expect(roundTripped?.x).toBeCloseTo(worldPoint.x, 6)
    expect(roundTripped?.y).toBeCloseTo(worldPoint.y, 6)
  })

  it('returns null from worldPointToScreen for invalid camera or viewport inputs', () => {
    expect(
      worldPointToScreen(
        { x: 10, y: 10 },
        { position: { x: 0, y: 0 }, zoom: 0 },
        { width: 800, height: 400 },
        { width: 160, height: 80 },
      ),
    ).toBeNull()
    expect(
      worldPointToScreen(
        { x: Number.NaN, y: 10 },
        { position: { x: 0, y: 0 }, zoom: 9 },
        { width: 800, height: 400 },
        { width: 160, height: 80 },
      ),
    ).toBeNull()
  })

  it('projects biome labels and marks offscreen labels hidden', () => {
    const world = makeTestWorld()
    const bands = buildBiomeBands(world)
    const placements = projectBiomeLabels(
      bands,
      { position: { x: -6, y: 0 }, zoom: 80 },
      { width: 400, height: 400 },
      world,
    )

    expect(placements).toHaveLength(5)
    expect(
      placements.find((entry) => entry.biomeId === 'meadow')?.visible,
    ).toBe(true)
    expect(
      placements.find((entry) => entry.biomeId === 'mushroom')?.visible,
    ).toBe(false)
  })
})
