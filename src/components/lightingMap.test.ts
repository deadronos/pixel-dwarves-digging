import { describe, expect, it } from 'vitest'
import { BLOCK_IDS } from '../game/blocks'
import { BUILDING_DEFINITIONS } from '../game/content'
import { generateWorld } from '../game/generation'
import type { BuildingState, DwarfState, World } from '../game/types'
import {
  BYTES_PER_LIGHTMAP_TEXEL,
  DWARF_TORCH_BASE_RADIUS,
  dwarfTorchRadius,
  fillLightmapRgba,
  lightmapBufferLength,
  MAX_PROSPECTING_RADIUS_BONUS,
  MAX_SHADOW_ALPHA,
  MIN_AMBIENT_BRIGHTNESS,
  SHADOW_RGB,
} from './lightingMap'

function makeTestWorld(
  width: number,
  height: number,
  surfaceY: number,
  buildings: BuildingState[] = [],
): World {
  const cells = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (y > surfaceY) {
        cells[y * width + x] = BLOCK_IDS.air
      } else if (y === surfaceY) {
        cells[y * width + x] = BLOCK_IDS.grass
      } else {
        cells[y * width + x] = BLOCK_IDS.stone
      }
    }
  }
  return {
    width,
    height,
    cells,
    seed: 'lighting-test',
    runNumber: 1,
    surfaceHeights: new Array<number>(width).fill(surfaceY),
    biomes: new Array(width).fill('meadow'),
    start: { x: 2, y: surfaceY + 1 },
    stockpile: { x: 2, y: surfaceY + 1 },
    buildings,
  }
}

function makeDwarf(id: string, x: number, y: number): DwarfState {
  return {
    id,
    position: { x, y },
    movement: 'grounded',
    task: { kind: 'idle', path: [], progress: 0 },
    carrying: null,
  }
}

function makeBuilding(
  id: string,
  type: BuildingState['type'],
  x: number,
  y: number,
  construction: BuildingState['construction'] = 'completed',
): BuildingState {
  const def = BUILDING_DEFINITIONS[type]
  return {
    id,
    type,
    position: { x, y },
    width: def.width,
    height: def.height,
    level: 1,
    construction,
  }
}

function rgbaAt(
  buffer: Uint8Array,
  width: number,
  x: number,
  y: number,
): [number, number, number, number] {
  const offset = (y * width + x) * BYTES_PER_LIGHTMAP_TEXEL
  return [
    buffer[offset],
    buffer[offset + 1],
    buffer[offset + 2],
    buffer[offset + 3],
  ]
}

/** Effective brightness multiplier retained over white terrain (1 - shadow/overlay alpha). */
function transmittedFraction(
  rgba: readonly [number, number, number, number],
): number {
  const alpha = rgba[3] / 255
  return 1 - alpha
}

