import { describe, expect, it } from 'vitest'
import { BUILDING_COLORS, BUILDING_DEFINITIONS } from '../game/content'
import type { BuildingState } from '../game/types'
import {
  BUILDING_FILL_STEPS,
  BUILDING_TEXELS_PER_CELL,
  buildingSpriteDimensions,
  buildingSpriteKey,
  buildingSpritePixels,
  buildingStorageFill,
  collectBuildingConnections,
  quantizeBuildingFill,
} from './buildingSprite'
import { parseHexColor } from './colorMath'

function texel(
  image: { width: number; height: number; data: Uint8Array },
  x: number,
  y: number,
): [number, number, number, number] {
  const offset = (y * image.width + x) * 4
  return [
    image.data[offset],
    image.data[offset + 1],
    image.data[offset + 2],
    image.data[offset + 3],
  ]
}

function opaqueCount(image: { data: Uint8Array }): number {
  let count = 0
  for (let i = 3; i < image.data.length; i += 4) {
    if (image.data[i] > 0) count += 1
  }
  return count
}

function hasColor(image: { data: Uint8Array }, hex: string): boolean {
  const [r, g, b] = parseHexColor(hex)
  for (let i = 0; i < image.data.length; i += 4) {
    if (
      image.data[i + 3] === 255 &&
      image.data[i] === r &&
      image.data[i + 1] === g &&
      image.data[i + 2] === b
    ) {
      return true
    }
  }
  return false
}

function countColorInRect(
  image: { width: number; height: number; data: Uint8Array },
  x0: number,
  y0: number,
  w: number,
  h: number,
  hex: string,
): number {
  const [r, g, b] = parseHexColor(hex)
  let count = 0
  for (let y = y0; y < y0 + h; y += 1) {
    for (let x = x0; x < x0 + w; x += 1) {
      const [pr, pg, pb, pa] = texel(image, x, y)
      if (pa === 255 && pr === r && pg === g && pb === b) count += 1
    }
  }
  return count
}

function makeBuilding(
  overrides: Partial<BuildingState> & Pick<BuildingState, 'id' | 'type'>,
): BuildingState {
  const def = BUILDING_DEFINITIONS[overrides.type]
  return {
    position: { x: 10, y: 10 },
    width: def.width,
    height: def.height,
    level: 1,
    construction: 'completed',
    ...overrides,
  }
}

describe('building sprite geometry and alpha', () => {
  it('sizes every building at 12 texels per cell', () => {
    for (const [type, def] of Object.entries(BUILDING_DEFINITIONS)) {
      const dims = buildingSpriteDimensions(def.width, def.height)
      expect(dims.width).toBe(def.width * BUILDING_TEXELS_PER_CELL)
      expect(dims.height).toBe(def.height * BUILDING_TEXELS_PER_CELL)

      const image = buildingSpritePixels({
        type: type as BuildingState['type'],
        widthCells: def.width,
        heightCells: def.height,
        fill: 0.5,
      })
      expect(image.width).toBe(dims.width)
      expect(image.height).toBe(dims.height)
      expect(image.data.length).toBe(dims.width * dims.height * 4)
    }
  })

  it('uses binary alpha (0 or 255) so sprites stay crisp with alphaTest', () => {
    for (const [type, def] of Object.entries(BUILDING_DEFINITIONS)) {
      const image = buildingSpritePixels({
        type: type as BuildingState['type'],
        widthCells: def.width,
        heightCells: def.height,
        fill: 0.5,
      })
      for (let i = 3; i < image.data.length; i += 4) {
        expect(image.data[i] === 0 || image.data[i] === 255).toBe(true)
      }
      expect(opaqueCount(image)).toBeGreaterThan(0)
    }
  })
})

