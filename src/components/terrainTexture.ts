import { BLOCK_ID_LIST } from '../game/blocks'
import { BIOME_DEFINITIONS, BLOCK_COLORS } from '../game/content'
import type { BiomeId, World } from '../game/types'
import { parseHexColor, type Rgb } from './colorMath'
import {
  fillCellMicroPalette,
  MICRO_PALETTE_STRIDE,
  PATTERN_BY_BLOCK_ID,
} from './terrainMicroTextures'
import {
  cellHash,
  DEPTH_SATURATION_CELLS,
  DISTANT_RIDGE_SHADOW,
  depthFactorFor,
  distantRidgeTexelY,
  EDGE_BOTTOM_DARKEN,
  EDGE_SIDE_LIGHTEN,
  EDGE_TOP_LIGHTEN,
  SKY_BIOME_TINT,
  SKY_FAR_COLOR,
  SKY_NEAR_COLOR,
  TERRAIN_TEXELS_PER_CELL,
  TUNNEL_DARKEN,
} from './terrainShading'

export const BYTES_PER_TEXEL = 4

export type TerrainWorldInput = Pick<World, 'cells' | 'width' | 'height'> &
  Partial<Pick<World, 'seed' | 'runNumber' | 'biomes'>>

export type TerrainUpdateStats = {
  mode: 'full' | 'incremental' | 'noop'
  dirtyCells: number
}

/**
 * Base RGBA bytes (sRGB) for every block id, straight from `BLOCK_COLORS`.
 * This is the unshaded palette: the HUD swatches show these values, while the
 * terrain texture shades them per cell (depth, sky, lit edges, micro-texture).
 */
export const TERRAIN_PALETTE: Uint8Array = (() => {
  const palette = new Uint8Array(BLOCK_ID_LIST.length * BYTES_PER_TEXEL)
  BLOCK_ID_LIST.forEach((block, id) => {
    const [r, g, b] = parseHexColor(BLOCK_COLORS[block])
    palette.set([r, g, b, 255], id * BYTES_PER_TEXEL)
  })
  return palette
})()

const AIR_ID = BLOCK_ID_LIST.indexOf('air')
const AIR_RGB = parseHexColor(BLOCK_COLORS.air)

const BASE_R = new Uint8Array(BLOCK_ID_LIST.length)
const BASE_G = new Uint8Array(BLOCK_ID_LIST.length)
const BASE_B = new Uint8Array(BLOCK_ID_LIST.length)
BLOCK_ID_LIST.forEach((block, id) => {
  const [r, g, b] = parseHexColor(BLOCK_COLORS[block])
  BASE_R[id] = r
  BASE_G[id] = g
  BASE_B[id] = b
})

const BIOME_ACCENTS: Record<BiomeId, Rgb> = {
  meadow: parseHexColor(BIOME_DEFINITIONS.meadow.accent),
  desert: parseHexColor(BIOME_DEFINITIONS.desert.accent),
  'red-rock': parseHexColor(BIOME_DEFINITIONS['red-rock'].accent),
  frozen: parseHexColor(BIOME_DEFINITIONS.frozen.accent),
  mushroom: parseHexColor(BIOME_DEFINITIONS.mushroom.accent),
}

// Reused across cells so the hot loop performs zero heap allocations.
const CELL_PALETTE_SCRATCH = new Uint8Array(MICRO_PALETTE_STRIDE)
const CELL_PALETTE_U32 = new Uint32Array(MICRO_PALETTE_STRIDE / 3)

const IS_LITTLE_ENDIAN = (() => {
  const probe = new Uint32Array(1)
  probe[0] = 0x01020304
  return new Uint8Array(probe.buffer)[0] === 0x04
})()

function packRgba(r: number, g: number, b: number): number {
  return IS_LITTLE_ENDIAN
    ? ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0
    : ((r << 24) | (g << 16) | (b << 8) | 255) >>> 0
}

const TOP_LIGHT_K = Math.round(EDGE_TOP_LIGHTEN * 256)
const SIDE_LIGHT_K = Math.round(EDGE_SIDE_LIGHTEN * 256)
const BOTTOM_DARK_K = Math.round(EDGE_BOTTOM_DARKEN * 256)