describe('lightingMap solver', () => {
  it('keeps surface daylight clear and preserves the minimum ambient floor underground', () => {
    const world = makeTestWorld(32, 32, 24)
    const out = new Uint8Array(lightmapBufferLength(world.width, world.height))

    fillLightmapRgba({ world, dwarves: [], prospectingLevel: 0 }, out)

    // Open sky and surface blocks are completely un-darkened.
    expect(rgbaAt(out, world.width, 16, 28)[3]).toBe(0)
    expect(rgbaAt(out, world.width, 16, 24)[3]).toBe(0)

    // Deep unlit stone stays readable at the configured ambient floor (~0.42).
    const deep = rgbaAt(out, world.width, 16, 4)
    expect(deep[0]).toBe(SHADOW_RGB[0])
    expect(deep[1]).toBe(SHADOW_RGB[1])
    expect(deep[2]).toBe(SHADOW_RGB[2])
    expect(deep[3]).toBe(Math.round(MAX_SHADOW_ALPHA * 255))
    expect(transmittedFraction(deep)).toBeCloseTo(MIN_AMBIENT_BRIGHTNESS, 2)
    expect(transmittedFraction(deep)).toBeGreaterThanOrEqual(0.35)
    expect(transmittedFraction(deep)).toBeLessThanOrEqual(0.45)
  })

  it('bleeds surface daylight a few cells into open air shafts and exposed walls', () => {
    const world = makeTestWorld(32, 32, 24)
    // Carve an 8-cell deep vertical shaft at x = 16 (y = 24 down to y = 17).
    for (let y = 17; y <= 24; y += 1) {
      world.cells[y * world.width + 16] = BLOCK_IDS.air
    }
    const out = new Uint8Array(lightmapBufferLength(world.width, world.height))

    fillLightmapRgba({ world, dwarves: [], prospectingLevel: 0 }, out)

    // Shaft top is full daylight, then gradually darkens down the shaft over ~5 cells.
    const a24 = rgbaAt(out, world.width, 16, 24)[3]
    const a23 = rgbaAt(out, world.width, 16, 23)[3]
    const a22 = rgbaAt(out, world.width, 16, 22)[3]
    const a21 = rgbaAt(out, world.width, 16, 21)[3]
    const a20 = rgbaAt(out, world.width, 16, 20)[3]
    const a17 = rgbaAt(out, world.width, 16, 17)[3]

    expect(a24).toBe(0)
    expect(a23).toBeGreaterThan(0)
    expect(a23).toBeLessThan(a22)
    expect(a22).toBeLessThan(a21)
    expect(a21).toBeLessThan(a20)
    expect(a20).toBeLessThan(a17)
    expect(a17).toBe(Math.round(MAX_SHADOW_ALPHA * 255))

    // Exposed shaft wall at (15, 22) receives bounced daylight vs unexposed stone at (8, 22).
    const exposedWallAlpha = rgbaAt(out, world.width, 15, 22)[3]
    const buriedRockAlpha = rgbaAt(out, world.width, 8, 22)[3]
    expect(exposedWallAlpha).toBeLessThan(buriedRockAlpha)
  })

  it('bleeds daylight horizontally from cliff faces into adjacent openings', () => {
    const world = makeTestWorld(16, 20, 12)
    // Left half has a lower surface at y = 8, creating a cliff step at x = 8.
    for (let x = 0; x < 8; x += 1) {
      world.surfaceHeights[x] = 8
      for (let y = 9; y < 20; y += 1) {
        world.cells[y * world.width + x] = BLOCK_IDS.air
      }
      world.cells[8 * world.width + x] = BLOCK_IDS.grass
    }
    // Tunnel opening horizontally into the cliff at y = 10, x = 8..10.
    for (let x = 8; x <= 10; x += 1) {
      world.cells[10 * world.width + x] = BLOCK_IDS.air
    }
    const out = new Uint8Array(lightmapBufferLength(world.width, world.height))
    fillLightmapRgba({ world, dwarves: [], prospectingLevel: 0 }, out)

    const cliffMouthAlpha = rgbaAt(out, world.width, 8, 10)[3]
    const deepTunnelAlpha = rgbaAt(out, world.width, 10, 10)[3]
    const unlitAlpha = rgbaAt(out, world.width, 14, 10)[3]
    expect(cliffMouthAlpha).toBeLessThan(deepTunnelAlpha)
    expect(deepTunnelAlpha).toBeLessThan(unlitAlpha)
  })

  it('casts warm radial torchlight around dwarves and scales radius with prospecting', () => {
    const world = makeTestWorld(40, 40, 34)
    const dwarves = [makeDwarf('dwarf-1', 20, 12)]
    const outBase = new Uint8Array(
      lightmapBufferLength(world.width, world.height),
    )
    const outProsp = new Uint8Array(
      lightmapBufferLength(world.width, world.height),
    )

    fillLightmapRgba({ world, dwarves, prospectingLevel: 0 }, outBase)
    fillLightmapRgba({ world, dwarves, prospectingLevel: 3 }, outProsp)

    const center = rgbaAt(outBase, world.width, 20, 12)
    const mid = rgbaAt(outBase, world.width, 24, 12)
    const edgeOutside = rgbaAt(outBase, world.width, 28, 12)
    const darkCorner = rgbaAt(outBase, world.width, 2, 2)

    // Torch center is warmly tinted (R > B) and lifts darkness completely.
    expect(center[0]).toBeGreaterThan(center[2])
    expect(center[3]).toBeLessThan(mid[3])
    expect(mid[3]).toBeLessThan(edgeOutside[3])
    // Distance 8 is outside base radius (7.5) so it remains at deep ambient.
    expect(edgeOutside[3]).toBe(darkCorner[3])

    // With prospecting level 3, radius expands past distance 8.
    expect(dwarfTorchRadius(0)).toBe(DWARF_TORCH_BASE_RADIUS)
    expect(dwarfTorchRadius(3)).toBeGreaterThan(DWARF_TORCH_BASE_RADIUS)
    expect(dwarfTorchRadius(99)).toBe(
      DWARF_TORCH_BASE_RADIUS + MAX_PROSPECTING_RADIUS_BONUS,
    )
    const prospAt8 = rgbaAt(outProsp, world.width, 28, 12)
    expect(prospAt8[3]).toBeLessThan(darkCorner[3])
    expect(prospAt8[0]).toBeGreaterThan(darkCorner[0])
    const prospAt6 = rgbaAt(outProsp, world.width, 26, 12)
    expect(prospAt6[0]).toBeGreaterThan(prospAt6[2])
  })

  it('casts lantern light only from completed stockpile, outpost, and depot buildings', () => {
    const world = makeTestWorld(60, 40, 34, [
      makeBuilding('stockpile-1', 'stockpile', 10, 12, 'completed'),
      makeBuilding('outpost-1', 'outpost', 28, 12, 'completed'),
      makeBuilding('depot-1', 'depot', 46, 12, 'completed'),
      makeBuilding('planned-depot', 'depot', 12, 24, 'planned'),
      makeBuilding('wip-outpost', 'outpost', 28, 24, 'under-construction'),
      makeBuilding('ladder-1', 'ladder', 46, 24, 'completed'),
      makeBuilding('bridge-1', 'bridge', 52, 24, 'completed'),
    ])
    const out = new Uint8Array(lightmapBufferLength(world.width, world.height))

    fillLightmapRgba({ world, dwarves: [], prospectingLevel: 0 }, out)

    const unlit = rgbaAt(out, world.width, 2, 2)
    const stockpileCenter = rgbaAt(out, world.width, 11, 12)
    const outpostCenter = rgbaAt(out, world.width, 28, 12)
    const depotCenter = rgbaAt(out, world.width, 46, 12)

    for (const lit of [stockpileCenter, outpostCenter, depotCenter]) {
      expect(lit[3]).toBeLessThan(unlit[3])
      expect(lit[0]).toBeGreaterThan(lit[2])
    }

    // Planned, under-construction, ladder, and bridge do not emit lantern light.
    expect(rgbaAt(out, world.width, 12, 24)).toEqual(unlit)
    expect(rgbaAt(out, world.width, 28, 24)).toEqual(unlit)
    expect(rgbaAt(out, world.width, 46, 24)).toEqual(unlit)
    expect(rgbaAt(out, world.width, 52, 24)).toEqual(unlit)
  })

  it('adds subtle cool-teal crystal glow and warm-gold relic glow when exposed or near-surface', () => {
    const world = makeTestWorld(48, 40, 34)
    // Exposed crystal at (10, 12) next to air at (11, 12)
    world.cells[12 * world.width + 10] = BLOCK_IDS.crystal
    world.cells[12 * world.width + 11] = BLOCK_IDS.air

    // Exposed relic at (24, 12) next to air at (25, 12)
    world.cells[12 * world.width + 24] = BLOCK_IDS.relic
    world.cells[12 * world.width + 25] = BLOCK_IDS.air

    // Near-surface crystal at (34, 30) (depth = 4 <= 6, no adjacent air)
    world.cells[30 * world.width + 34] = BLOCK_IDS.crystal

    // Deeply buried crystal at (40, 8) (far from air and surface)
    world.cells[8 * world.width + 40] = BLOCK_IDS.crystal

    const out = new Uint8Array(lightmapBufferLength(world.width, world.height))
    fillLightmapRgba({ world, dwarves: [], prospectingLevel: 0 }, out)

    const unlit = rgbaAt(out, world.width, 2, 2)
    const exposedCrystal = rgbaAt(out, world.width, 10, 12)
    const crystalHalo = rgbaAt(out, world.width, 9, 12)
    const exposedRelic = rgbaAt(out, world.width, 24, 12)
    const relicHalo = rgbaAt(out, world.width, 23, 12)
    const nearSurfaceCrystal = rgbaAt(out, world.width, 34, 30)
    const buriedCrystal = rgbaAt(out, world.width, 40, 8)

    // Exposed crystal: cool teal (G & B > R) and softer shadow than unlit rock.
    expect(exposedCrystal[1]).toBeGreaterThan(exposedCrystal[0])
    expect(exposedCrystal[2]).toBeGreaterThan(exposedCrystal[0])
    expect(exposedCrystal[3]).toBeLessThan(unlit[3])
    expect(crystalHalo[1]).toBeGreaterThan(crystalHalo[0])

    // Exposed relic: warm gold (R > G > B) and softer shadow than unlit rock.
    expect(exposedRelic[0]).toBeGreaterThan(exposedRelic[1])
    expect(exposedRelic[1]).toBeGreaterThan(exposedRelic[2])
    expect(exposedRelic[3]).toBeLessThan(unlit[3])
    expect(relicHalo[0]).toBeGreaterThan(relicHalo[2])

    // Near-surface crystal glows, deeply buried crystal does not reveal itself.
    expect(nearSurfaceCrystal[1]).toBeGreaterThan(nearSurfaceCrystal[0])
    expect(buriedCrystal).toEqual(unlit)
  })

  it('handles empty worlds and invalid inputs safely without throwing', () => {
    const emptyWorld = makeTestWorld(0, 0, 0)
    const tinyOut = new Uint8Array(0)
    expect(() =>
      fillLightmapRgba(
        { world: emptyWorld, dwarves: [], prospectingLevel: 0 },
        tinyOut,
      ),
    ).not.toThrow()

    const sparseWorld: World = {
      ...makeTestWorld(8, 8, 5),
      surfaceHeights: [],
    }
    const out = new Uint8Array(lightmapBufferLength(8, 8))
    expect(() =>
      fillLightmapRgba(
        {
          world: sparseWorld,
          dwarves: [makeDwarf('bad', Number.NaN, 100)],
          prospectingLevel: -2,
        },
        out,
      ),
    ).not.toThrow()
  })

  it('solves a full 160x80 world well under the 2ms performance budget', () => {
    const world = generateWorld('lighting-perf-seed', 1, 1)
    const dwarves = Array.from({ length: 8 }, (_, index) =>
      makeDwarf(`d-${index}`, 20 + index * 14, 28 + (index % 3) * 6),
    )
    const out = new Uint8Array(lightmapBufferLength(world.width, world.height))

    // Warm up JIT and scratch buffers.
    fillLightmapRgba({ world, dwarves, prospectingLevel: 2 }, out)

    const iterations = 40
    const started = performance.now()
    for (let i = 0; i < iterations; i += 1) {
      fillLightmapRgba({ world, dwarves, prospectingLevel: 2 }, out)
    }
    const avgMs = (performance.now() - started) / iterations

    expect(avgMs).toBeLessThan(2)
  })
})