describe('ladder sprites and vertical stacking', () => {
  it('connects rails cleanly at top and bottom seams when stacked', () => {
    const isolated = buildingSpritePixels({
      type: 'ladder',
      widthCells: 1,
      heightCells: 1,
      connections: { top: false, bottom: false },
    })
    const stackedMiddle = buildingSpritePixels({
      type: 'ladder',
      widthCells: 1,
      heightCells: 1,
      connections: { top: true, bottom: true },
    })

    // Left rail interior is at x = 2, right rail interior is at x = 9.
    // Isolated ladders cap row 0 and row 11 with dark outline; stacked
    // ladders run warm wood rails straight through both edges.
    expect(texel(isolated, 2, 0)).toEqual(texel(isolated, 1, 0))
    expect(texel(isolated, 2, 11)).toEqual(texel(isolated, 1, 11))
    expect(texel(stackedMiddle, 2, 0)).not.toEqual(texel(stackedMiddle, 1, 0))
    expect(texel(stackedMiddle, 2, 11)).toEqual(texel(stackedMiddle, 2, 0))
    expect(texel(stackedMiddle, 9, 11)).toEqual(texel(stackedMiddle, 9, 0))
  })

  it('draws periodic rungs and keeps the ladder accent colour', () => {
    const ladder = buildingSpritePixels({
      type: 'ladder',
      widthCells: 1,
      heightCells: 1,
      connections: { top: true, bottom: true },
    })

    // Rungs span the middle columns (x = 4..7) at rows 1, 5, 9.
    for (const y of [1, 5, 9]) {
      expect(texel(ladder, 5, y)[3]).toBe(255)
    }
    // Open gaps between rungs stay transparent in the middle.
    for (const y of [0, 3, 4, 7, 8, 11]) {
      expect(texel(ladder, 5, y)[3]).toBe(0)
    }
    expect(hasColor(ladder, BUILDING_COLORS.ladder)).toBe(true)
  })
})

describe('bridge sprites and horizontal connections', () => {
  it('joins plank deck and girder seamlessly across adjacent bridges', () => {
    const leftEnd = buildingSpritePixels({
      type: 'bridge',
      widthCells: 1,
      heightCells: 1,
      connections: { left: false, right: true },
    })
    const middle = buildingSpritePixels({
      type: 'bridge',
      widthCells: 1,
      heightCells: 1,
      connections: { left: true, right: true },
    })
    const rightEnd = buildingSpritePixels({
      type: 'bridge',
      widthCells: 1,
      heightCells: 1,
      connections: { left: true, right: false },
    })

    // Unconnected ends have vertical abutment posts down to y = 10.
    expect(texel(leftEnd, 1, 9)[3]).toBe(255)
    expect(texel(rightEnd, 10, 9)[3]).toBe(255)
    expect(texel(middle, 1, 9)[3]).toBe(0)
    expect(texel(middle, 10, 9)[3]).toBe(0)

    // Connected plank deck at y = 1..2 has no vertical end-cap outline on x = 0
    // when connected on the left, matching the seamless plank repeat.
    expect(texel(leftEnd, 0, 1)).toEqual([...parseHexColor('#131a1f'), 255])
    expect(texel(middle, 0, 1)).not.toEqual([...parseHexColor('#131a1f'), 255])
    expect(texel(middle, 11, 1)).toEqual(texel(middle, 3, 1))
    expect(hasColor(middle, BUILDING_COLORS.bridge)).toBe(true)
  })

  it('draws underside support struts under the deck', () => {
    const bridge = buildingSpritePixels({
      type: 'bridge',
      widthCells: 1,
      heightCells: 1,
      connections: { left: true, right: true },
    })
    // Truss arch sits across y = 5..8, leaving bottom rows clear.
    expect(texel(bridge, 1, 5)[3]).toBe(255)
    expect(texel(bridge, 5, 7)[3]).toBe(255)
    expect(texel(bridge, 5, 11)[3]).toBe(0)
  })
})

