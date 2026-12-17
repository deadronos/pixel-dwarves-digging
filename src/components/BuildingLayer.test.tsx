import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILDING_DEFINITIONS } from '../game/content'
import type { BuildingState, ConstructionOrder, World } from '../game/types'
import BuildingLayer from './BuildingLayer'
import * as buildingTexture from './buildingTexture'

function building(
  overrides: Partial<BuildingState> & Pick<BuildingState, 'id' | 'type'>,
): BuildingState {
  const def = BUILDING_DEFINITIONS[overrides.type]
  return {
    position: { x: 4, y: 10 },
    width: def.width,
    height: def.height,
    level: 1,
    construction: 'completed',
    ...overrides,
  }
}

function makeWorld(buildings: BuildingState[], width = 24, height = 24): World {
  return {
    width,
    height,
    cells: new Uint8Array(width * height),
    seed: 'building-layer-test',
    runNumber: 1,
    surfaceHeights: new Array<number>(width).fill(10),
    biomes: new Array(width).fill('meadow'),
    start: { x: 2, y: 10 },
    stockpile: { x: 2, y: 10 },
    buildings,
  }
}

describe('BuildingLayer rendering', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    if (container?.parentNode) {
      container.parentNode.removeChild(container)
      container = null
    }
    vi.restoreAllMocks()
    buildingTexture.disposeBuildingTextures()
  })

  it('renders completed buildings as crisp alpha-tested planes instead of boxGeometry', () => {
    const world = makeWorld([
      building({
        id: 'stockpile-1',
        type: 'stockpile',
        position: { x: 2, y: 10 },
        storage: { capacity: 120, inventory: { stone: 60 } },
      }),
      building({
        id: 'outpost-1',
        type: 'outpost',
        position: { x: 6, y: 10 },
        storage: { capacity: 48, inventory: { iron: 12 } },
      }),
      building({
        id: 'depot-1',
        type: 'depot',
        position: { x: 9, y: 10 },
        storage: { capacity: 24, inventory: {} },
      }),
      building({
        id: 'ladder-1',
        type: 'ladder',
        position: { x: 11, y: 10 },
      }),
      building({
        id: 'ladder-2',
        type: 'ladder',
        position: { x: 11, y: 11 },
      }),
      building({
        id: 'bridge-1',
        type: 'bridge',
        position: { x: 13, y: 10 },
      }),
      building({
        id: 'bridge-2',
        type: 'bridge',
        position: { x: 14, y: 10 },
      }),
      building({
        id: 'site-1',
        type: 'depot',
        position: { x: 16, y: 10 },
        construction: 'under-construction',
      }),
    ])

    const orders: ConstructionOrder[] = [
      {
        id: 'order-1',
        buildingId: 'site-1',
        type: 'depot',
        reason: 'capacity',
        progress: 2,
        required: { stone: 4 },
        reserved: {},
        delivered: { stone: 2 },
      },
    ]

    const html = renderToStaticMarkup(
      <BuildingLayer world={world} constructionOrders={orders} />,
    )

    expect(html).not.toContain('boxGeometry')
    expect(html).toContain('planeGeometry')
    expect(html).toContain('alphaTest="0.5"')
    // 3 storage buildings + 2 stacked ladders (distinct top/bottom connections)
    // + 2 adjacent bridges (distinct left/right connections) = 7 cached textures.
    expect(buildingTexture.buildingTextureCacheSize()).toBe(7)
  })

  it('memoizes CompletedMesh across small storage deltas and updates on bucket changes', () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const textureSpy = vi.spyOn(buildingTexture, 'buildingTextureFor')

    const initialWorld = makeWorld([
      building({
        id: 'stockpile-1',
        type: 'stockpile',
        position: { x: 2, y: 10 },
        storage: { capacity: 120, inventory: { stone: 60 } },
      }),
    ])

    act(() => {
      root?.render(<BuildingLayer world={initialWorld} />)
    })
    expect(textureSpy).toHaveBeenCalledTimes(1)
    expect(buildingTexture.buildingTextureCacheSize()).toBe(1)

    // +1 block stays in the same quantized fill bucket (60/120 -> 61/120),
    // so React.memo skips re-rendering CompletedMesh entirely.
    const sameBucketWorld = makeWorld([
      building({
        id: 'stockpile-1',
        type: 'stockpile',
        position: { x: 2, y: 10 },
        storage: { capacity: 120, inventory: { stone: 61 } },
      }),
    ])
    act(() => {
      root?.render(<BuildingLayer world={sameBucketWorld} />)
    })
    expect(textureSpy).toHaveBeenCalledTimes(1)
    expect(buildingTexture.buildingTextureCacheSize()).toBe(1)

    // Crossing into a full stockpile triggers a texture lookup for the new bucket.
    const fullWorld = makeWorld([
      building({
        id: 'stockpile-1',
        type: 'stockpile',
        position: { x: 2, y: 10 },
        storage: { capacity: 120, inventory: { stone: 120 } },
      }),
    ])
    act(() => {
      root?.render(<BuildingLayer world={fullWorld} />)
    })
    expect(textureSpy).toHaveBeenCalledTimes(2)
    expect(buildingTexture.buildingTextureCacheSize()).toBe(2)

    // Sweeping through every possible inventory count (0..120) keeps cached
    // textures bounded to the discrete fill steps (13 total: 0..12).
    for (let stored = 0; stored <= 120; stored += 1) {
      act(() => {
        root?.render(
          <BuildingLayer
            world={makeWorld([
              building({
                id: 'stockpile-1',
                type: 'stockpile',
                position: { x: 2, y: 10 },
                storage: { capacity: 120, inventory: { stone: stored } },
              }),
            ])}
          />,
        )
      })
    }
    expect(buildingTexture.buildingTextureCacheSize()).toBe(13)
  })
})
