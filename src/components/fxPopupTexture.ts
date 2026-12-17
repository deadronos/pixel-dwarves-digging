import {
  ClampToEdgeWrapping,
  DataTexture,
  NearestFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three'
import { POPUP_TEXEL_SCALE, renderPopupPixels } from './fxPopupArt'

export type CachedPopupTexture = {
  texture: DataTexture
  worldWidth: number
  worldHeight: number
}

export type PopupTextureCache = {
  get: (text: string, colorHex: string) => CachedPopupTexture
  size: () => number
  dispose: () => void
}

function createPopupDataTexture(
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
  texture.flipY = true
  texture.needsUpdate = true
  return texture
}

/**
 * Per-mount bounded LRU cache of pixel-font popup textures.
 * Disposes evicted and remaining GPU textures cleanly.
 */
export function createPopupTextureCache(maxEntries = 96): PopupTextureCache {
  const entries = new Map<string, CachedPopupTexture>()

  return {
    get(text: string, colorHex: string): CachedPopupTexture {
      const key = `${colorHex}|${text}`
      const existing = entries.get(key)
      if (existing) {
        // Refresh insertion order for LRU eviction.
        entries.delete(key)
        entries.set(key, existing)
        return existing
      }

      if (entries.size >= maxEntries) {
        const oldestKey = entries.keys().next().value
        if (oldestKey !== undefined) {
          const oldest = entries.get(oldestKey)
          oldest?.texture.dispose()
          entries.delete(oldestKey)
        }
      }

      const { width, height, data } = renderPopupPixels(text, colorHex)
      const entry: CachedPopupTexture = {
        texture: createPopupDataTexture(data, width, height),
        worldWidth: width * POPUP_TEXEL_SCALE,
        worldHeight: height * POPUP_TEXEL_SCALE,
      }
      entries.set(key, entry)
      return entry
    },
    size(): number {
      return entries.size
    },
    dispose(): void {
      for (const entry of entries.values()) {
        entry.texture.dispose()
      }
      entries.clear()
    },
  }
}