describe('storage buildings, fill scaling, and lanterns', () => {
  it('scales stockpile crates, ore piles, and fill gauge monotonically', () => {
    const empty = buildingSpritePixels({
      type: 'stockpile',
      widthCells: 3,
      heightCells: 2,
      fill: 0,
    })
    const low = buildingSpritePixels({
      type: 'stockpile',
      widthCells: 3,
      heightCells: 2,
      fill: 0.02,
    })
    const mid = buildingSpritePixels({
      type: 'stockpile',
      widthCells: 3,
      heightCells: 2,
      fill: 0.5,
    })
    const full = buildingSpritePixels({
      type: 'stockpile',
      widthCells: 3,
      heightCells: 2,
      fill: 1,
    })

    // Fill gauge bar (x = 5..30, y = 20..21) starts empty, shows partial on
    // any non-zero fill, and fills completely at 1.0.
    const gaugePixels = (img: typeof empty) =>
      countColorInRect(img, 5, 20, 26, 2, '#f1e7c8') +
      countColorInRect(img, 5, 20, 26, 2, '#fff7dd')

    expect(gaugePixels(empty)).toBe(0)
    expect(gaugePixels(low)).toBeGreaterThan(0)
    expect(gaugePixels(mid)).toBeGreaterThan(gaugePixels(low))
    expect(gaugePixels(full)).toBe(26 * 2)

    // Crates & ore piles inside the bay (x = 6..29, y = 8..17) grow with fill.
    expect(opaqueCount(low)).toBeGreaterThan(opaqueCount(empty))
    expect(opaqueCount(mid)).toBeGreaterThan(opaqueCount(low))
    expect(opaqueCount(full)).toBeGreaterThan(opaqueCount(mid))

    expect(hasColor(empty, BUILDING_COLORS.stockpile)).toBe(true)
    expect(hasColor(full, '#f5c542')).toBe(true)
  })

  it('draws depots and outposts with lanterns, building accents, and fill gauges', () => {
    for (const type of ['depot', 'outpost'] as const) {
      const def = BUILDING_DEFINITIONS[type]
      const empty = buildingSpritePixels({
        type,
        widthCells: def.width,
        heightCells: def.height,
        fill: 0,
      })
      const partial = buildingSpritePixels({
        type,
        widthCells: def.width,
        heightCells: def.height,
        fill: 0.05,
      })
      const full = buildingSpritePixels({
        type,
        widthCells: def.width,
        heightCells: def.height,
        fill: 1,
      })

      expect(hasColor(empty, BUILDING_COLORS[type])).toBe(true)
      // Lantern glow + core.
      expect(hasColor(empty, '#f5c542')).toBe(true)
      expect(hasColor(empty, '#fff1b5')).toBe(true)

      const gaugeRect =
        type === 'depot'
          ? { x: 2, y: 9, w: 8, h: 2 }
          : { x: 5, y: 20, w: 14, h: 2 }
      const gaugeLit = (img: typeof empty) =>
        countColorInRect(
          img,
          gaugeRect.x,
          gaugeRect.y,
          gaugeRect.w,
          gaugeRect.h,
          '#f1e7c8',
        ) +
        countColorInRect(
          img,
          gaugeRect.x,
          gaugeRect.y,
          gaugeRect.w,
          gaugeRect.h,
          '#fff7dd',
        )

      expect(gaugeLit(empty)).toBe(0)
      expect(gaugeLit(partial)).toBeGreaterThan(0)
      expect(gaugeLit(partial)).toBeLessThan(gaugeRect.w * gaugeRect.h)
      expect(gaugeLit(full)).toBe(gaugeRect.w * gaugeRect.h)
    }
  })
})

