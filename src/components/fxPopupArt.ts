import { BLOCK_COLORS } from '../game/content'
import type { MineableBlockType } from '../game/types'
import { mixRgb, parseHexColor, type Rgb, rgbToHex } from './colorMath'

/** World units per popup texel (7 texels tall => ~0.78 cells tall). */
export const POPUP_TEXEL_SCALE = 1 / 9

const GLYPH_HEIGHT = 5
const GLYPH_GAP = 1
const BORDER = 1
const OUTLINE_RGBA: readonly [number, number, number, number] = [
  11, 15, 17, 255,
]

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'],
  '1': ['.#.', '##.', '.#.', '.#.', '###'],
  '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '###', '..#', '###'],
  '4': ['#.#', '#.#', '###', '..#', '..#'],
  '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'],
  '7': ['###', '..#', '..#', '.#.', '.#.'],
  '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'],
  '+': ['...', '.#.', '###', '.#.', '...'],
  '-': ['...', '...', '###', '...', '...'],
  ' ': ['..', '..', '..', '..', '..'],
  A: ['.#.', '#.#', '###', '#.#', '#.#'],
  B: ['##.', '#.#', '##.', '#.#', '##.'],
  C: ['.##', '#..', '#..', '#..', '.##'],
  D: ['##.', '#.#', '#.#', '#.#', '##.'],
  E: ['###', '#..', '##.', '#..', '###'],
  F: ['###', '#..', '##.', '#..', '#..'],
  G: ['.##', '#..', '#.#', '#.#', '.##'],
  H: ['#.#', '#.#', '###', '#.#', '#.#'],
  I: ['###', '.#.', '.#.', '.#.', '###'],
  J: ['..#', '..#', '..#', '#.#', '.#.'],
  K: ['#.#', '#.#', '##.', '#.#', '#.#'],
  L: ['#..', '#..', '#..', '#..', '###'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'],
  N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
  O: ['.#.', '#.#', '#.#', '#.#', '.#.'],
  P: ['##.', '#.#', '##.', '#..', '#..'],
  Q: ['.#.', '#.#', '#.#', '.##', '..#'],
  R: ['##.', '#.#', '##.', '#.#', '#.#'],
  S: ['.##', '#..', '.#.', '..#', '##.'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#.#', '#.#', '#.#', '#.#', '###'],
  V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
  W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'],
  X: ['#.#', '#.#', '.#.', '#.#', '#.#'],
  Y: ['#.#', '#.#', '.#.', '.#.', '.#.'],
  Z: ['###', '..#', '.#.', '#..', '###'],
}

export type PopupPixels = {
  width: number
  height: number
  data: Uint8Array
}

function relativeLuminance([r, g, b]: Rgb): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

/**
 * Picks a readable foreground hex color for a block's floating micro-popup.
 * Dark blocks (such as `coal` or `loam`) are lifted slightly so they remain
 * legible against the `#0b0f11` pixel outline.
 */
export function popupDisplayColor(block: MineableBlockType): string {
  const hex = BLOCK_COLORS[block]
  const rgb = parseHexColor(hex)
  const lum = relativeLuminance(rgb)
  if (lum >= 0.35) return hex
  const lift = Math.min(0.45, (0.35 - lum) * 1.6 + 0.12)
  return rgbToHex(mixRgb(rgb, [255, 255, 255], lift))
}

/**
 * Renders crisp 3x5–5x5 pixel-font text with a 1px `#0b0f11` outline into a
 * top-row-first RGBA `Uint8Array`.
 */
export function renderPopupPixels(text: string, colorHex: string): PopupPixels {
  const upper = text.toUpperCase()
  const glyphs: (readonly string[])[] = []
  for (let i = 0; i < upper.length; i += 1) {
    const glyph = GLYPHS[upper[i]]
    if (glyph) glyphs.push(glyph)
  }

  if (glyphs.length === 0) {
    return { width: 1, height: 1, data: new Uint8Array(4) }
  }

  let innerWidth = 0
  for (let i = 0; i < glyphs.length; i += 1) {
    if (i > 0) innerWidth += GLYPH_GAP
    innerWidth += glyphs[i][0].length
  }

  const width = innerWidth + BORDER * 2
  const height = GLYPH_HEIGHT + BORDER * 2
  const foreground = new Uint8Array(width * height)

  let cursorX = BORDER
  for (let g = 0; g < glyphs.length; g += 1) {
    const glyph = glyphs[g]
    const glyphWidth = glyph[0].length
    for (let row = 0; row < GLYPH_HEIGHT; row += 1) {
      const pattern = glyph[row]
      for (let col = 0; col < glyphWidth; col += 1) {
        if (pattern[col] === '#') {
          const px = cursorX + col
          const py = BORDER + row
          foreground[py * width + px] = 1
        }
      }
    }
    cursorX += glyphWidth + GLYPH_GAP
  }

  const baseRgb = parseHexColor(colorHex)
  const topRgb = mixRgb(baseRgb, [255, 255, 255], 0.25)
  const data = new Uint8Array(width * height * 4)

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x
      const out = idx * 4
      if (foreground[idx] === 1) {
        const rgb = y <= BORDER + 1 ? topRgb : baseRgb
        data[out] = rgb[0]
        data[out + 1] = rgb[1]
        data[out + 2] = rgb[2]
        data[out + 3] = 255
        continue
      }

      let touchesForeground = false
      for (let dy = -1; dy <= 1 && !touchesForeground; dy += 1) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue
          const nx = x + dx
          if (nx < 0 || nx >= width) continue
          if (foreground[ny * width + nx] === 1) {
            touchesForeground = true
            break
          }
        }
      }

      if (touchesForeground) {
        data[out] = OUTLINE_RGBA[0]
        data[out + 1] = OUTLINE_RGBA[1]
        data[out + 2] = OUTLINE_RGBA[2]
        data[out + 3] = OUTLINE_RGBA[3]
      }
    }
  }

  return { width, height, data }
}