type TerrainBufferState = {
  width: number
  height: number
  seed: string | undefined
  runNumber: number | undefined
  biomesRef: readonly BiomeId[] | undefined
  cells: Uint8Array
  tops: Int16Array
  ridgeHeights: Int16Array
  dirtyMask: Uint8Array
  dirtyIndices: Int32Array
  changedIndices: Int32Array
  dirtyColumns: Uint8Array
  dirtyCount: number
  out32: Uint32Array | null
}

const bufferStates = new WeakMap<Uint8Array, TerrainBufferState>()

/** Size in bytes of the RGBA buffer for a width x height world. */
export function terrainBufferLength(width: number, height: number): number {
  const texels = TERRAIN_TEXELS_PER_CELL
  return width * texels * height * texels * BYTES_PER_TEXEL
}

function findColumnTop(
  cells: Uint8Array,
  width: number,
  height: number,
  x: number,
): number {
  for (let y = height - 1; y >= 0; y -= 1) {
    if (cells[y * width + x] !== AIR_ID) return y
  }
  return -1
}

/** Topmost solid row per column, or -1 for an empty column. */
function computeSurfaceTops(
  cells: Uint8Array,
  width: number,
  height: number,
  outTops: Int16Array,
): void {
  outTops.fill(-1)
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width
    for (let x = 0; x < width; x += 1) {
      if (outTops[x] === -1 && cells[row + x] !== AIR_ID) outTops[x] = y
    }
  }
}

/**
 * Whether a cell blocks light. Outside the map counts as solid so the world
 * border does not grow a lit rim along its outside face.
 */
function solidAt(
  cells: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  if (x < 0 || y < 0 || x >= width || y >= height) return true
  return cells[y * width + x] !== AIR_ID
}

function writeTexel(
  out: Uint8Array,
  offset: number,
  r: number,
  g: number,
  b: number,
): void {
  out[offset] = r
  out[offset + 1] = g
  out[offset + 2] = b
  out[offset + 3] = 255
}

function mixByte(from: number, to: number, amount: number): number {
  return Math.round(from + (to - from) * amount)
}

function renderSkyCell(
  world: TerrainWorldInput,
  height: number,
  surface: number,
  ridgeHeights: Int16Array,
  texelsPerRow: number,
  cellX: number,
  cellY: number,
  out: Uint8Array,
  out32: Uint32Array | null,
): void {
  const size = TERRAIN_TEXELS_PER_CELL
  const heightAboveSurface = cellY - surface
  const skyHeight = Math.max(1, height - 1 - surface)
  const t = Math.max(0, Math.min(1, heightAboveSurface / skyHeight))

  let sr = mixByte(SKY_NEAR_COLOR[0], SKY_FAR_COLOR[0], t)
  let sg = mixByte(SKY_NEAR_COLOR[1], SKY_FAR_COLOR[1], t)
  let sb = mixByte(SKY_NEAR_COLOR[2], SKY_FAR_COLOR[2], t)

  const biome = world.biomes?.[cellX]
  if (biome) {
    const accent = BIOME_ACCENTS[biome]
    if (accent) {
      const horizonWeight = (1 - t) * (1 - t)
      const tint = SKY_BIOME_TINT * horizonWeight
      sr = mixByte(sr, accent[0], tint)
      sg = mixByte(sg, accent[1], tint)
      sb = mixByte(sb, accent[2], tint)
    }
  }

  const baseX = cellX * size
  const baseY = cellY * size

  if (height < 16) {
    if (out32) {
      const skyU32 = packRgba(sr, sg, sb)
      for (let ty = 0; ty < size; ty += 1) {
        const rowOffset = (baseY + ty) * texelsPerRow + baseX
        out32.fill(skyU32, rowOffset, rowOffset + size)
      }
      return
    }
    for (let ty = 0; ty < size; ty += 1) {
      const rowOffset = (baseY + ty) * texelsPerRow + baseX
      for (let tx = 0; tx < size; tx += 1) {
        writeTexel(out, (rowOffset + tx) * BYTES_PER_TEXEL, sr, sg, sb)
      }
    }
    return
  }

  const ridgeR = mixByte(sr, DISTANT_RIDGE_SHADOW[0], 0.2)
  const ridgeG = mixByte(sg, DISTANT_RIDGE_SHADOW[1], 0.2)
  const ridgeB = mixByte(sb, DISTANT_RIDGE_SHADOW[2], 0.2)
  const crestR = mixByte(sr, DISTANT_RIDGE_SHADOW[0], 0.12)
  const crestG = mixByte(sg, DISTANT_RIDGE_SHADOW[1], 0.12)
  const crestB = mixByte(sb, DISTANT_RIDGE_SHADOW[2], 0.12)

  if (out32) {
    const skyU32 = packRgba(sr, sg, sb)
    const ridgeU32 = packRgba(ridgeR, ridgeG, ridgeB)
    const crestU32 = packRgba(crestR, crestG, crestB)
    const allowStars = heightAboveSurface >= 6
    const starU32 = allowStars
      ? packRgba(
          Math.min(255, sr + 14),
          Math.min(255, sg + 16),
          Math.min(255, sb + 18),
        )
      : skyU32

    for (let ty = 0; ty < size; ty += 1) {
      const gy = baseY + ty
      const rowOffset = gy * texelsPerRow + baseX
      for (let tx = 0; tx < size; tx += 1) {
        const gx = baseX + tx
        const ridgeY = ridgeHeights[gx]
        out32[rowOffset + tx] =
          gy < ridgeY
            ? ridgeU32
            : gy === ridgeY
              ? crestU32
              : allowStars && (cellHash(gx, gy) & 511) === 0
                ? starU32
                : skyU32
      }
    }
    return
  }

  for (let ty = 0; ty < size; ty += 1) {
    const gy = baseY + ty
    const rowOffset = gy * texelsPerRow + baseX
    for (let tx = 0; tx < size; tx += 1) {
      const gx = baseX + tx
      const ridgeY = ridgeHeights[gx]
      let r = sr
      let g = sg
      let b = sb
      if (gy < ridgeY) {
        r = ridgeR
        g = ridgeG
        b = ridgeB
      } else if (gy === ridgeY) {
        r = crestR
        g = crestG
        b = crestB
      } else if (heightAboveSurface >= 6 && (cellHash(gx, gy) & 511) === 0) {
        r = Math.min(255, sr + 14)
        g = Math.min(255, sg + 16)
        b = Math.min(255, sb + 18)
      }
      writeTexel(out, (rowOffset + tx) * BYTES_PER_TEXEL, r, g, b)
    }
  }
}

