import { BUILDING_COLORS } from '../game/content'
import type { BuildingState, BuildingType } from '../game/types'
import { mixRgb, parseHexColor, type Rgb } from './colorMath'

/**
 * Procedural pixel-art sprites for completed buildings.
 *
 * Pure art and RGBA byte builder (no Three.js, no React), matching
 * `dwarfSprite.ts` at 12 texels per world cell. Textures are cached in
 * `buildingTexture.ts` using a small quantized key so storage fill updates
 * never allocate unbounded GPU textures.
 */

/** Completed building texels per world cell on each axis. */
export const BUILDING_TEXELS_PER_CELL = 12

/** Discrete fill buckets for storage buildings (0 = empty, 12 = full). */
export const BUILDING_FILL_STEPS = 12

export type BuildingConnections = {
  top?: boolean
  bottom?: boolean
  left?: boolean
  right?: boolean
}

export type BuildingSpriteSpec = {
  type: BuildingType
  widthCells: number
  heightCells: number
  fill?: number
  connections?: BuildingConnections
}

export type BuildingRgba = {
  width: number
  height: number
  data: Uint8Array
}

type Rgba = [number, number, number, number]

function rgba(rgb: Rgb, alpha = 255): Rgba {
  return [rgb[0], rgb[1], rgb[2], alpha]
}

function hexRgba(hex: string): Rgba {
  return rgba(parseHexColor(hex))
}

const OUTLINE = hexRgba('#131a1f')
const WOOD_LIGHT = hexRgba('#c7965d')
const WOOD = hexRgba('#9e6d3d')
const WOOD_DARK = hexRgba('#6b4523')
const STONE_LIGHT = hexRgba('#97a1ab')
const STONE = hexRgba('#727c85')
const STONE_DARK = hexRgba('#495159')
const IRON = hexRgba('#8d99a6')
const IRON_DARK = hexRgba('#4c5560')
const LANTERN_CORE = hexRgba('#fff1b5')
const LANTERN_GLOW = hexRgba('#f5c542')
const LANTERN_RIM = hexRgba('#d97c2b')
const GAUGE_BG = hexRgba('#1e2429')
const GAUGE_FILL = hexRgba('#f1e7c8')
const GAUGE_HIGHLIGHT = hexRgba('#fff7dd')
const CRATE_LIGHT = hexRgba('#d3a668')
const CRATE = hexRgba('#aa7a42')
const CRATE_DARK = hexRgba('#744e25')
const ORE_STONE = hexRgba('#6d767e')
const ORE_IRON = hexRgba('#bf623d')
const ORE_CRYSTAL = hexRgba('#1ed4ae')
const ORE_GOLD = hexRgba('#eec94d')

const BUILDING_PALETTE: Readonly<
  Record<BuildingType, { base: Rgba; light: Rgba; dark: Rgba }>
> = (() => {
  const result = {} as Record<
    BuildingType,
    { base: Rgba; light: Rgba; dark: Rgba }
  >
  for (const type of Object.keys(BUILDING_COLORS) as BuildingType[]) {
    const rgb = parseHexColor(BUILDING_COLORS[type])
    result[type] = {
      base: rgba(rgb),
      light: rgba(mixRgb(rgb, [255, 255, 255], 0.25)),
      dark: rgba(mixRgb(rgb, [0, 0, 0], 0.35)),
    }
  }
  return result
})()

/**
 * Storage fill ratio in `[0, 1]` for a building, or `0` if it has no storage.
 */
export function buildingStorageFill(
  building: Pick<BuildingState, 'storage'>,
): number {
  if (!building.storage) return 0
  let stored = 0
  for (const amount of Object.values(building.storage.inventory ?? {})) {
    stored += Math.max(0, amount ?? 0)
  }
  const capacity = Math.max(1, building.storage.capacity)
  return Math.max(0, Math.min(1, stored / capacity))
}

