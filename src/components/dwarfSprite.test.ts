import { describe, expect, it } from 'vitest'
import {
  createDwarfAtlas,
  DWARF_ATLAS_FRAMES,
  DWARF_ATLAS_HEIGHT,
  DWARF_ATLAS_WIDTH,
  DWARF_BEARD_COLORS,
  DWARF_BEARD_STYLES,
  DWARF_FRAME_ART,
  DWARF_FRAME_HEIGHT,
  DWARF_FRAME_MS,
  DWARF_FRAME_WIDTH,
  DWARF_HELMET_STYLES,
  DWARF_INDICATORS,
  DWARF_POSES,
  DWARF_SPRITE_PALETTE,
  dwarfFrameFor,
  dwarfFrameOffset,
  dwarfFrameSlot,
  dwarfIndicatorFor,
  dwarfPoseFor,
  dwarfUpgradeTiersFor,
  dwarfVariantFor,
  isPoseAnimated,
  MAX_LAMP_TIER,
  MAX_SATCHEL_TIER,
  MAX_TOOL_TIER,
  POSE_FRAME_COUNTS,
} from './dwarfSprite'

const BODY_COLOR = '#c47768'

function texel(data: Uint8Array, x: number, y: number): number[] {
  const offset = (y * DWARF_ATLAS_WIDTH + x) * 4
  return Array.from(data.subarray(offset, offset + 4))
}

function framePixels(data: Uint8Array, slot: number): (number[] | null)[][] {
  const rows: (number[] | null)[][] = []
  for (let y = 0; y < DWARF_FRAME_HEIGHT; y += 1) {
    const row: (number[] | null)[] = []
    for (let x = 0; x < DWARF_FRAME_WIDTH; x += 1) {
      const pixel = texel(data, slot * DWARF_FRAME_WIDTH + x, y)
      row.push(pixel[3] === 0 ? null : pixel)
    }
    rows.push(row)
  }
  return rows
}

function frameKey(data: Uint8Array, slot: number): string {
  return framePixels(data, slot)
    .flat()
    .map((pixel) => (pixel ? pixel.join(',') : ''))
    .join('|')
}

function hexToRgba(hex: string): number[] {
  const value = Number.parseInt(hex.slice(1), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff, 255]
}

function opaqueCount(data: Uint8Array, slot: number): number {
  return framePixels(data, slot)
    .flat()
    .filter((pixel) => pixel !== null).length
}