function brickToneFactor(brickX: number, brickY: number): number {
  const bucket = cellHash(brickX, brickY) & 3
  if (bucket === 1) return 0.94
  if (bucket === 2) return 0.97
  return 1
}

function renderTunnelAirCell(
  depth: number,
  texelsPerRow: number,
  cellX: number,
  cellY: number,
  out: Uint8Array,
): void {
  const size = TERRAIN_TEXELS_PER_CELL
  const t = Math.max(0, Math.min(1, depth / DEPTH_SATURATION_CELLS))
  const factor = 1 - TUNNEL_DARKEN * t
  const ar = Math.round(AIR_RGB[0] * factor)
  const ag = Math.round(AIR_RGB[1] * factor)
  const ab = Math.round(AIR_RGB[2] * factor)

  const mortarR = Math.round(ar * 0.82)
  const mortarG = Math.round(ag * 0.82)
  const mortarB = Math.round(ab * 0.82)

  const upperFactor = brickToneFactor(cellX, cellY * 2 + 1)
  const upperR = Math.round(ar * upperFactor)
  const upperG = Math.round(ag * upperFactor)
  const upperB = Math.round(ab * upperFactor)

  const lowerLeftFactor = brickToneFactor(cellX - 1, cellY * 2)
  const lowerLeftR = Math.round(ar * lowerLeftFactor)
  const lowerLeftG = Math.round(ag * lowerLeftFactor)
  const lowerLeftB = Math.round(ab * lowerLeftFactor)

  const lowerRightFactor = brickToneFactor(cellX, cellY * 2)
  const lowerRightR = Math.round(ar * lowerRightFactor)
  const lowerRightG = Math.round(ag * lowerRightFactor)
  const lowerRightB = Math.round(ab * lowerRightFactor)

  const baseX = cellX * size
  const baseY = cellY * size

  // 2-course running-bond carved stone wall: mortar at ty = 3 and ty = 7,
  // vertical joints at tx = 7 (upper course) and tx = 3 (lower course).
  for (let ty = 0; ty < size; ty += 1) {
    const rowOffset = (baseY + ty) * texelsPerRow + baseX
    if (ty === 3 || ty === 7) {
      for (let tx = 0; tx < size; tx += 1) {
        writeTexel(
          out,
          (rowOffset + tx) * BYTES_PER_TEXEL,
          mortarR,
          mortarG,
          mortarB,
        )
      }
      continue
    }

    if (ty >= 4) {
      for (let tx = 0; tx < size; tx += 1) {
        const isMortar = tx === 7
        writeTexel(
          out,
          (rowOffset + tx) * BYTES_PER_TEXEL,
          isMortar ? mortarR : upperR,
          isMortar ? mortarG : upperG,
          isMortar ? mortarB : upperB,
        )
      }
      continue
    }

    for (let tx = 0; tx < size; tx += 1) {
      if (tx === 3) {
        writeTexel(
          out,
          (rowOffset + tx) * BYTES_PER_TEXEL,
          mortarR,
          mortarG,
          mortarB,
        )
      } else if (tx < 3) {
        writeTexel(
          out,
          (rowOffset + tx) * BYTES_PER_TEXEL,
          lowerLeftR,
          lowerLeftG,
          lowerLeftB,
        )
      } else {
        writeTexel(
          out,
          (rowOffset + tx) * BYTES_PER_TEXEL,
          lowerRightR,
          lowerRightG,
          lowerRightB,
        )
      }
    }
  }
}