/**
 * Maps a `[0, 1]` storage fill ratio to `0..BUILDING_FILL_STEPS`.
 * Preserves the distinction between truly empty (`0`), non-empty partial
 * (`1..BUILDING_FILL_STEPS - 1`), and truly full (`BUILDING_FILL_STEPS`).
 */
export function quantizeBuildingFill(fill: number): number {
  if (!Number.isFinite(fill) || fill <= 0) return 0
  if (fill >= 1) return BUILDING_FILL_STEPS
  return Math.min(
    BUILDING_FILL_STEPS - 1,
    Math.max(1, Math.round(fill * BUILDING_FILL_STEPS)),
  )
}

/** Pixel dimensions for a building footprint in cells. */
export function buildingSpriteDimensions(
  widthCells: number,
  heightCells: number,
): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(widthCells)) * BUILDING_TEXELS_PER_CELL,
    height: Math.max(1, Math.round(heightCells)) * BUILDING_TEXELS_PER_CELL,
  }
}

/**
 * Canonical cache key for a building sprite spec. Ignores irrelevant fields
 * (e.g. fill on ladders/bridges, neighbor flags on sheds/stockpiles) so
 * identical sprites always reuse one cached texture.
 */
export function buildingSpriteKey(spec: BuildingSpriteSpec): string {
  const width = Math.max(1, Math.round(spec.widthCells))
  const height = Math.max(1, Math.round(spec.heightCells))
  if (spec.type === 'ladder') {
    const top = spec.connections?.top ? 1 : 0
    const bottom = spec.connections?.bottom ? 1 : 0
    return `ladder:${width}x${height}:t${top}b${bottom}`
  }
  if (spec.type === 'bridge') {
    const left = spec.connections?.left ? 1 : 0
    const right = spec.connections?.right ? 1 : 0
    return `bridge:${width}x${height}:l${left}r${right}`
  }
  const fillStep = quantizeBuildingFill(spec.fill ?? 0)
  return `${spec.type}:${width}x${height}:f${fillStep}`
}

/**
 * Computes neighbor connection flags for every completed ladder and bridge in
 * `O(buildings)` time so `BuildingLayer` can pass stable primitive booleans.
 */
export function collectBuildingConnections(
  buildings: readonly BuildingState[],
): Map<string, BuildingConnections> {
  const completedTypes = new Map<string, BuildingType>()
  for (const building of buildings) {
    if (building.construction !== 'completed') continue
    for (
      let y = building.position.y;
      y < building.position.y + building.height;
      y += 1
    ) {
      for (
        let x = building.position.x;
        x < building.position.x + building.width;
        x += 1
      ) {
        completedTypes.set(`${x}:${y}`, building.type)
      }
    }
  }

  const connections = new Map<string, BuildingConnections>()
  for (const building of buildings) {
    if (building.construction !== 'completed') continue
    const { x, y } = building.position
    if (building.type === 'ladder') {
      connections.set(building.id, {
        top: completedTypes.get(`${x}:${y + building.height}`) === 'ladder',
        bottom: completedTypes.get(`${x}:${y - 1}`) === 'ladder',
      })
    } else if (building.type === 'bridge') {
      connections.set(building.id, {
        left: completedTypes.get(`${x - 1}:${y}`) === 'bridge',
        right: completedTypes.get(`${x + building.width}:${y}`) === 'bridge',
      })
    }
  }
  return connections
}

type Canvas = {
  width: number
  height: number
  data: Uint8Array
  put: (x: number, y: number, color: Rgba) => void
  fillRect: (x: number, y: number, w: number, h: number, color: Rgba) => void
  paintGrid: (
    originX: number,
    originY: number,
    rows: readonly string[],
    legend: Readonly<Record<string, Rgba>>,
  ) => void
}

