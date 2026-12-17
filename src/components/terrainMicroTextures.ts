import { BLOCK_ID_LIST } from '../game/blocks'
import { BLOCK_COLORS, MINERAL_BLOCKS } from '../game/content'
import type { BlockType } from '../game/types'
import { parseHexColor } from './colorMath'
import { TERRAIN_TEXELS_PER_CELL } from './terrainShading'

const SIZE = TERRAIN_TEXELS_PER_CELL

/**
 * Number of glyph slots per cell micro-palette (6 slots x 3 RGB channels).
 *
 * Ordinary blocks use:
 *   0: base (.)   1: light (l)   2: highlight (L)
 *   3: dark (d)   4: deep (D)    5: subsoil/root (r)
 *
 * Mineral blocks embedded in stone host rock use:
 *   0: stone base (.)   1: stone light (l)   2: stone dark (d)
 *   3: ore core (o)     4: ore glint (O)     5: ore shadow (s)
 */
export const MICRO_PALETTE_STRIDE = 18

const ORDINARY_GLYPHS: Readonly<Record<string, number>> = {
  '.': 0,
  l: 1,
  L: 2,
  d: 3,
  D: 4,
  r: 5,
}

const MINERAL_GLYPHS: Readonly<Record<string, number>> = {
  '.': 0,
  l: 1,
  d: 2,
  o: 3,
  O: 4,
  s: 5,
}

export type CompiledPatternSet = {
  readonly variants: readonly Uint8Array[]
  readonly allowFlipY: boolean
}

function compilePattern(
  rows: readonly string[],
  glyphs: Readonly<Record<string, number>>,
): Uint8Array {
  if (rows.length !== SIZE) {
    throw new Error(
      `Expected ${SIZE} rows in terrain pattern, got ${rows.length}.`,
    )
  }
  const out = new Uint8Array(SIZE * SIZE)
  for (let row = 0; row < SIZE; row += 1) {
    const line = rows[row]
    if (line.length !== SIZE) {
      throw new Error(
        `Expected ${SIZE} cols in pattern row, got ${line.length}.`,
      )
    }
    // Authoring order is top-down (row 0 is ty = SIZE - 1); DataTexture is bottom-up.
    const ty = SIZE - 1 - row
    for (let tx = 0; tx < SIZE; tx += 1) {
      const slot = glyphs[line[tx]]
      if (slot === undefined) {
        throw new Error(`Unknown terrain micro-texture glyph "${line[tx]}".`)
      }
      out[ty * SIZE + tx] = slot
    }
  }
  return out
}

function compileSet(
  variants: readonly (readonly string[])[],
  glyphs: Readonly<Record<string, number>>,
  allowFlipY: boolean,
): CompiledPatternSet {
  return {
    variants: variants.map((rows) => compilePattern(rows, glyphs)),
    allowFlipY,
  }
}

const BLOCK_PATTERN_DEFS: Record<
  Exclude<BlockType, 'air'>,
  CompiledPatternSet