function renderSolidCell(
  cells: Uint8Array,
  width: number,
  height: number,
  id: number,
  depth: number,
  texelsPerRow: number,
  cellX: number,
  cellY: number,
  out: Uint8Array,
  out32: Uint32Array | null,
): void {
  const size = TERRAIN_TEXELS_PER_CELL
  const factor = depthFactorFor(depth)
  fillCellMicroPalette(
    CELL_PALETTE_SCRATCH,
    id,
    BASE_R[id],
    BASE_G[id],
    BASE_B[id],
    factor,
  )

  const patternSet = PATTERN_BY_BLOCK_ID[id]
  const hash = cellHash(cellX, cellY)
  const pattern = patternSet
    ? patternSet.variants[hash % patternSet.variants.length]
    : null
  const flipX = (hash & 8) !== 0
  const flipY = Boolean(patternSet?.allowFlipY && (hash & 16) !== 0)

  const topEdge = !solidAt(cells, width, height, cellX, cellY + 1)
  const bottomEdge = !solidAt(cells, width, height, cellX, cellY - 1)
  const leftEdge = !solidAt(cells, width, height, cellX - 1, cellY)
  const rightEdge = !solidAt(cells, width, height, cellX + 1, cellY)

  const baseX = cellX * size
  const baseY = cellY * size

  if (out32 && !topEdge && !bottomEdge && !leftEdge && !rightEdge) {
    for (let s = 0; s < CELL_PALETTE_U32.length; s += 1) {
      const pOffset = s * 3
      CELL_PALETTE_U32[s] = packRgba(
        CELL_PALETTE_SCRATCH[pOffset],
        CELL_PALETTE_SCRATCH[pOffset + 1],
        CELL_PALETTE_SCRATCH[pOffset + 2],
      )
    }

    if (!pattern) {
      const fillU32 = CELL_PALETTE_U32[0]
      for (let ty = 0; ty < size; ty += 1) {
        const rowOffset = (baseY + ty) * texelsPerRow + baseX
        out32.fill(fillU32, rowOffset, rowOffset + size)
      }
      return
    }

    for (let ty = 0; ty < size; ty += 1) {
      const rowOffset = (baseY + ty) * texelsPerRow + baseX
      const pyRow = (flipY ? size - 1 - ty : ty) * size
      if (flipX) {
        for (let tx = 0; tx < size; tx += 1) {
          out32[rowOffset + tx] =
            CELL_PALETTE_U32[pattern[pyRow + size - 1 - tx]]
        }
      } else {
        for (let tx = 0; tx < size; tx += 1) {
          out32[rowOffset + tx] = CELL_PALETTE_U32[pattern[pyRow + tx]]
        }
      }
    }
    return
  }

  for (let ty = 0; ty < size; ty += 1) {
    // Texture row 0 is the bottom of the world, so texel row 0 is the cell's
    // bottom edge and row size - 1 is its top edge.
    const rowOffset = (baseY + ty) * texelsPerRow + baseX
    const py = flipY ? size - 1 - ty : ty
    const pyRow = py * size
    const onTop = ty === size - 1 && topEdge
    const onBottom = !onTop && ty === 0 && bottomEdge

    for (let tx = 0; tx < size; tx += 1) {
      const px = flipX ? size - 1 - tx : tx
      const slot = pattern ? pattern[pyRow + px] : 0
      const pOffset = slot * 3
      let r = CELL_PALETTE_SCRATCH[pOffset]
      let g = CELL_PALETTE_SCRATCH[pOffset + 1]
      let b = CELL_PALETTE_SCRATCH[pOffset + 2]

      if (onTop) {
        r = (r * (256 - TOP_LIGHT_K) + 255 * TOP_LIGHT_K + 128) >> 8
        g = (g * (256 - TOP_LIGHT_K) + 255 * TOP_LIGHT_K + 128) >> 8
        b = (b * (256 - TOP_LIGHT_K) + 255 * TOP_LIGHT_K + 128) >> 8
      } else if (onBottom) {
        r = (r * (256 - BOTTOM_DARK_K) + 128) >> 8
        g = (g * (256 - BOTTOM_DARK_K) + 128) >> 8
        b = (b * (256 - BOTTOM_DARK_K) + 128) >> 8
      } else if ((tx === 0 && leftEdge) || (tx === size - 1 && rightEdge)) {
        r = (r * (256 - SIDE_LIGHT_K) + 255 * SIDE_LIGHT_K + 128) >> 8
        g = (g * (256 - SIDE_LIGHT_K) + 255 * SIDE_LIGHT_K + 128) >> 8
        b = (b * (256 - SIDE_LIGHT_K) + 255 * SIDE_LIGHT_K + 128) >> 8
      }

      if (out32) {
        out32[rowOffset + tx] = packRgba(r, g, b)
      } else {
        writeTexel(out, (rowOffset + tx) * BYTES_PER_TEXEL, r, g, b)
      }
    }
  }
}