function createCanvas(width: number, height: number): Canvas {
  const data = new Uint8Array(width * height * 4)
  const put = (x: number, y: number, color: Rgba) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return
    const offset = (y * width + x) * 4
    data[offset] = color[0]
    data[offset + 1] = color[1]
    data[offset + 2] = color[2]
    data[offset + 3] = color[3]
  }
  const fillRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: Rgba,
  ) => {
    for (let dy = 0; dy < h; dy += 1) {
      for (let dx = 0; dx < w; dx += 1) {
        put(x + dx, y + dy, color)
      }
    }
  }
  const paintGrid = (
    originX: number,
    originY: number,
    rows: readonly string[],
    legend: Readonly<Record<string, Rgba>>,
  ) => {
    for (let y = 0; y < rows.length; y += 1) {
      const row = rows[y]
      for (let x = 0; x < row.length; x += 1) {
        const glyph = row[x]
        if (!glyph || glyph === '.') continue
        const color = legend[glyph]
        if (color) put(originX + x, originY + y, color)
      }
    }
  }
  return { width, height, data, put, fillRect, paintGrid }
}

/**
 * Draws a dark-framed horizontal fill gauge at `(x, y)` with outer size
 * `(outerWidth, 4)` and a 2-texel-tall fill bar inside.
 */
function drawFillGauge(
  canvas: Canvas,
  x: number,
  y: number,
  outerWidth: number,
  fillStep: number,
): void {
  const innerWidth = Math.max(1, outerWidth - 2)
  canvas.fillRect(x, y, outerWidth, 4, OUTLINE)
  canvas.fillRect(x + 1, y + 1, innerWidth, 2, GAUGE_BG)

  const litCols =
    fillStep <= 0
      ? 0
      : fillStep >= BUILDING_FILL_STEPS
        ? innerWidth
        : Math.min(
            innerWidth - 1,
            Math.max(
              1,
              Math.round((fillStep / BUILDING_FILL_STEPS) * innerWidth),
            ),
          )

  if (litCols > 0) {
    canvas.fillRect(x + 1, y + 1, litCols, 1, GAUGE_HIGHLIGHT)
    canvas.fillRect(x + 1, y + 2, litCols, 1, GAUGE_FILL)
  }
}

function drawCrate(
  canvas: Canvas,
  x: number,
  y: number,
  w: number,
  h: number,
  goldTrim = false,
): void {
  canvas.fillRect(x, y, w, h, OUTLINE)
  if (w < 3 || h < 3) return
  canvas.fillRect(x + 1, y + 1, w - 2, h - 2, CRATE)
  canvas.fillRect(x + 1, y + 1, w - 2, 1, CRATE_LIGHT)
  canvas.fillRect(x + 1, y + h - 2, w - 2, 1, CRATE_DARK)
  if (w >= 5 && h >= 4) {
    canvas.put(x + 2, y + 2, goldTrim ? ORE_GOLD : CRATE_DARK)
    canvas.put(x + w - 3, y + 2, goldTrim ? ORE_GOLD : CRATE_LIGHT)
  }
}

function drawOreMound(
  canvas: Canvas,
  x: number,
  y: number,
  w: number,
  glintA: Rgba,
  glintB: Rgba,
): void {
  if (w < 4) return
  canvas.fillRect(x + 1, y, w - 2, 1, OUTLINE)
  canvas.fillRect(x, y + 1, w, 2, OUTLINE)
  canvas.fillRect(x + 1, y + 1, w - 2, 1, STONE_LIGHT)
  canvas.fillRect(x + 1, y + 2, w - 2, 1, ORE_STONE)
  canvas.put(x + 1, y + 1, glintA)
  if (w >= 5) canvas.put(x + w - 3, y + 2, glintB)
  if (w >= 6) canvas.put(x + 3, y + 1, glintB)
}

