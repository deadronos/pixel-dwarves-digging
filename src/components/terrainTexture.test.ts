import { describe, expect, it } from 'vitest'
import { AIR_ID, BLOCK_IDS, cellsFromBlocks } from '../game/blocks'
import { BLOCK_COLORS } from '../game/content'
import { clearCell, generateWorld } from '../game/generation'
import type { BiomeId, BlockType, World } from '../game/types'
import { parseHexColor } from './colorMath'
import {
  DEPTH_DARKEN,
  depthFactorFor,
  shadeForDepth,
  TERRAIN_TEXELS_PER_CELL,
} from './terrainShading'
import {
  BYTES_PER_TEXEL,
  fillTerrainTexels,
  TERRAIN_PALETTE,
  terrainBufferLength,
} from './terrainTexture'

const SIZE = TERRAIN_TEXELS_PER_CELL

/** World from rows listed bottom-up, `width` cells per row. */
function makeWorld(rows: readonly (readonly BlockType[])[], width: number) {
  return {
    width,
    height: rows.length,
    cells: cellsFromBlocks(rows.flat()),
    seed: 'test',
    runNumber: 1,
    surfaceHeights: [],
    biomes: [],
    start: { x: 0, y: 0 },
    stockpile: { x: 0, y: 0 },
    buildings: [],
  } satisfies World
}

function texelAt(
  buffer: Uint8Array,
  width: number,
  x: number,
  y: number,
): number[] {
  const offset = (y * width * SIZE + x) * BYTES_PER_TEXEL
  return Array.from(buffer.subarray(offset, offset + BYTES_PER_TEXEL))
}

/** Centre texel of a cell, which never carries an edge highlight. */
function centreOf(buffer: Uint8Array, width: number, x: number, y: number) {
  const middle = Math.floor(SIZE / 2)
  return texelAt(buffer, width, x * SIZE + middle, y * SIZE + middle)
}

/** Bottom, middle and top texel rows of a cell's left/centre column. */
function rowsOf(buffer: Uint8Array, width: number, x: number, y: number) {
  const middle = Math.floor(SIZE / 2)
  return {
    bottom: texelAt(buffer, width, x * SIZE + middle, y * SIZE),
    middle: centreOf(buffer, width, x, y),
    top: texelAt(buffer, width, x * SIZE + middle, y * SIZE + SIZE - 1),
  }
}

function cellTexels(
  buffer: Uint8Array,
  width: number,
  cellX: number,
  cellY: number,
): number[][] {
  const result: number[][] = []
  for (let ty = 0; ty < SIZE; ty += 1) {
    for (let tx = 0; tx < SIZE; tx += 1) {
      result.push(texelAt(buffer, width, cellX * SIZE + tx, cellY * SIZE + ty))
    }
  }
  return result
}

function uniqueColorCount(pixels: readonly number[][]): number {
  return new Set(pixels.map((pixel) => pixel.join(','))).size
}

function fill(world: World): Uint8Array {
  const out = new Uint8Array(terrainBufferLength(world.width, world.height))
  fillTerrainTexels(world, out)
  return out
}

function rgbOf(block: BlockType): number[] {
  return [...parseHexColor(BLOCK_COLORS[block]), 255]
}

function luma(pixel: number[]): number {
  return pixel[0] + pixel[1] + pixel[2]
}

function distance(a: number[], b: number[]): number {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])
}