function renderCell(
  world: TerrainWorldInput,
  cells: Uint8Array,
  width: number,
  height: number,
  tops: Int16Array,
  ridgeHeights: Int16Array,
  texelsPerRow: number,
  cellX: number,
  cellY: number,
  out: Uint8Array,
  out32: Uint32Array | null,
): void {
  const id = cells[cellY * width + cellX]
  const surface = tops[cellX]
  const depth = surface > cellY ? surface - cellY : 0

  if (id === AIR_ID) {
    if (surface >= 0 && cellY > surface) {
      renderSkyCell(
        world,
        height,
        surface,
        ridgeHeights,
        texelsPerRow,
        cellX,
        cellY,
        out,
        out32,
      )
    } else {
      renderTunnelAirCell(depth, texelsPerRow, cellX, cellY, out)
    }
    return
  }

  renderSolidCell(
    cells,
    width,
    height,
    id,
    depth,
    texelsPerRow,
    cellX,
    cellY,
    out,
    out32,
  )
}

function computeRidgeHeights(height: number, outHeights: Int16Array): void {
  for (let gx = 0; gx < outHeights.length; gx += 1) {
    outHeights[gx] = distantRidgeTexelY(gx, height)
  }
}

function createBufferState(
  world: TerrainWorldInput,
  totalCells: number,
  out: Uint8Array,
): TerrainBufferState {
  const maxIncremental = Math.max(16, totalCells >> 2)
  const ridgeHeights = new Int16Array(world.width * TERRAIN_TEXELS_PER_CELL)
  computeRidgeHeights(world.height, ridgeHeights)
  const out32 =
    (out.byteOffset & 3) === 0 && (out.byteLength & 3) === 0
      ? new Uint32Array(out.buffer, out.byteOffset, out.byteLength >>> 2)
      : null
  return {
    width: world.width,
    height: world.height,
    seed: world.seed,
    runNumber: world.runNumber,
    biomesRef: world.biomes,
    cells: new Uint8Array(totalCells),
    tops: new Int16Array(world.width),
    ridgeHeights,
    dirtyMask: new Uint8Array(totalCells),
    dirtyIndices: new Int32Array(totalCells),
    changedIndices: new Int32Array(maxIncremental),
    dirtyColumns: new Uint8Array(world.width),
    dirtyCount: 0,
    out32,
  }
}

function markDirty(state: TerrainBufferState, index: number): void {
  if (state.dirtyMask[index] === 0) {
    state.dirtyMask[index] = 1
    state.dirtyIndices[state.dirtyCount] = index
    state.dirtyCount += 1
  }
}