function paintLadder(canvas: Canvas, connections: BuildingConnections): void {
  const accent = BUILDING_PALETTE.ladder.base
  const leftRailX = Math.floor(canvas.width / 2) - 5
  const rightRailX = Math.floor(canvas.width / 2) + 2
  const connectTop = Boolean(connections.top)
  const connectBottom = Boolean(connections.bottom)

  for (let y = 0; y < canvas.height; y += 1) {
    const isTopCap = y === 0 && !connectTop
    const isBottomCap = y === canvas.height - 1 && !connectBottom
    if (isTopCap || isBottomCap) {
      canvas.fillRect(leftRailX, y, 3, 1, OUTLINE)
      canvas.fillRect(rightRailX, y, 3, 1, OUTLINE)
      continue
    }

    // Continuous wooden side rails.
    canvas.put(leftRailX, y, OUTLINE)
    canvas.put(leftRailX + 1, y, WOOD_LIGHT)
    canvas.put(leftRailX + 2, y, OUTLINE)

    canvas.put(rightRailX, y, OUTLINE)
    canvas.put(rightRailX + 1, y, WOOD_LIGHT)
    canvas.put(rightRailX + 2, y, OUTLINE)

    // Periodic rungs (every 4 texels) line up seamlessly across vertical stacks.
    const phase = y % 4
    if (phase === 1) {
      canvas.put(leftRailX + 1, y, accent)
      canvas.put(rightRailX + 1, y, accent)
      canvas.fillRect(
        leftRailX + 2,
        y,
        rightRailX - (leftRailX + 2) + 1,
        1,
        WOOD_LIGHT,
      )
    } else if (phase === 2) {
      canvas.fillRect(
        leftRailX + 3,
        y,
        rightRailX - (leftRailX + 3),
        1,
        WOOD_DARK,
      )
    }
  }
}

function paintBridge(canvas: Canvas, connections: BuildingConnections): void {
  const accent = BUILDING_PALETTE.bridge.base
  const connectLeft = Boolean(connections.left)
  const connectRight = Boolean(connections.right)

  // Continuous horizontal plank deck flush with top of cell (y = 0..4).
  for (let x = 0; x < canvas.width; x += 1) {
    const isPlankSeam = x % 4 === 3
    const isRivet = x % 4 === 2
    canvas.put(x, 0, OUTLINE)
    canvas.put(x, 1, isPlankSeam ? WOOD_DARK : WOOD_LIGHT)
    canvas.put(x, 2, isPlankSeam ? WOOD_DARK : WOOD)
    canvas.put(x, 3, isRivet ? accent : WOOD_DARK)
    canvas.put(x, 4, OUTLINE)
  }

  // Cap deck ends where the bridge does not meet another bridge.
  if (!connectLeft) {
    canvas.fillRect(0, 1, 1, 3, OUTLINE)
  }
  if (!connectRight) {
    canvas.fillRect(canvas.width - 1, 1, 1, 3, OUTLINE)
  }

  // Underside truss arch per cell, repeating cleanly across adjacent bridges.
  for (let cellX = 0; cellX < canvas.width; cellX += BUILDING_TEXELS_PER_CELL) {
    canvas.paintGrid(
      cellX,
      5,
      ['owd......dwo', '.owd....dwo.', '..owddddwo..', '...oooooo...'],
      {
        o: OUTLINE,
        w: WOOD,
        d: WOOD_DARK,
      },
    )
  }

  // Vertical timber abutment posts at unconnected ends.
  if (!connectLeft) {
    canvas.paintGrid(0, 5, ['oWo', 'owo', 'owo', 'owo', 'odo', 'ooo'], {
      o: OUTLINE,
      W: WOOD_LIGHT,
      w: WOOD,
      d: WOOD_DARK,
    })
  }
  if (!connectRight) {
    canvas.paintGrid(
      canvas.width - 3,
      5,
      ['oWo', 'owo', 'owo', 'owo', 'odo', 'ooo'],
      { o: OUTLINE, W: WOOD_LIGHT, w: WOOD, d: WOOD_DARK },
    )
  }
}

const DEPOT_ART: readonly string[] = [
  '....oooo....',
  '..ooAAAAoo..',
  '.oAAaaaaavo.',
  'oowwwwwwwwoo',
  '.oWsoooslWo.',
  '.oWsdgdLLWo.',
  '.oWsdgdslWo.',
  '.oWssmmssWo.',
  '.oooooooooo.',
  '.oggggggggo.',
  '.oggggggggo.',
  '.oooooooooo.',
]