describe('terrain texel fill', () => {
  it('sizes the buffer at four bytes per supersampled texel', () => {
    expect(terrainBufferLength(160, 80)).toBe(160 * SIZE * 80 * SIZE * 4)
  })

  it('keeps world y = 0 (bedrock) in texture row 0, not flipped', () => {
    // Bottom row bedrock, top row iron.
    const out = fill(makeWorld([['bedrock'], ['iron']], 1))

    expect(distance(centreOf(out, 1, 0, 0), rgbOf('bedrock'))).toBeLessThan(15)
    expect(distance(centreOf(out, 1, 0, 1), rgbOf('iron'))).toBeLessThan(60)
  })

  it('darkens solid blocks with depth below the column surface', () => {
    // A 42-cell stone column next to a lone surface stone.
    const rows: BlockType[][] = []
    for (let y = 0; y < 42; y += 1)
      rows.push(['stone', y === 0 ? 'stone' : 'air'])
    const out = fill(makeWorld(rows, 2))

    const deep = centreOf(out, 2, 0, 0)
    const shallow = centreOf(out, 2, 1, 0)

    expect(luma(deep)).toBeLessThan(luma(shallow))
    // The deep cell is about one full shade step darker.
    expect(distance(deep, shallow)).toBeGreaterThan(20)
  })

  it('never darkens a block past the configured maximum', () => {
    const rows: BlockType[][] = []
    for (let y = 0; y < 60; y += 1) rows.push(['stone'])
    const out = fill(makeWorld(rows, 1))
    const base = parseHexColor(BLOCK_COLORS.stone)
    const deepest = centreOf(out, 1, 0, 0)
    const floor = Math.floor(base[0] * (1 - DEPTH_DARKEN)) - 1
    expect(deepest[0]).toBeGreaterThanOrEqual(floor)
    expect(depthFactorFor(0)).toBe(1)
  })

  it('lights the top edge of a block that faces air', () => {
    // air / stone / stone: the middle cell has air above it.
    const out = fill(makeWorld([['stone'], ['stone'], ['air']], 1))
    const { bottom, middle, top } = rowsOf(out, 1, 0, 1)
    const airBottom = rowsOf(
      fill(makeWorld([['air'], ['stone'], ['stone']], 1)),
      1,
      0,
      1,
    ).bottom

    expect(luma(top)).toBeGreaterThan(luma(middle))
    expect(luma(bottom)).toBeGreaterThan(luma(airBottom))
  })

  it('shadows the underside of a block that faces air', () => {
    // air / stone / stone: the middle cell overhangs air with rock above.
    const out = fill(makeWorld([['air'], ['stone'], ['stone']], 1))
    const { bottom, middle, top } = rowsOf(out, 1, 0, 1)
    const airTop = rowsOf(
      fill(makeWorld([['stone'], ['stone'], ['air']], 1)),
      1,
      0,
      1,
    ).top

    expect(luma(bottom)).toBeLessThan(luma(middle))
    expect(luma(top)).toBeLessThan(luma(airTop))
  })

  it('lights the side of a block that faces air', () => {
    const out = fill(makeWorld([['stone', 'air']], 2))
    const litSide = texelAt(out, 2, SIZE - 1, 0)
    const middle = centreOf(out, 2, 0, 0)
    expect(luma(litSide)).toBeGreaterThan(luma(middle))
  })

  it('shades air above the surface with a sky gradient', () => {
    const out = fill(makeWorld([['stone'], ['air'], ['air'], ['air']], 1))
    const low = centreOf(out, 1, 0, 1)
    const high = centreOf(out, 1, 0, 3)

    expect(distance(low, high)).toBeGreaterThan(0)
    expect(luma(high)).toBeLessThan(luma(low))
  })

  it('darkens air inside a tunnel with the depth of the pocket', () => {
    const tunnel = centreOf(
      fill(makeWorld([['stone'], ['air'], ['stone'], ['stone']], 1)),
      1,
      0,
      1,
    )
    const openSky = centreOf(
      fill(makeWorld([['stone'], ['air'], ['air'], ['air']], 1)),
      1,
      0,
      1,
    )
    expect(luma(tunnel)).toBeLessThan(luma(openSky))
  })

  it('rewrites in place so a mined cell becomes air', () => {
    const world = makeWorld([['stone'], ['stone']], 1)
    const out = fill(world)
    const mined = { ...world, cells: world.cells.slice() }
    mined.cells[1] = 0
    fillTerrainTexels(mined, out)

    expect(luma(centreOf(out, 1, 0, 1))).toBeLessThan(luma(rgbOf('stone')))
  })

  it('has a palette entry for every block id', () => {
    expect(TERRAIN_PALETTE.length).toBe(18 * BYTES_PER_TEXEL)
  })

  it('stays close to shadeForDepth across interior texels of a cell', () => {
    const out = fill(makeWorld([['stone']], 1))
    const expected = [
      ...shadeForDepth(parseHexColor(BLOCK_COLORS.stone), 0),
      255,
    ]
    const pixels = cellTexels(out, 1, 0, 0)
    expect(uniqueColorCount(pixels)).toBeGreaterThan(1)
    for (const pixel of pixels) {
      expect(distance(pixel, expected)).toBeLessThan(55)
    }
  })

  it('renders embedded ore nuggets inside stone host rock for minerals', () => {
    const minerals: readonly BlockType[] = ['coal', 'iron', 'crystal', 'relic']
    const stoneRgb = rgbOf('stone')
    for (const mineral of minerals) {
      const out = fill(makeWorld([[mineral]], 1))
      const pixels = cellTexels(out, 1, 0, 0)
      const mineralRgb = rgbOf(mineral)
      const hasStoneHost = pixels.some((p) => distance(p, stoneRgb) < 45)
      const hasOreNugget = pixels.some((p) => distance(p, mineralRgb) < 45)
      expect(hasStoneHost, `${mineral} should show stone host rock`).toBe(true)
      expect(hasOreNugget, `${mineral} should show ore nuggets`).toBe(true)
    }
  })

  it('renders deterministic surface/soil grain and grass overhang', () => {
    const world = makeWorld(
      [
        ['dirt', 'dirt', 'sandstone', 'ice'],
        ['grass', 'grass', 'sandstone', 'ice'],
      ],
      4,
    )
    const outA = fill(world)
    const outB = fill(world)
    expect(outA).toEqual(outB)

    for (let x = 0; x < 4; x += 1) {
      expect(uniqueColorCount(cellTexels(outA, 4, x, 1))).toBeGreaterThan(1)
    }

    // Grass cell bottom row carries dirt-tinted root overhang.
    const grassPixels = cellTexels(outA, 4, 0, 1)
    const dirtRgb = rgbOf('dirt')
    expect(grassPixels.some((p) => distance(p, dirtRgb) < 45)).toBe(true)
  })

  it('renders carved brick background walls inside tunnel air darker than sky', () => {
    const out = fill(makeWorld([['stone'], ['air'], ['stone'], ['stone']], 1))
    const tunnelPixels = cellTexels(out, 1, 0, 1)
    const openSky = centreOf(
      fill(makeWorld([['stone'], ['air'], ['air'], ['air']], 1)),
      1,
      0,
      1,
    )

    expect(uniqueColorCount(tunnelPixels)).toBeGreaterThan(1)
    for (const pixel of tunnelPixels) {
      expect(luma(pixel)).toBeLessThan(luma(openSky))
    }
  })

  it('renders biome-tinted sky and distant silhouette on tall worlds', () => {
    const makeColumn = (biome: BiomeId) => {
      const world = generateWorld(`sky-${biome}`, 1, 0)
      world.biomes.fill(biome)
      return world
    }
    const desertOut = fill(makeColumn('desert'))
    const frozenOut = fill(makeColumn('frozen'))

    const desertWorld = makeColumn('desert')
    const surfaceY = desertWorld.surfaceHeights[10]
    const desertHorizon = centreOf(
      desertOut,
      desertWorld.width,
      10,
      surfaceY + 1,
    )
    const frozenHorizon = centreOf(
      frozenOut,
      desertWorld.width,
      10,
      surfaceY + 1,
    )
    const desertHigh = centreOf(
      desertOut,
      desertWorld.width,
      10,
      desertWorld.height - 1,
    )

    expect(distance(desertHorizon, frozenHorizon)).toBeGreaterThan(0)
    expect(luma(desertHigh)).toBeLessThan(luma(desertHorizon))
  })
})

