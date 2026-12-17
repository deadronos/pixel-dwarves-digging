import {
  ClampToEdgeWrapping,
  DataTexture,
  NearestFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three'
import { type ScaffoldState, scaffoldPixels } from './buildingScaffold'
import {
  type BuildingSpriteSpec,
  buildingSpriteKey,
  buildingSpritePixels,
} from './buildingSprite'

/**
 * Scaffold and completed-building textures are shared by canonical key:
 * footprints, connection flags, and quantized fill levels yield a small finite
 * set of sprites, so caching avoids re-uploading GPU textures on every tick.
 */
const scaffoldCache = new Map<string, DataTexture>()
const buildingCache = new Map<string, DataTexture>()

function createPixelDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
): DataTexture {
  const texture = new DataTexture(
    data,
    width,
    height,
    RGBAFormat,
    UnsignedByteType,
  )
  texture.minFilter = NearestFilter
  texture.magFilter = NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  // The art is authored top row first; DataTexture uploads bottom row first.
  texture.flipY = true
  // `DataTexture` never marks itself dirty, so without this it never uploads.
  texture.needsUpdate = true
  return texture
}

/** Cached scaffold texture for a footprint. */
export function scaffoldTextureFor(
  widthCells: number,
  heightCells: number,
  color: string,
  state: ScaffoldState,
): DataTexture {
  const key = `${widthCells}x${heightCells}:${color}:${state}`
  const cached = scaffoldCache.get(key)
  if (cached) return cached
  const { width, height, data } = scaffoldPixels(
    widthCells,
    heightCells,
    color,
    state,
  )
  const texture = createPixelDataTexture(data, width, height)
  scaffoldCache.set(key, texture)
  return texture
}

/** Cached pixel-art sprite texture for a completed building. */
export function buildingTextureFor(spec: BuildingSpriteSpec): DataTexture {
  const key = buildingSpriteKey(spec)
  const cached = buildingCache.get(key)
  if (cached) return cached
  const { width, height, data } = buildingSpritePixels(spec)
  const texture = createPixelDataTexture(data, width, height)
  buildingCache.set(key, texture)
  return texture
}

/** Disposes every cached building and scaffold texture and clears the caches. */
export function disposeBuildingTextures(): void {
  for (const texture of scaffoldCache.values()) {
    texture.dispose()
  }
  scaffoldCache.clear()
  for (const texture of buildingCache.values()) {
    texture.dispose()
  }
  buildingCache.clear()
}

/** Number of cached completed-building textures (for tests and diagnostics). */
export function buildingTextureCacheSize(): number {
  return buildingCache.size
}