function paintDepot(canvas: Canvas, fillStep: number): void {
  const palette = BUILDING_PALETTE.depot
  canvas.paintGrid(0, 0, DEPOT_ART, {
    o: OUTLINE,
    A: palette.light,
    a: palette.base,
    v: palette.dark,
    W: WOOD_LIGHT,
    w: WOOD,
    d: WOOD_DARK,
    S: STONE_LIGHT,
    s: STONE,
    m: STONE_DARK,
    L: LANTERN_CORE,
    l: LANTERN_GLOW,
    g: GAUGE_BG,
  })

  if (fillStep > 0) {
    canvas.put(5, 6, CRATE_LIGHT)
    if (fillStep >= Math.ceil(BUILDING_FILL_STEPS / 2)) {
      canvas.put(5, 5, CRATE)
    }
  }

  drawFillGauge(canvas, 1, 8, 10, fillStep)
}

const OUTPOST_ART: readonly string[] = [
  '........oooooooo........',
  '.....oooAAAAAAAAooo.....',
  '...ooAAAAaaaaaaaaAAoo...',
  '..oAAaaaaaaaaaaaaaavvo..',
  '.oAaaaaaaaaaaaaaaavvvvo.',
  'oowwwwwwwwwwwwwwwwwwwwoo',
  '.oWWWWWWWWWWWWWWWWWWWWo.',
  '.oddddddddddddddddddddo.',
  '.oWossmmssssssssmmssoWo.',
  '.oWomSssssssssssssmSoWo.',
  '.oWoLlssmoooooomssLloWo.',
  '.oWoLLssmodggdomssLLoWo.',
  '.oWollssmoggggomsslloWo.',
  '.oWossSsmoggggomssSsoWo.',
  '.oWomsSssoggggossSSmoWo.',
  '.oWossmmmoggggommmssoWo.',
  '.oWossSssoggggossSSsoWo.',
  '.oWommssmoggggomssmmoWo.',
  '.oooooooooooooooooooooo.',
  '.oSSooooooooooooooooSSo.',
  '.oSsoggggggggggggggosSo.',
  '.oSsoggggggggggggggosSo.',
  '.oSSooooooooooooooooSSo.',
  '.oooooooooooooooooooooo.',
]

function paintOutpost(canvas: Canvas, fillStep: number): void {
  const palette = BUILDING_PALETTE.outpost
  canvas.paintGrid(0, 0, OUTPOST_ART, {
    o: OUTLINE,
    A: palette.light,
    a: palette.base,
    v: palette.dark,
    W: WOOD_LIGHT,
    w: WOOD,
    d: WOOD_DARK,
    S: STONE_LIGHT,
    s: STONE,
    m: STONE_DARK,
    L: LANTERN_CORE,
    l: LANTERN_GLOW,
    g: GAUGE_BG,
  })

  // Stacked cargo visible inside the supply doorway when non-empty.
  if (fillStep >= 1) {
    canvas.fillRect(10, 15, 2, 2, CRATE_LIGHT)
    canvas.fillRect(10, 17, 2, 1, CRATE_DARK)
  }
  if (fillStep >= 4) {
    canvas.fillRect(12, 15, 2, 2, CRATE)
    canvas.fillRect(12, 17, 2, 1, CRATE_DARK)
  }
  if (fillStep >= 8) {
    canvas.fillRect(11, 13, 2, 2, ORE_GOLD)
  }

  drawFillGauge(canvas, 4, 19, 16, fillStep)
}