describe('dwarf sprite art', () => {
  it('gives every pose frame a full grid of legend characters', () => {
    for (const pose of DWARF_POSES) {
      const frames = DWARF_FRAME_ART[pose]
      expect(frames.length).toBe(POSE_FRAME_COUNTS[pose])
      for (const [index, frame] of frames.entries()) {
        expect(frame.art.length, `${pose}[${index}] row count`).toBe(
          DWARF_FRAME_HEIGHT,
        )
        frame.art.forEach((row, y) => {
          expect(row.length, `${pose}[${index}] row ${y} width`).toBe(
            DWARF_FRAME_WIDTH,
          )
        })
      }
    }
  })

  it('only uses glyphs the sheet knows how to paint', () => {
    const known = new Set(['.', ...Object.keys(DWARF_SPRITE_PALETTE), 't', 'T'])
    for (const pose of DWARF_POSES) {
      for (const frame of DWARF_FRAME_ART[pose]) {
        for (const row of frame.art) {
          for (const glyph of row) {
            expect(known.has(glyph), `unknown glyph ${glyph}`).toBe(true)
          }
        }
        for (const [, , glyph] of frame.overlay ?? []) {
          expect(known.has(glyph), `unknown overlay glyph ${glyph}`).toBe(true)
        }
      }
    }
  })

  it('lays every pose frame and indicator out in one row', () => {
    const expectedFrames = DWARF_POSES.reduce(
      (total, pose) => total + POSE_FRAME_COUNTS[pose],
      0,
    )
    expect(DWARF_ATLAS_FRAMES).toBe(expectedFrames * DWARF_INDICATORS.length)
    expect(DWARF_ATLAS_WIDTH).toBe(DWARF_ATLAS_FRAMES * DWARF_FRAME_WIDTH)
    expect(DWARF_ATLAS_HEIGHT).toBe(DWARF_FRAME_HEIGHT)
  })

  it('draws an opaque silhouette for every pose', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    for (const pose of DWARF_POSES) {
      const pixels = opaqueCount(data, dwarfFrameSlot(pose, 0))
      // A 12 x 17 frame is 204 texels; a dwarf covers roughly half of it.
      expect(pixels, `${pose} silhouette`).toBeGreaterThan(70)
      expect(pixels, `${pose} silhouette`).toBeLessThan(180)
    }
  })

  it('leaves the space around the silhouette transparent', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    const rows = framePixels(data, dwarfFrameSlot('idle', 0))
    // Corners and the indicator band are empty for a plain idle dwarf.
    expect(rows[0][0]).toBeNull()
    expect(rows[0][DWARF_FRAME_WIDTH - 1]).toBeNull()
    expect(rows[DWARF_FRAME_HEIGHT - 1][0]).toBeNull()
    expect(rows[1].every((pixel) => pixel === null)).toBe(true)
  })

  it('bakes the dwarf colour into the tunic', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    const pixels = framePixels(data, dwarfFrameSlot('idle', 0)).flat()
    const body = hexToRgba(BODY_COLOR)
    expect(pixels.some((pixel) => pixel?.every((v, i) => v === body[i]))).toBe(
      true,
    )
  })

  it('gives each dwarf colour its own sheet', () => {
    const first = createDwarfAtlas('#c47768')
    const second = createDwarfAtlas('#81b2a3')
    expect(Array.from(first)).not.toEqual(Array.from(second))
  })

  it('animates walk, climb, work, build and carry frames differently', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    for (const pose of ['walk', 'climb', 'work', 'build', 'carry'] as const) {
      expect(isPoseAnimated(pose)).toBe(true)
      const frames = Array.from({ length: POSE_FRAME_COUNTS[pose] }, (_, i) =>
        frameKey(data, dwarfFrameSlot(pose, i)),
      )
      expect(new Set(frames).size, `${pose} frames are distinct`).toBe(
        POSE_FRAME_COUNTS[pose],
      )
    }
  })

  it('keeps the hammering build pose distinct from pickaxe mining', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    for (let frame = 0; frame < POSE_FRAME_COUNTS.build; frame += 1) {
      expect(frameKey(data, dwarfFrameSlot('build', frame))).not.toBe(
        frameKey(data, dwarfFrameSlot('work', frame)),
      )
    }
  })

  it('stamps a working indicator above the head', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    const working = framePixels(data, dwarfFrameSlot('idle', 0, 'working'))
    const gold = hexToRgba(DWARF_SPRITE_PALETTE.g)
    const indicatorRows = working.slice(0, 3).flat()
    expect(
      indicatorRows.some((pixel) => pixel?.every((v, i) => v === gold[i])),
    ).toBe(true)
  })

  it('stamps a recovery indicator above the head', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    const recovery = framePixels(data, dwarfFrameSlot('idle', 0, 'recovery'))
    const red = hexToRgba(DWARF_SPRITE_PALETTE.r)
    expect(
      recovery
        .slice(0, 3)
        .flat()
        .some((pixel) => pixel?.every((v, i) => v === red[i])),
    ).toBe(true)
  })

  it('keeps the indicator band empty when there is nothing to show', () => {
    const data = createDwarfAtlas(BODY_COLOR)
    for (const pose of DWARF_POSES) {
      const none = framePixels(data, dwarfFrameSlot(pose, 0, 'none'))
      expect(
        none
          .slice(0, 3)
          .flat()
          .every((pixel) => pixel === null),
        `${pose} indicator band`,
      ).toBe(true)
    }
  })
})

