import { describe, expect, it } from 'vitest'
import { cellsFromBlocks } from '../game/blocks'
import { DIG_DURATION } from '../game/content'
import type {
  BuildingState,
  ConstructionOrder,
  DwarfState,
  World,
} from '../game/types'
import {
  buildDwarfPathPreview,
  buildPathDashSegments,
  CLICK_DRAG_THRESHOLD_PX,
  DWARF_HIT_RADIUS,
  getTooltipPlacement,
  inspectBuilding,
  inspectDwarf,
  inspectTerrainCell,
  inspectWorldAt,
  isPointerClick,
  screenToWorldPoint,
  worldPointToCell,
} from './worldInspection'

function makeTestWorld(overrides: Partial<World> = {}): World {
  const width = 10
  const height = 8
  const blocks = new Array(width * height).fill('stone')
  // Top two rows are air (y = 6, 7), y = 5 is surface grass, y = 0 is bedrock.
  for (let x = 0; x < width; x += 1) {
    blocks[0 * width + x] = 'bedrock'
    blocks[5 * width + x] = 'grass'
    blocks[6 * width + x] = 'air'
    blocks[7 * width + x] = 'air'
  }
  // Put an iron block at (4, 3).
  blocks[3 * width + 4] = 'iron'

  return {
    width,
    height,
    cells: cellsFromBlocks(blocks),
    seed: 'inspect-seed',
    runNumber: 1,
    surfaceHeights: Array(width).fill(5),
    biomes: [
      'meadow',
      'meadow',
      'meadow',
      'desert',
      'desert',
      'red-rock',
      'frozen',
      'frozen',
      'mushroom',
      'mushroom',
    ],
    start: { x: 1, y: 6 },
    stockpile: { x: 1, y: 6 },
    buildings: [],
    ...overrides,
  }
}