describe('incremental dirty-cell updates', () => {
  it('matches a fresh full fill byte-for-byte for underground, surface, and boundary mines', () => {
    const world = generateWorld('incremental-test', 1, 0)
    const out = new Uint8Array(terrainBufferLength(world.width, world.height))

    const initialStats = fillTerrainTexels(world, out)
    expect(initialStats.mode).toBe('full')

    const noopStats = fillTerrainTexels(world, out)
    expect(noopStats).toEqual({ mode: 'noop', dirtyCells: 0 })

    // 1. Mine an underground cell (does not change surface top).
    const undergroundY = world.surfaceHeights[40] - 5
    let current = clearCell(world, { x: 40, y: undergroundY })
    const undergroundStats = fillTerrainTexels(current, out)
    expect(undergroundStats).toEqual({ mode: 'incremental', dirtyCells: 5 })

    // 2. Mine the top surface cell (updates entire column sky + depth).
    const surfaceX = 42
    const surfaceY = world.surfaceHeights[surfaceX]
    current = clearCell(current, { x: surfaceX, y: surfaceY })
    const surfaceStats = fillTerrainTexels(current, out)
    expect(surfaceStats.mode).toBe('incremental')
    expect(surfaceStats.dirtyCells).toBeGreaterThanOrEqual(current.height)

    // 3. Mine world boundary cells (left edge, right edge, bottom corner, top sky).
    current = clearCell(current, { x: 0, y: current.surfaceHeights[0] })
    expect(fillTerrainTexels(current, out).mode).toBe('incremental')

    current = clearCell(current, {
      x: current.width - 1,
      y: current.surfaceHeights[current.width - 1],
    })
    expect(fillTerrainTexels(current, out).mode).toBe('incremental')

    current = clearCell(current, { x: 0, y: 0 })
    expect(fillTerrainTexels(current, out).mode).toBe('incremental')

    // 4. Verify byte-for-byte parity with a clean full fill.
    const expected = new Uint8Array(out.length)
    fillTerrainTexels(current, expected, { forceFull: true })
    expect(out).toEqual(expected)
  })

  it('handles clearing an entire column down to empty and restoring a cell', () => {
    const world = makeWorld([['stone'], ['stone'], ['air']], 1)
    const out = new Uint8Array(terrainBufferLength(1, 3))
    fillTerrainTexels(world, out)

    const cleared1 = clearCell(world, { x: 0, y: 1 })
    expect(fillTerrainTexels(cleared1, out).mode).toBe('incremental')

    const cleared2 = clearCell(cleared1, { x: 0, y: 0 })
    expect(fillTerrainTexels(cleared2, out).mode).toBe('incremental')

    const expectedEmpty = new Uint8Array(out.length)
    fillTerrainTexels(cleared2, expectedEmpty, { forceFull: true })
    expect(out).toEqual(expectedEmpty)

    // Restore a solid cell at y = 2 above empty column.
    const restoredCells = cleared2.cells.slice()
    restoredCells[2] = BLOCK_IDS.dirt
    const restored = { ...cleared2, cells: restoredCells }
    expect(fillTerrainTexels(restored, out).mode).toBe('incremental')

    const expectedRestored = new Uint8Array(out.length)
    fillTerrainTexels(restored, expectedRestored, { forceFull: true })
    expect(out).toEqual(expectedRestored)
  })

  it('falls back to full fill when seed, runNumber, or dimensions change', () => {
    const worldA = generateWorld('seed-a', 1, 0)
    const out = new Uint8Array(terrainBufferLength(worldA.width, worldA.height))
    expect(fillTerrainTexels(worldA, out).mode).toBe('full')

    const worldB = generateWorld('seed-b', 1, 0)
    expect(fillTerrainTexels(worldB, out).mode).toBe('full')

    const worldRun2 = generateWorld('seed-b', 2, 0)
    expect(fillTerrainTexels(worldRun2, out).mode).toBe('full')

    const expected = new Uint8Array(out.length)
    fillTerrainTexels(worldRun2, expected, { forceFull: true })
    expect(out).toEqual(expected)

    // Also verify swapping solid block id in-place without changing solidity.
    const mutated = { ...worldRun2, cells: worldRun2.cells.slice() }
    const idx = 5 * mutated.width + 5
    mutated.cells[idx] =
      mutated.cells[idx] === BLOCK_IDS.stone ? BLOCK_IDS.iron : BLOCK_IDS.stone
    expect(mutated.cells[idx]).not.toBe(AIR_ID)
    expect(fillTerrainTexels(mutated, out)).toEqual({
      mode: 'incremental',
      dirtyCells: 1,
    })

    const expectedMutated = new Uint8Array(out.length)
    fillTerrainTexels(mutated, expectedMutated, { forceFull: true })
    expect(out).toEqual(expectedMutated)
  })
})