describe('dwarf upgrade visuals and character variety', () => {
  it('bounds upgrade visual tiers so uncapped levels cap cleanly', () => {
    expect(
      dwarfUpgradeTiersFor({ toolPower: -2, satchel: 0, prospecting: 0 }),
    ).toEqual({
      toolTier: 0,
      satchelTier: 0,
      lampTier: 0,
    })
    expect(
      dwarfUpgradeTiersFor({ toolPower: 1, satchel: 2, prospecting: 1 }),
    ).toEqual({
      toolTier: 1,
      satchelTier: 2,
      lampTier: 1,
    })
    expect(
      dwarfUpgradeTiersFor({ toolPower: 99, satchel: 50, prospecting: 12 }),
    ).toEqual({
      toolTier: MAX_TOOL_TIER,
      satchelTier: MAX_SATCHEL_TIER,
      lampTier: MAX_LAMP_TIER,
    })
  })

  it('upgrades the pickaxe visually across toolPower tiers', () => {
    const sheets = Array.from({ length: MAX_TOOL_TIER + 1 }, (_, toolTier) =>
      createDwarfAtlas(BODY_COLOR, { upgrades: { toolTier } }),
    )
    const workKeys = sheets.map((sheet) =>
      frameKey(sheet, dwarfFrameSlot('work', 0)),
    )
    expect(new Set(workKeys).size).toBe(MAX_TOOL_TIER + 1)

    // Tier 2 introduces a gold-tipped pickaxe at [11, 3] in PICK_RAISED.
    const tier2Tip = framePixels(sheets[2], dwarfFrameSlot('work', 0))[3][11]
    expect(tier2Tip).toEqual(hexToRgba('#f5c542'))
  })

  it('grows the pack on the dwarf back as satchel tier increases', () => {
    const sheets = Array.from(
      { length: MAX_SATCHEL_TIER + 1 },
      (_, satchelTier) =>
        createDwarfAtlas(BODY_COLOR, { upgrades: { satchelTier } }),
    )
    const counts = sheets.map((sheet) =>
      opaqueCount(sheet, dwarfFrameSlot('idle', 0)),
    )
    for (let tier = 1; tier <= MAX_SATCHEL_TIER; tier += 1) {
      expect(counts[tier]).toBeGreaterThan(counts[tier - 1])
    }
    // Keep the climbing hand pixel at [0, 10] in CLIMB_RIGHT intact.
    const climbRight = framePixels(
      sheets[MAX_SATCHEL_TIER],
      dwarfFrameSlot('climb', 2),
    )
    expect(climbRight[10][0]).toEqual(hexToRgba(DWARF_SPRITE_PALETTE.s))
  })

  it('adds a glowing helmet lamp as prospecting tier increases', () => {
    const sheets = Array.from({ length: MAX_LAMP_TIER + 1 }, (_, lampTier) =>
      createDwarfAtlas(BODY_COLOR, { upgrades: { lampTier } }),
    )
    const idleKeys = sheets.map((sheet) =>
      frameKey(sheet, dwarfFrameSlot('idle', 0)),
    )
    expect(new Set(idleKeys).size).toBe(MAX_LAMP_TIER + 1)

    const tier1Lamp = framePixels(sheets[1], dwarfFrameSlot('idle', 0))[6][8]
    const tier2Lamp = framePixels(sheets[2], dwarfFrameSlot('idle', 0))[5][8]
    expect(tier1Lamp).toEqual(hexToRgba(DWARF_SPRITE_PALETTE.L))
    expect(tier2Lamp).toEqual(hexToRgba(DWARF_SPRITE_PALETTE.G))
  })

  it('renders distinct helmet, beard and colour variants per dwarf', () => {
    const helmetKeys = DWARF_HELMET_STYLES.map((helmetStyle) =>
      frameKey(
        createDwarfAtlas(BODY_COLOR, {
          variant: {
            helmetStyle,
            beardStyle: 'full',
            beardColor: DWARF_BEARD_COLORS[0],
          },
        }),
        dwarfFrameSlot('idle', 0),
      ),
    )
    expect(new Set(helmetKeys).size).toBe(DWARF_HELMET_STYLES.length)

    const beardKeys = DWARF_BEARD_STYLES.map((beardStyle) =>
      frameKey(
        createDwarfAtlas(BODY_COLOR, {
          variant: {
            helmetStyle: 'dome',
            beardStyle,
            beardColor: DWARF_BEARD_COLORS[0],
          },
        }),
        dwarfFrameSlot('idle', 0),
      ),
    )
    expect(new Set(beardKeys).size).toBe(DWARF_BEARD_STYLES.length)

    const indexSheets = Array.from({ length: 8 }, (_, index) =>
      frameKey(
        createDwarfAtlas(BODY_COLOR, { variant: dwarfVariantFor(index) }),
        dwarfFrameSlot('idle', 0),
      ),
    )
    // All 6 starter dwarves and extra-bunk recruits look distinct even on the
    // same tunic colour.
    expect(new Set(indexSheets).size).toBe(8)
  })
})