const STOCKPILE_ART: readonly string[] = [
  '.............oooooooooo.............',
  '...........ooAAaaaaaaAAoo...........',
  '.........ooAAaaaoIIoaaaAAoo.........',
  '.......ooAAaaaaaoIIoaaaaaAAoo.......',
  '..oooooooooooooooooooooooooooooooo..',
  '..oWWWWWWWWWWWWWaIIaWWWWWWWWWWWWWo..',
  '..oWWdddddddddddoMModddddddddddWWo..',
  '..oWWooooooooooooMMooooooooooooWWo..',
  '..oWWodl.....................doWWo..',
  '..oWWoLLl.....................oWWo..',
  '..oWWool......................oWWo..',
  '..oWWo........................oWWo..',
  '..oWWo........................oWWo..',
  '..oWWo........................oWWo..',
  '..oWWo........................oWWo..',
  '..oWWo........................oWWo..',
  '..oWWo........................oWWo..',
  '..oWWo........................oWWo..',
  '.oooooooooooooooooooooooooooooooooo.',
  '.oSSooooooooooooooooooooooooooooSSo.',
  '.oSsoggggggggggggggggggggggggggosSo.',
  '.oSsoggggggggggggggggggggggggggosSo.',
  '.oSSooooooooooooooooooooooooooooSSo.',
  '.oooooooooooooooooooooooooooooooooo.',
]

function paintStockpile(canvas: Canvas, fillStep: number): void {
  const palette = BUILDING_PALETTE.stockpile
  canvas.paintGrid(0, 0, STOCKPILE_ART, {
    o: OUTLINE,
    A: palette.light,
    a: palette.base,
    W: WOOD_LIGHT,
    w: WOOD,
    d: WOOD_DARK,
    I: IRON,
    M: IRON_DARK,
    S: STONE_LIGHT,
    s: STONE,
    L: LANTERN_CORE,
    l: LANTERN_GLOW,
    g: GAUGE_BG,
  })

  // Hanging hoist chain/hook (shortens once stacked high).
  const hookBottom = fillStep >= 10 ? 9 : 12
  for (let y = 7; y <= hookBottom; y += 1) {
    canvas.put(17, y, IRON)
    canvas.put(18, y, y === hookBottom ? LANTERN_RIM : IRON_DARK)
  }

  // Progressive stacked crates & ore piles inside the bay (x = 6..29, y = 8..17).
  if (fillStep >= 1) drawCrate(canvas, 6, 14, 5, 4)
  if (fillStep >= 2) drawOreMound(canvas, 24, 15, 6, ORE_IRON, STONE_LIGHT)
  if (fillStep >= 3) drawCrate(canvas, 11, 14, 5, 4, true)
  if (fillStep >= 4) drawOreMound(canvas, 17, 15, 7, ORE_GOLD, ORE_CRYSTAL)
  if (fillStep >= 5) drawCrate(canvas, 7, 11, 5, 3)
  if (fillStep >= 6) drawCrate(canvas, 25, 11, 5, 4)
  if (fillStep >= 7) drawOreMound(canvas, 18, 12, 7, ORE_CRYSTAL, ORE_IRON)
  if (fillStep >= 8) drawCrate(canvas, 12, 10, 5, 4, true)
  if (fillStep >= 9) drawCrate(canvas, 9, 8, 5, 3)
  if (fillStep >= 10) drawCrate(canvas, 17, 10, 5, 4, true)
  if (fillStep >= 11) drawOreMound(canvas, 22, 9, 6, ORE_GOLD, ORE_CRYSTAL)
  if (fillStep >= 12) drawCrate(canvas, 14, 8, 6, 3, true)

  drawFillGauge(canvas, 4, 19, 28, fillStep)
}

/**
 * Generates RGBA pixel data (top row first) for one completed building.
 * Ready for a Three.js `DataTexture` with `flipY = true`.
 */
export function buildingSpritePixels(spec: BuildingSpriteSpec): BuildingRgba {
  const { width, height } = buildingSpriteDimensions(
    spec.widthCells,
    spec.heightCells,
  )
  const canvas = createCanvas(width, height)
  const fillStep = quantizeBuildingFill(spec.fill ?? 0)
  const connections = spec.connections ?? {}

  switch (spec.type) {
    case 'ladder':
      paintLadder(canvas, connections)
      break
    case 'bridge':
      paintBridge(canvas, connections)
      break
    case 'depot':
      paintDepot(canvas, fillStep)
      break
    case 'outpost':
      paintOutpost(canvas, fillStep)
      break
    case 'stockpile':
      paintStockpile(canvas, fillStep)
      break
  }

  return { width, height, data: canvas.data }
}