function runFullFill(
  world: TerrainWorldInput,
  out: Uint8Array,
  existingState: TerrainBufferState | undefined,
): TerrainUpdateStats {
  const { cells, width, height } = world
  const totalCells = width * height
  const state =
    existingState &&
    existingState.cells.length === totalCells &&
    existingState.width === width &&
    existingState.height === height
      ? existingState
      : createBufferState(world, totalCells, out)

  state.width = width
  state.height = height
  state.seed = world.seed
  state.runNumber = world.runNumber
  state.biomesRef = world.biomes
  state.cells.set(cells)
  state.dirtyCount = 0
  state.dirtyMask.fill(0)
  state.dirtyColumns.fill(0)
  computeSurfaceTops(cells, width, height, state.tops)
  bufferStates.set(out, state)

  const texelsPerRow = width * TERRAIN_TEXELS_PER_CELL
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      renderCell(
        world,
        cells,
        width,
        height,
        state.tops,
        state.ridgeHeights,
        texelsPerRow,
        x,
        y,
        out,
        state.out32,
      )
    }
  }

  return { mode: 'full', dirtyCells: totalCells }
}

/**
 * Updates the terrain texture buffer `out` for `world`.
 *
 * Performs incremental dirty-cell + orthogonal neighbor (and column surface)
 * updates whenever only a subset of cells changed, falling back to a full fill
 * on initial load, world dimension changes, seed/run/biome changes, or large
 * bulk edits.
 */
export function fillTerrainTexels(
  world: TerrainWorldInput,
  out: Uint8Array,
  options?: { forceFull?: boolean },
): TerrainUpdateStats {
  const { cells, width, height } = world
  const totalCells = width * height
  const state = bufferStates.get(out)

  if (
    options?.forceFull ||
    !state ||
    state.width !== width ||
    state.height !== height ||
    state.seed !== world.seed ||
    state.runNumber !== world.runNumber ||
    state.biomesRef !== world.biomes ||
    state.cells.length !== totalCells
  ) {
    return runFullFill(world, out, state)
  }

  const prevCells = state.cells
  const maxIncremental = state.changedIndices.length
  let changedCount = 0

  for (let i = 0; i < totalCells; i += 1) {
    if (cells[i] !== prevCells[i]) {
      if (changedCount >= maxIncremental) {
        return runFullFill(world, out, state)
      }
      state.changedIndices[changedCount] = i
      changedCount += 1
    }
  }

  if (changedCount === 0) {
    return { mode: 'noop', dirtyCells: 0 }
  }

  for (let c = 0; c < changedCount; c += 1) {
    const idx: number = state.changedIndices[c]
    const wasSolid = prevCells[idx] !== AIR_ID
    const isSolid = cells[idx] !== AIR_ID
    const x = idx % width
    const y = (idx - x) / width

    markDirty(state, idx)

    if (wasSolid !== isSolid) {
      if (x > 0) markDirty(state, idx - 1)
      if (x + 1 < width) markDirty(state, idx + 1)
      if (y > 0) markDirty(state, idx - width)
      if (y + 1 < height) markDirty(state, idx + width)

      if ((isSolid && y > state.tops[x]) || (!isSolid && y === state.tops[x])) {
        state.dirtyColumns[x] = 1
      }
    }
  }

  prevCells.set(cells)

  for (let x = 0; x < width; x += 1) {
    if (state.dirtyColumns[x] === 0) continue
    state.dirtyColumns[x] = 0
    const newTop = findColumnTop(cells, width, height, x)
    if (newTop !== state.tops[x]) {
      state.tops[x] = newTop
      for (let ry = 0; ry < height; ry += 1) {
        markDirty(state, ry * width + x)
      }
    }
  }

  const texelsPerRow = width * TERRAIN_TEXELS_PER_CELL
  const dirtyCells = state.dirtyCount
  for (let k = 0; k < dirtyCells; k += 1) {
    const cellIndex = state.dirtyIndices[k]
    state.dirtyMask[cellIndex] = 0
    const cx = cellIndex % width
    const cy = (cellIndex - cx) / width
    renderCell(
      world,
      cells,
      width,
      height,
      state.tops,
      state.ridgeHeights,
      texelsPerRow,
      cx,
      cy,
      out,
      state.out32,
    )
  }
  state.dirtyCount = 0

  return { mode: 'incremental', dirtyCells }
}