describe('dwarf pose selection', () => {
  it('prefers climbing over walking or carrying when moving vertically', () => {
    expect(
      dwarfPoseFor({
        taskKind: 'dig',
        carrying: false,
        moving: true,
        climbing: true,
      }),
    ).toBe('climb')
    expect(
      dwarfPoseFor({
        taskKind: 'haul',
        carrying: true,
        moving: true,
        climbing: true,
      }),
    ).toBe('climb')
  })

  it('prefers walking or carrying over the task pose when moving horizontally', () => {
    expect(
      dwarfPoseFor({ taskKind: 'dig', carrying: false, moving: true }),
    ).toBe('walk')
    expect(
      dwarfPoseFor({ taskKind: 'haul', carrying: true, moving: true }),
    ).toBe('carry')
  })

  it('does not climb when standing still', () => {
    expect(
      dwarfPoseFor({
        taskKind: 'idle',
        carrying: false,
        moving: false,
        climbing: true,
      }),
    ).toBe('idle')
    expect(
      dwarfPoseFor({
        taskKind: 'build',
        carrying: true,
        moving: false,
        climbing: true,
      }),
    ).toBe('build')
  })

  it('shows work frames for dig and hammering build frames for build and anchor', () => {
    expect(
      dwarfPoseFor({ taskKind: 'dig', carrying: false, moving: false }),
    ).toBe('work')
    expect(
      dwarfPoseFor({ taskKind: 'build', carrying: true, moving: false }),
    ).toBe('build')
    expect(
      dwarfPoseFor({ taskKind: 'anchor', carrying: true, moving: false }),
    ).toBe('build')
  })

  it('falls back to carry then idle', () => {
    expect(
      dwarfPoseFor({ taskKind: 'haul', carrying: true, moving: false }),
    ).toBe('carry')
    expect(
      dwarfPoseFor({ taskKind: 'idle', carrying: false, moving: false }),
    ).toBe('idle')
  })
})

describe('dwarf frame timing', () => {
  it('holds idle on one frame', () => {
    expect(dwarfFrameFor('idle', 0)).toBe(0)
    expect(dwarfFrameFor('idle', 10_000)).toBe(0)
    expect(isPoseAnimated('idle')).toBe(false)
  })

  it('cycles a walking dwarf through its frames', () => {
    expect(dwarfFrameFor('walk', 0)).toBe(0)
    expect(dwarfFrameFor('walk', DWARF_FRAME_MS)).toBe(1)
    expect(dwarfFrameFor('walk', DWARF_FRAME_MS * 2)).toBe(2)
    expect(dwarfFrameFor('walk', DWARF_FRAME_MS * 3)).toBe(0)
  })

  it('never returns a negative or out-of-range frame', () => {
    for (const pose of DWARF_POSES) {
      expect(dwarfFrameFor(pose, -500)).toBe(0)
      const frame = dwarfFrameFor(pose, 123_456)
      expect(frame).toBeGreaterThanOrEqual(0)
      expect(frame).toBeLessThan(POSE_FRAME_COUNTS[pose])
    }
  })

  it('maps every pose frame and indicator to a unique slot', () => {
    const slots = new Set<number>()
    for (const pose of DWARF_POSES) {
      for (let frame = 0; frame < POSE_FRAME_COUNTS[pose]; frame += 1) {
        for (const indicator of DWARF_INDICATORS) {
          const slot = dwarfFrameSlot(pose, frame, indicator)
          expect(slot).toBeGreaterThanOrEqual(0)
          expect(slot).toBeLessThan(DWARF_ATLAS_FRAMES)
          slots.add(slot)
        }
      }
    }
    expect(slots.size).toBe(DWARF_ATLAS_FRAMES)
  })

  it('clamps a frame index past the end of a pose', () => {
    expect(dwarfFrameSlot('idle', 7)).toBe(dwarfFrameSlot('idle', 0))
  })

  it('spreads frame offsets across the sheet', () => {
    expect(dwarfFrameOffset(0)).toBe(0)
    expect(dwarfFrameOffset(DWARF_ATLAS_FRAMES - 1)).toBeCloseTo(
      1 - 1 / DWARF_ATLAS_FRAMES,
    )
  })
})

describe('dwarf indicator priority', () => {
  it('shows recovery over working', () => {
    expect(dwarfIndicatorFor({ isRecovery: true, isWorking: true })).toBe(
      'recovery',
    )
  })

  it('shows working for any task and nothing for idle', () => {
    expect(dwarfIndicatorFor({ isRecovery: false, isWorking: true })).toBe(
      'working',
    )
    expect(dwarfIndicatorFor({ isRecovery: false, isWorking: false })).toBe(
      'none',
    )
  })
})
