import { ClampToEdgeWrapping, NearestFilter, SRGBColorSpace } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILDING_COLORS } from '../game/content'
import {
  buildingTextureCacheSize,
  buildingTextureFor,
  disposeBuildingTextures,
  scaffoldTextureFor,
} from './buildingTexture'

describe('buildingTexture caching and disposal', () => {
  afterEach(() => {
    disposeBuildingTextures()
  })

  it('configures crisp nearest-filtered sRGB DataTextures', () => {
    const texture = buildingTextureFor({
      type: 'depot',
      widthCells: 1,
      heightCells: 1,
      fill: 0.5,
    })

    expect(texture.minFilter).toBe(NearestFilter)
    expect(texture.magFilter).toBe(NearestFilter)
    expect(texture.generateMipmaps).toBe(false)
    expect(texture.colorSpace).toBe(SRGBColorSpace)
    expect(texture.wrapS).toBe(ClampToEdgeWrapping)
    expect(texture.wrapT).toBe(ClampToEdgeWrapping)
    expect(texture.flipY).toBe(true)
    expect(texture.version).toBeGreaterThan(0)
  })

  it('reuses cached textures across quantized fill buckets and ignores irrelevant flags', () => {
    const first = buildingTextureFor({
      type: 'stockpile',
      widthCells: 3,
      heightCells: 2,
      fill: 0.5,
    })
    const sameBucket = buildingTextureFor({
      type: 'stockpile',
      widthCells: 3,
      heightCells: 2,
      fill: 0.51,
      connections: { left: true },
    })
    const empty = buildingTextureFor({
      type: 'stockpile',
      widthCells: 3,
      heightCells: 2,
      fill: 0,
    })

    expect(sameBucket).toBe(first)
    expect(empty).not.toBe(first)
    expect(buildingTextureCacheSize()).toBe(2)

    const ladderConnected = buildingTextureFor({
      type: 'ladder',
      widthCells: 1,
      heightCells: 1,
      connections: { top: true, bottom: true },
    })
    const ladderIsolated = buildingTextureFor({
      type: 'ladder',
      widthCells: 1,
      heightCells: 1,
      connections: { top: false, bottom: false },
    })
    expect(ladderConnected).not.toBe(ladderIsolated)
    expect(buildingTextureCacheSize()).toBe(4)
  })

  it('disposes both building and scaffold textures cleanly without leaks', () => {
    const buildingTex = buildingTextureFor({
      type: 'outpost',
      widthCells: 2,
      heightCells: 2,
      fill: 1,
    })
    const scaffoldTex = scaffoldTextureFor(
      2,
      2,
      BUILDING_COLORS.outpost,
      'planned',
    )

    const disposeBuilding = vi.spyOn(buildingTex, 'dispose')
    const disposeScaffold = vi.spyOn(scaffoldTex, 'dispose')

    disposeBuildingTextures()

    expect(disposeBuilding).toHaveBeenCalledTimes(1)
    expect(disposeScaffold).toHaveBeenCalledTimes(1)
    expect(buildingTextureCacheSize()).toBe(0)

    const recreated = buildingTextureFor({
      type: 'outpost',
      widthCells: 2,
      heightCells: 2,
      fill: 1,
    })
    expect(recreated).not.toBe(buildingTex)
  })
})