describe('storage fill, quantization, cache keys, and neighbor lookup', () => {
  it('computes clamped storage fill ratios safely', () => {
    expect(buildingStorageFill({ storage: undefined })).toBe(0)
    expect(
      buildingStorageFill({
        storage: { capacity: 0, inventory: { stone: 5 } },
      }),
    ).toBe(1)
    expect(
      buildingStorageFill({
        storage: { capacity: 24, inventory: { stone: 6, coal: 6 } },
      }),
    ).toBe(0.5)
    expect(
      buildingStorageFill({
        storage: { capacity: 10, inventory: { stone: -4 } },
      }),
    ).toBe(0)
  })

  it('quantizes fill while keeping empty, partial, and full distinct', () => {
    expect(quantizeBuildingFill(-0.2)).toBe(0)
    expect(quantizeBuildingFill(0)).toBe(0)
    expect(quantizeBuildingFill(Number.NaN)).toBe(0)
    expect(quantizeBuildingFill(0.001)).toBe(1)
    expect(quantizeBuildingFill(0.999)).toBe(BUILDING_FILL_STEPS - 1)
    expect(quantizeBuildingFill(1)).toBe(BUILDING_FILL_STEPS)
    expect(quantizeBuildingFill(2)).toBe(BUILDING_FILL_STEPS)

    for (let step = 0; step <= BUILDING_FILL_STEPS; step += 1) {
      expect(quantizeBuildingFill(step / BUILDING_FILL_STEPS)).toBe(step)
    }
  })

  it('builds canonical cache keys that reuse buckets and ignore irrelevant fields', () => {
    expect(
      buildingSpriteKey({
        type: 'ladder',
        widthCells: 1,
        heightCells: 1,
        fill: 0.9,
        connections: { top: true, bottom: false, left: true, right: true },
      }),
    ).toBe(
      buildingSpriteKey({
        type: 'ladder',
        widthCells: 1,
        heightCells: 1,
        fill: 0,
        connections: { top: true, bottom: false, left: false, right: false },
      }),
    )

    expect(
      buildingSpriteKey({
        type: 'bridge',
        widthCells: 1,
        heightCells: 1,
        connections: { top: true, bottom: true, left: true, right: false },
      }),
    ).toBe(
      buildingSpriteKey({
        type: 'bridge',
        widthCells: 1,
        heightCells: 1,
        connections: { top: false, bottom: false, left: true, right: false },
      }),
    )

    expect(
      buildingSpriteKey({
        type: 'stockpile',
        widthCells: 3,
        heightCells: 2,
        fill: 0.5,
        connections: { top: true },
      }),
    ).toBe(
      buildingSpriteKey({
        type: 'stockpile',
        widthCells: 3,
        heightCells: 2,
        fill: 0.51,
        connections: { top: false },
      }),
    )
  })

  it('collects connections only between completed neighboring ladders and bridges', () => {
    const lBottom = makeBuilding({
      id: 'l-bottom',
      type: 'ladder',
      position: { x: 4, y: 10 },
    })
    const lTop = makeBuilding({
      id: 'l-top',
      type: 'ladder',
      position: { x: 4, y: 11 },
    })
    const lPlannedAbove = makeBuilding({
      id: 'l-planned',
      type: 'ladder',
      position: { x: 4, y: 12 },
      construction: 'planned',
    })
    const bLeft = makeBuilding({
      id: 'b-left',
      type: 'bridge',
      position: { x: 6, y: 10 },
    })
    const bRight = makeBuilding({
      id: 'b-right',
      type: 'bridge',
      position: { x: 7, y: 10 },
    })
    const depotNeighbor = makeBuilding({
      id: 'd-next',
      type: 'depot',
      position: { x: 8, y: 10 },
    })

    const map = collectBuildingConnections([
      lBottom,
      lTop,
      lPlannedAbove,
      bLeft,
      bRight,
      depotNeighbor,
    ])

    expect(map.get('l-bottom')).toEqual({ top: true, bottom: false })
    expect(map.get('l-top')).toEqual({ top: false, bottom: true })
    expect(map.get('l-planned')).toBeUndefined()
    expect(map.get('b-left')).toEqual({ left: false, right: true })
    expect(map.get('b-right')).toEqual({ left: true, right: false })
    expect(map.get('d-next')).toBeUndefined()
  })
})