function makeDwarf(
  id: string,
  position = { x: 1, y: 6 },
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

describe('screenToWorldPoint', () => {
  const worldSize = { width: 160, height: 80 }
  const viewport = { width: 800, height: 400 }

  it('maps the canvas center to the camera target in world coordinates', () => {
    const point = screenToWorldPoint(
      { x: 400, y: 200 },
      { position: { x: 0, y: 0 }, zoom: 10 },
      viewport,
      worldSize,
    )
    expect(point).toEqual({ x: 80, y: 40 })
  })

  it('scales offsets accurately across zoom levels and panned camera positions', () => {
    for (const zoom of [3, 9, 15, 22]) {
      const camera = { position: { x: -20, y: 10 }, zoom }
      // Center of camera is scene (-20, 10) -> world (60, 50).
      // Move +2 cells right (+2 * zoom px) and +1 cell up (-1 * zoom px in DOM Y).
      const point = screenToWorldPoint(
        { x: 400 + 2 * zoom, y: 200 - 1 * zoom },
        camera,
        viewport,
        worldSize,
      )
      expect(point?.x).toBeCloseTo(62, 6)
      expect(point?.y).toBeCloseTo(51, 6)
    }
  })

  it('normalizes pointer coordinates against element CSS size independently of DPR', () => {
    // Even if element bounding box differs slightly from R3F size, NDC keeps alignment.
    const point = screenToWorldPoint(
      { x: 250, y: 100 },
      { position: { x: 0, y: 0 }, zoom: 10 },
      { width: 1000, height: 500 },
      worldSize,
      { width: 500, height: 250 },
    )
    expect(point).toEqual({ x: 80, y: 45 })
  })

  it('returns null for invalid zoom or viewport dimensions', () => {
    expect(
      screenToWorldPoint(
        { x: 10, y: 10 },
        { position: { x: 0, y: 0 }, zoom: 0 },
        viewport,
        worldSize,
      ),
    ).toBeNull()
    expect(
      screenToWorldPoint(
        { x: 10, y: 10 },
        { position: { x: 0, y: 0 }, zoom: 9 },
        { width: 0, height: 400 },
        worldSize,
      ),
    ).toBeNull()
    expect(
      screenToWorldPoint(
        { x: Number.NaN, y: 10 },
        { position: { x: 0, y: 0 }, zoom: 9 },
        viewport,
        worldSize,
      ),
    ).toBeNull()
  })
})

describe('worldPointToCell', () => {
  it('floors coordinates inside world bounds and rejects out-of-bounds points', () => {
    const size = { width: 10, height: 8 }
    expect(worldPointToCell({ x: 0, y: 0 }, size)).toEqual({ x: 0, y: 0 })
    expect(worldPointToCell({ x: 9.99, y: 7.99 }, size)).toEqual({ x: 9, y: 7 })
    expect(worldPointToCell({ x: -0.01, y: 4 }, size)).toBeNull()
    expect(worldPointToCell({ x: 10, y: 4 }, size)).toBeNull()
    expect(worldPointToCell({ x: 4, y: 8 }, size)).toBeNull()
  })
})

describe('isPointerClick', () => {
  it('accepts movement strictly below the 6px drag threshold and rejects larger drags', () => {
    expect(isPointerClick({ x: 100, y: 100 }, { x: 103, y: 104 })).toBe(true) // 5px < 6px
    expect(
      isPointerClick(
        { x: 100, y: 100 },
        { x: 100 + CLICK_DRAG_THRESHOLD_PX, y: 100 },
      ),
    ).toBe(false)
    expect(isPointerClick({ x: 100, y: 100 }, { x: 100, y: 112 })).toBe(false)
  })
})

describe('inspectWorldAt hit priority and formatting', () => {
  const stockpile: BuildingState = {
    id: 'stockpile-1',
    type: 'stockpile',
    position: { x: 1, y: 6 },
    width: 3,
    height: 2,
    level: 1,
    construction: 'completed',
    storage: {
      capacity: 120,
      inventory: {
        stone: 24,
        coal: 6,
        iron: 12,
        crystal: 2,
      },
    },
  }

  const plannedOutpost: BuildingState = {
    id: 'outpost-1',
    type: 'outpost',
    position: { x: 6, y: 6 },
    width: 2,
    height: 2,
    level: 1,
    construction: 'under-construction',
  }

  const orders: ConstructionOrder[] = [
    {
      id: 'order-1',
      buildingId: 'outpost-1',
      type: 'outpost',
      required: { stone: 12 },
      reserved: { stone: 6 },
      delivered: { stone: 6 },
      progress: 0,
      reason: 'outpost',
    },
  ]

  it('prioritizes dwarves over buildings and terrain within the 0.9-cell hit radius', () => {
    const world = makeTestWorld({ buildings: [stockpile] })
    const dwarves = [
      makeDwarf(
        'dwarf-1',
        { x: 2, y: 6 },
        {
          carrying: 'iron',
          carryingCount: 3,
          task: {
            kind: 'haul',
            target: { x: 1, y: 6 },
            path: [{ x: 1, y: 6 }],
            progress: 0,
            purpose: 'ordinary',
          },
        },
      ),
    ]

    // Slightly offset from (2.5, 6.5) but within DWARF_HIT_RADIUS (0.9)
    const hit = inspectWorldAt(
      { x: 2.5 + DWARF_HIT_RADIUS - 0.1, y: 6.5 },
      world,
      dwarves,
      orders,
      0,
    )
    expect(hit?.kind).toBe('dwarf')
    if (hit?.kind === 'dwarf') {
      expect(hit.name).toBe('Dwarf 1')
      expect(hit.carryingLabel).toBe('Iron ×3')
      expect(hit.taskLabel).toBe('Hauling Iron')
      expect(hit.purposeLabel).toBe('ordinary')
    }

    // Outside DWARF_HIT_RADIUS falls through to the underlying stockpile building
    const missDwarf = inspectWorldAt(
      { x: 1.2, y: 6.5 },
      world,
      dwarves,
      orders,
      0,
    )
    expect(missDwarf?.kind).toBe('building')
  })

  it('picks the closest dwarf when multiple dwarves overlap', () => {
    const world = makeTestWorld()
    const dwarves = [
      makeDwarf('dwarf-1', { x: 4, y: 6 }),
      makeDwarf('dwarf-2', { x: 5, y: 6 }),
    ]

    const hit = inspectWorldAt({ x: 5.3, y: 6.5 }, world, dwarves, [], 0)
    expect(hit?.kind).toBe('dwarf')
    if (hit?.kind === 'dwarf') {
      expect(hit.ordinal).toBe(2)
      expect(hit.name).toBe('Dwarf 2')
    }
  })

  it('reports building footprint, construction progress, storage fill, and top stored materials', () => {
    const completed = inspectBuilding(stockpile, orders)
    expect(completed.label).toBe('Stockpile')
    expect(completed.constructionLabel).toBe('Completed')
    expect(completed.storage?.used).toBe(44)
    expect(completed.storage?.capacity).toBe(120)
    expect(completed.storage?.fillPercent).toBe(37)
    expect(
      completed.storage?.topMaterials.map((m) => [m.block, m.count]),
    ).toEqual([
      ['stone', 24],
      ['iron', 12],
      ['coal', 6],
    ])

    const site = inspectBuilding(plannedOutpost, orders)
    expect(site.constructionLabel).toBe('Under construction · 50%')
    expect(site.constructionProgressPercent).toBe(50)
    expect(site.storage).toBeNull()
  })

  it('reports terrain block, biome, depth, and active dig progress % across toolPower', () => {
    const world = makeTestWorld()
    const ironDuration = DIG_DURATION.iron - 2 * 1 // toolPower = 1 -> 9 ticks
    const dwarves = [
      makeDwarf(
        'dwarf-1',
        { x: 4, y: 4 },
        {
          task: {
            kind: 'dig',
            target: { x: 4, y: 3 },
            path: [],
            progress: Math.floor(ironDuration / 2),
          },
        },
      ),
    ]

    const cellInfo = inspectTerrainCell({ x: 4, y: 3 }, world, dwarves, 1)
    expect(cellInfo.blockLabel).toBe('Iron')
    expect(cellInfo.biomeLabel).toBe('Desert')
    expect(cellInfo.depth).toBe(2)
    expect(cellInfo.depthLabel).toBe('Depth 2')
    expect(cellInfo.digProgressPercent).toBe(
      Math.round((Math.floor(ironDuration / 2) / ironDuration) * 100),
    )

    const surfaceInfo = inspectTerrainCell({ x: 0, y: 5 }, world, dwarves, 1)
    expect(surfaceInfo.depthLabel).toBe('Surface')
    expect(surfaceInfo.digProgressPercent).toBeNull()

    const skyInfo = inspectTerrainCell({ x: 6, y: 7 }, world, dwarves, 1)
    expect(skyInfo.blockLabel).toBe('Air')
    expect(skyInfo.biomeLabel).toBe('Frozen')
    expect(skyInfo.depthLabel).toBe('Sky (+2)')
  })

  it('returns null when hovering outside the world bounds', () => {
    const world = makeTestWorld()
    expect(inspectWorldAt({ x: -0.5, y: 4 }, world, [], [], 0)).toBeNull()
    expect(inspectWorldAt({ x: 10.1, y: 4 }, world, [], [], 0)).toBeNull()
  })
})

describe('dwarf inspection and path preview', () => {
  it('defaults carried count to 1 when carryingCount is omitted and formats recovery purpose', () => {
    const dwarf = makeDwarf(
      'dwarf-3',
      { x: 3, y: 4 },
      {
        movement: 'stranded',
        carrying: 'crystal',
        task: {
          kind: 'anchor',
          target: { x: 3, y: 5 },
          path: [],
          progress: 0,
          purpose: 'recovery',
          recoveryReason: 'stranded',
        },
      },
    )

    const info = inspectDwarf(dwarf, 3)
    expect(info.carryingCount).toBe(1)
    expect(info.carryingLabel).toBe('Crystal ×1')
    expect(info.taskLabel).toBe('Anchoring ladder')
    expect(info.purposeLabel).toBe('recovery (stranded)')
  })

  it('builds deduplicated path points, target, and dash segments', () => {
    const dwarf = makeDwarf(
      'dwarf-1',
      { x: 1, y: 6 },
      {
        task: {
          kind: 'dig',
          path: [
            { x: 1, y: 6 },
            { x: 2, y: 6 },
            { x: 3, y: 6 },
          ],
          target: { x: 4, y: 6 },
          progress: 0,
        },
      },
    )

    const preview = buildDwarfPathPreview(dwarf)
    expect(preview.points).toEqual([
      { x: 1, y: 6 },
      { x: 2, y: 6 },
      { x: 3, y: 6 },
      { x: 4, y: 6 },
    ])
    expect(preview.target).toEqual({ x: 4, y: 6 })

    const dashes = buildPathDashSegments(preview.points)
    expect(dashes.length).toBeGreaterThan(3)
    for (const dash of dashes) {
      expect(dash.length).toBeGreaterThan(0)
      expect(dash.angle).toBeCloseTo(0, 6)
    }
  })

  it('flips tooltip placement near right and bottom viewport edges', () => {
    const topLeft = getTooltipPlacement(
      { x: 20, y: 20 },
      { width: 800, height: 600 },
    )
    expect(topLeft.flipX).toBe(false)
    expect(topLeft.flipY).toBe(false)

    const bottomRight = getTooltipPlacement(
      { x: 780, y: 580 },
      { width: 800, height: 600 },
    )
    expect(bottomRight.flipX).toBe(true)
    expect(bottomRight.flipY).toBe(true)
  })
})