> = {
  bedrock: compileSet(
    [
      [
        '.D.d..l.',
        '..D.....',
        'l..d.D..',
        '....D...',
        '.d..l.D.',
        '.D....d.',
        '...D....',
        '.d...l..',
      ],
      [
        '.d...D..',
        '..l...d.',
        '.D..d...',
        '......D.',
        '..D.l...',
        'd....D..',
        '..l..d..',
        '.D....d.',
      ],
    ],
    ORDINARY_GLYPHS,
    true,
  ),
  grass: compileSet(
    [
      [
        'L.l.L.l.',
        '.l.L..l.',
        'l...l...',
        '....d...',
        '.d....d.',
        '.r.dd.r.',
        'rr.rr.rr',
        'r.rrr.rr',
      ],
      [
        '.l.L.l.L',
        'l..l..L.',
        '..l...l.',
        '.d......',
        '....d.d.',
        'r..d.rr.',
        'rr.rr.r.',
        'rrr.rrrr',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  dirt: compileSet(
    [
      [
        '.l....d.',
        '....l...',
        '.d...D..',
        '...l....',
        '.D...d..',
        '...d..l.',
        'l.......',
        '..d..l..',
      ],
      [
        '..d..l..',
        '.l....D.',
        '....d...',
        '.l...d..',
        '..D.....',
        '.d...l..',
        '...l...d',
        'd.......',
      ],
    ],
    ORDINARY_GLYPHS,
    true,
  ),
  sand: compileSet(
    [
      [
        'll...l..',
        '..dd..dd',
        '....ll..',
        '.dd....d',
        'l...ll..',
        '..dd..d.',
        '....l..l',
        'dd...dd.',
      ],
      [
        '..ll..l.',
        'dd...d..',
        '..ll....',
        '....dd.d',
        '.ll...l.',
        'd...dd..',
        '..l....l',
        '...dd.d.',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  sandstone: compileSet(
    [
      [
        'lll..ll.',
        '........',
        'dddddddd',
        '.l..d..l',
        '...l....',
        'dddddddd',
        '..l...l.',
        'd...d...',
      ],
      [
        '.ll..lll',
        '........',
        'dddddddd',
        '..l...d.',
        'l...l...',
        'dddddddd',
        '.l..l...',
        '..d...d.',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  'red-stone': compileSet(
    [
      [
        'll...l..',
        '...d....',
        'dddddddd',
        '.l...d..',
        '....d...',
        'dd.ddddd',
        '..l...l.',
        '....d...',
      ],
      [
        '.l..ll..',
        '....d...',
        'dddddddd',
        '..d...l.',
        '..d.....',
        'ddddd.dd',
        'l...l...',
        '..d.....',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  snow: compileSet(
    [
      [
        'LLlLLlLL',
        'L..LL..L',
        '..d..l..',
        '....d...',
        '.d......',
        '...l..d.',
        'd....d..',
        '..d.....',
      ],
      [
        'LlLLlLLl',
        '.LL..LL.',
        '.l..d...',
        '...d....',
        '......d.',
        '.d..l...',
        '..d....d',
        '.....d..',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  'packed-soil': compileSet(
    [
      [
        '.d...L..',
        '..d.....',
        'l...d.l.',
        '...dd...',
        '.L...d..',
        '..d...l.',
        '....d...',
        'd..l...d',
      ],
      [
        '..L...d.',
        '....d...',
        '.l.d...l',
        '..dd....',
        '.d...L..',
        'l...d...',
        '...d....',
        '.d..l..d',
      ],
    ],
    ORDINARY_GLYPHS,
    true,
  ),
  ice: compileSet(
    [
      [
        '....L..L',
        '...L..L.',
        '..L..l..',
        '.l..d...',
        'd..d...L',
        '..d...L.',
        '.d...l..',
        '....d...',
      ],
      [
        '...L..L.',
        '..L..L..',
        '.L..l...',
        'l..d...L',
        '..d...L.',
        '.d...l..',
        '....d...',
        'd.......',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  mushroom: compileSet(
    [
      [
        '..l..L..',
        '.LL....l',
        '.l..L...',
        '....LL..',
        '.d......',
        '...d..d.',
        'd..D...d',
        '.dd..dd.',
      ],
      [
        '.L..l...',
        'l....LL.',
        '...L..l.',
        '..LL....',
        '......d.',
        '.d..d...',
        'd...D..d',
        '..dd..dd',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  loam: compileSet(
    [
      [
        '.l....d.',
        '..d..l..',
        '....d...',
        '.d...l..',
        '...D....',
        'l...d..l',
        '..d.....',
        '....l.d.',
      ],
      [
        '.d....l.',
        '..l..d..',
        '..d.....',
        '.l...d..',
        '....D...',
        'l..d...l',
        '.....d..',
        '.d.l....',
      ],
    ],
    ORDINARY_GLYPHS,
    true,
  ),
  clay: compileSet(
    [
      [
        '.ll..ll.',
        '........',
        '..dd..dd',
        '.l...l..',
        'dd..dd..',
        '....ll..',
        '.dd...d.',
        '........',
      ],
      [
        'll..ll..',
        '........',
        '.dd..dd.',
        '..l...l.',
        '..dd..dd',
        '..ll....',
        'd...dd..',
        '........',
      ],
    ],
    ORDINARY_GLYPHS,
    false,
  ),
  stone: compileSet(
    [
      [
        '..l....d',
        '.l...d..',
        '....d...',
        '..d.....',
        '.......l',
        '.d....l.',
        '..dd....',
        '.....d..',
      ],
      [
        '.d....l.',
        '..d.....',
        '.....l..',
        '.l..d...',
        '...d....',
        '......d.',
        '..l..d..',
        '.l......',
      ],
    ],
    ORDINARY_GLYPHS,
    true,
  ),
  coal: compileSet(
    [
      [
        '...d....',
        '.ssO....',
        '.sooo...',
        '..sooos.',
        '..soooss',
        '.l...ss.',
        '..ssO...',
        '..so....',
      ],
      [
        '.l...ss.',
        '....soO.',
        '.d..ooo.',
        '.ssOoos.',
        'soooos..',
        '.oos..l.',
        '..s.....',
        '....d...',
      ],
    ],
    MINERAL_GLYPHS,
    true,
  ),
  iron: compileSet(
    [
      [
        '.d....l.',
        '.sOo....',
        '.soo.sO.',
        '..sOoos.',
        '..sooos.',
        '..soos.d',
        '.l..s...',
        '.....d..',
      ],
      [
        '....d...',
        '..sOo.l.',
        '.soos...',
        '..sOoOos',
        '..sooos.',
        '.soos...',
        '..ss..d.',
        '.l......',
      ],
    ],
    MINERAL_GLYPHS,
    true,
  ),
  crystal: compileSet(
    [
      [
        '....l...',
        '..O...O.',
        '.Oo..Oo.',
        '.osOOos.',
        '..sooos.',
        '..osss..',
        '.s...d..',
        '...l....',
      ],
      [
        '...O..d.',
        '..Oo....',
        '..os.O..',
        '.l.OOo..',
        '..sooos.',
        '..oos...',
        '..ss..l.',
        '........',
      ],
    ],
    MINERAL_GLYPHS,
    true,
  ),
  relic: compileSet(
    [
      [
        '..d...l.',
        '.sOOo...',
        '.soos...',
        '..sOOo..',
        '..sOoos.',
        '..soos..',
        '.l..ss.d',
        '........',
      ],
      [
        '.l......',
        '..sOOs..',
        '..sooo..',
        '..sOoos.',
        '..sooos.',
        '...ss..d',
        '..sOo...',
        '..ds....',
      ],
    ],
    MINERAL_GLYPHS,
    true,
  ),
}

export const PATTERN_BY_BLOCK_ID: readonly (CompiledPatternSet | null)[] =
  BLOCK_ID_LIST.map((block) =>
    block === 'air' ? null : BLOCK_PATTERN_DEFS[block],
  )

export const IS_MINERAL_BY_BLOCK_ID: readonly boolean[] = BLOCK_ID_LIST.map(
  (block) => MINERAL_BLOCKS.has(block),
)

const STONE_BASE_RGB = parseHexColor(BLOCK_COLORS.stone)
const DIRT_BASE_RGB = parseHexColor(BLOCK_COLORS.dirt)

function writePaletteSlot(
  out: Uint8Array,
  slot: number,
  r: number,
  g: number,
  b: number,
): void {
  const offset = slot * 3
  out[offset] = r
  out[offset + 1] = g
  out[offset + 2] = b
}

function mixChannel(from: number, to: number, amount: number): number {
  return Math.round(from + (to - from) * amount)
}

/**
 * Fills the 6-slot micro-palette for one solid cell in `paletteOut`
 * (zero heap allocations).
 */
export function fillCellMicroPalette(
  paletteOut: Uint8Array,
  blockId: number,
  baseR: number,
  baseG: number,
  baseB: number,
  depthFactor: number,
): void {
  const br = Math.round(baseR * depthFactor)
  const bg = Math.round(baseG * depthFactor)
  const bb = Math.round(baseB * depthFactor)

  if (IS_MINERAL_BY_BLOCK_ID[blockId]) {
    const sr = Math.round(STONE_BASE_RGB[0] * depthFactor)
    const sg = Math.round(STONE_BASE_RGB[1] * depthFactor)
    const sb = Math.round(STONE_BASE_RGB[2] * depthFactor)

    // Host stone slots
    writePaletteSlot(paletteOut, 0, sr, sg, sb)
    writePaletteSlot(
      paletteOut,
      1,
      mixChannel(sr, 255, 0.06),
      mixChannel(sg, 255, 0.06),
      mixChannel(sb, 255, 0.06),
    )
    writePaletteSlot(
      paletteOut,
      2,
      mixChannel(sr, 0, 0.08),
      mixChannel(sg, 0, 0.08),
      mixChannel(sb, 0, 0.08),
    )

    // Ore nugget slots (coal gets a cool specular glint so dark coal reads cleanly)
    const isCoal = BLOCK_ID_LIST[blockId] === 'coal'
    const glintR = isCoal ? 185 : 255
    const glintG = isCoal ? 195 : 255
    const glintB = isCoal ? 230 : 255

    writePaletteSlot(paletteOut, 3, br, bg, bb)
    writePaletteSlot(
      paletteOut,
      4,
      mixChannel(br, glintR, 0.28),
      mixChannel(bg, glintG, 0.28),
      mixChannel(bb, glintB, 0.28),
    )
    writePaletteSlot(
      paletteOut,
      5,
      mixChannel(br, 0, 0.24),
      mixChannel(bg, 0, 0.24),
      mixChannel(bb, 0, 0.24),
    )
    return
  }

  // Ordinary solid block slots
  writePaletteSlot(paletteOut, 0, br, bg, bb)
  writePaletteSlot(
    paletteOut,
    1,
    mixChannel(br, 255, 0.06),
    mixChannel(bg, 255, 0.06),
    mixChannel(bb, 255, 0.06),
  )
  writePaletteSlot(
    paletteOut,
    2,
    mixChannel(br, 255, 0.14),
    mixChannel(bg, 255, 0.14),
    mixChannel(bb, 255, 0.14),
  )
  writePaletteSlot(
    paletteOut,
    3,
    mixChannel(br, 0, 0.08),
    mixChannel(bg, 0, 0.08),
    mixChannel(bb, 0, 0.08),
  )
  writePaletteSlot(
    paletteOut,
    4,
    mixChannel(br, 0, 0.16),
    mixChannel(bg, 0, 0.16),
    mixChannel(bb, 0, 0.16),
  )
  writePaletteSlot(
    paletteOut,
    5,
    Math.round(DIRT_BASE_RGB[0] * depthFactor),
    Math.round(DIRT_BASE_RGB[1] * depthFactor),
    Math.round(DIRT_BASE_RGB[2] * depthFactor),
  )
}
