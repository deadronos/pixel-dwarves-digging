import { useThree } from '@react-three/fiber'
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  RGBAFormat,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three'
import type { DwarfState, World } from '../game/types'
import { fillLightmapRgba, lightmapBufferLength } from './lightingMap'

/** Between terrain (z = 0) and mining cracks (z = 0.4) / buildings (z = 0.5). */
export const LIGHTING_Z = 0.35

type LightingLayerProps = {
  world: World
  dwarves: readonly DwarfState[]
  prospectingLevel: number
  xrayEnabled: boolean
}

export function createLightmapTexture(
  width: number,
  height: number,
): DataTexture {
  const safeWidth = Math.max(1, width)
  const safeHeight = Math.max(1, height)
  const texture = new DataTexture(
    new Uint8Array(lightmapBufferLength(safeWidth, safeHeight)),
    safeWidth,
    safeHeight,
    RGBAFormat,
    UnsignedByteType,
  )
  // LinearFilter smoothly interpolates the per-cell lightmap across world space.
  texture.minFilter = LinearFilter
  texture.magFilter = LinearFilter
  texture.generateMipmaps = false
  texture.colorSpace = SRGBColorSpace
  texture.wrapS = ClampToEdgeWrapping
  texture.wrapT = ClampToEdgeWrapping
  return texture
}

/**
 * Renders the 2D underground lightmap quad at `z = 0.35` above terrain and
 * beneath cracks, buildings, overlays, and dwarves. Recomputes only when
 * world, dwarves, prospecting upgrade level, or X-Ray mode changes.
 */
const LightingLayer = memo(function LightingLayer({
  world,
  dwarves,
  prospectingLevel,
  xrayEnabled,
}: LightingLayerProps) {
  const invalidate = useThree((state) => state.invalidate)
  const { width, height } = world
  const texture = useMemo(
    () => createLightmapTexture(width, height),
    [width, height],
  )
  const prevXrayRef = useRef(xrayEnabled)

  useEffect(() => () => texture.dispose(), [texture])

  useLayoutEffect(() => {
    if (xrayEnabled) {
      if (!prevXrayRef.current) {
        invalidate()
      }
      prevXrayRef.current = true
      return
    }

    prevXrayRef.current = false
    if (width <= 0 || height <= 0) return

    fillLightmapRgba(
      { world, dwarves, prospectingLevel },
      texture.image.data as Uint8Array,
    )
    texture.needsUpdate = true
    invalidate()
  }, [
    world,
    dwarves,
    prospectingLevel,
    xrayEnabled,
    width,
    height,
    texture,
    invalidate,
  ])

  if (width <= 0 || height <= 0) return null

  return (
    <mesh
      position={[width / 2, height / 2, LIGHTING_Z]}
      scale={[width, height, 1]}
      visible={!xrayEnabled}
    >
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        map={texture}
        transparent
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  )
})

export default LightingLayer
