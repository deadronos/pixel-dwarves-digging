import { useThree } from '@react-three/fiber'
import { memo, useEffect, useMemo, useRef } from 'react'
import { BufferAttribute, BufferGeometry, Color, DoubleSide } from 'three'
import type {
  AccessRequest,
  DwarfState,
  SimulationState,
  World,
} from '../game/types'
import {
  type BiomeBandMarker,
  buildBiomeBands,
  buildLogisticsOverlay,
  buildRoutesOverlay,
  type ColoredDashSegment,
  FREIGHT_DISCONNECTED_COLOR,
  FREIGHT_ENDPOINT_COLOR,
  FREIGHT_ROUTE_COLOR,
  MAP_OVERLAY_Z,
  type MapOverlayState,
} from './mapOverlays'

const ROUTE_DASH_HALF_WIDTH = 0.03
const FREIGHT_DASH_HALF_WIDTH = 0.055
const TARGET_OUTLINE_HALF_EXTENT = 0.42
const TARGET_OUTLINE_THICKNESS = 0.065

type QuadSpec = {
  x: number
  y: number
  halfW: number
  halfH: number
  angle: number
  color: string
}

function createBatchedQuadGeometry(
  quads: readonly QuadSpec[],
): BufferGeometry | null {
  if (quads.length === 0) return null

  const positions = new Float32Array(quads.length * 4 * 3)
  const colors = new Float32Array(quads.length * 4 * 3)
  const indices = new Uint32Array(quads.length * 6)
  const scratchColor = new Color()

  for (let index = 0; index < quads.length; index += 1) {
    const quad = quads[index]
    const cos = Math.cos(quad.angle)
    const sin = Math.sin(quad.angle)
    const lx = cos * quad.halfW
    const ly = sin * quad.halfW
    const wx = -sin * quad.halfH
    const wy = cos * quad.halfH

    scratchColor.set(quad.color)
    const r = scratchColor.r
    const g = scratchColor.g
    const b = scratchColor.b

    const vBase = index * 4
    const pOffset = vBase * 3

    positions[pOffset] = quad.x - lx - wx
    positions[pOffset + 1] = quad.y - ly - wy
    positions[pOffset + 2] = 0

    positions[pOffset + 3] = quad.x + lx - wx
    positions[pOffset + 4] = quad.y + ly - wy
    positions[pOffset + 5] = 0

    positions[pOffset + 6] = quad.x + lx + wx
    positions[pOffset + 7] = quad.y + ly + wy
    positions[pOffset + 8] = 0

    positions[pOffset + 9] = quad.x - lx + wx
    positions[pOffset + 10] = quad.y - ly + wy
    positions[pOffset + 11] = 0

    for (let vertex = 0; vertex < 4; vertex += 1) {
      const cOffset = pOffset + vertex * 3
      colors[cOffset] = r
      colors[cOffset + 1] = g
      colors[cOffset + 2] = b
    }

    const iOffset = index * 6
    indices[iOffset] = vBase
    indices[iOffset + 1] = vBase + 1
    indices[iOffset + 2] = vBase + 2
    indices[iOffset + 3] = vBase
    indices[iOffset + 4] = vBase + 2
    indices[iOffset + 5] = vBase + 3
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('color', new BufferAttribute(colors, 3))
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.computeBoundingSphere()
  return geometry
}

function dashesToQuads(
  dashes: readonly ColoredDashSegment[],
  halfWidth: number,
): QuadSpec[] {
  return dashes.map((dash) => ({
    x: dash.x,
    y: dash.y,
    halfW: dash.length / 2,
    halfH: halfWidth,
    angle: dash.angle,
    color: dash.color,
  }))
}

function pushOutlineQuads(
  quads: QuadSpec[],
  cx: number,
  cy: number,
  halfExtent: number,
  thickness: number,
  color: string,
): void {
  const halfT = thickness / 2
  const innerSpan = Math.max(0.02, halfExtent - thickness)
  quads.push(
    {
      x: cx,
      y: cy + halfExtent - halfT,
      halfW: halfExtent,
      halfH: halfT,
      angle: 0,
      color,
    },
    {
      x: cx,
      y: cy - halfExtent + halfT,
      halfW: halfExtent,
      halfH: halfT,
      angle: 0,
      color,
    },
    {
      x: cx - halfExtent + halfT,
      y: cy,
      halfW: halfT,
      halfH: innerSpan,
      angle: 0,
      color,
    },
    {
      x: cx + halfExtent - halfT,
      y: cy,
      halfW: halfT,
      halfH: innerSpan,
      angle: 0,
      color,
    },
  )
}

const RoutesOverlay = memo(function RoutesOverlay({
  dwarves,
  selectedDwarfId,
  invalidate,
}: {
  dwarves: readonly DwarfState[]
  selectedDwarfId: string | null
  invalidate: () => void
}) {
  const overlay = useMemo(
    () => buildRoutesOverlay(dwarves, selectedDwarfId),
    [dwarves, selectedDwarfId],
  )

  useEffect(() => {
    if (overlay) invalidate()
  }, [overlay, invalidate])

  const dashGeometry = useMemo(
    () =>
      createBatchedQuadGeometry(
        dashesToQuads(overlay.dashes, ROUTE_DASH_HALF_WIDTH),
      ),
    [overlay.dashes],
  )
  useEffect(() => () => dashGeometry?.dispose(), [dashGeometry])

  const targetGeometry = useMemo(() => {
    const quads: QuadSpec[] = []
    for (const target of overlay.targets) {
      pushOutlineQuads(
        quads,
        target.x + 0.5,
        target.y + 0.5,
        TARGET_OUTLINE_HALF_EXTENT,
        TARGET_OUTLINE_THICKNESS,
        target.color,
      )
    }
    return createBatchedQuadGeometry(quads)
  }, [overlay.targets])
  useEffect(() => () => targetGeometry?.dispose(), [targetGeometry])

  if (!dashGeometry && !targetGeometry) return null

  return (
    <group>
      {dashGeometry && (
        <mesh geometry={dashGeometry} position={[0, 0, MAP_OVERLAY_Z.routes]}>
          <meshBasicMaterial
            vertexColors
            transparent
            opacity={0.58}
            depthWrite={false}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
      {targetGeometry && (
        <mesh
          geometry={targetGeometry}
          position={[0, 0, MAP_OVERLAY_Z.targets]}
        >
          <meshBasicMaterial
            vertexColors
            transparent
            opacity={0.54}
            depthWrite={false}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  )
})

const LogisticsOverlay = memo(function LogisticsOverlay({
  world,
  freight,
  accessRequests,
  invalidate,
}: {
  world: World
  freight: SimulationState['freight'] | undefined
  accessRequests: readonly AccessRequest[]
  invalidate: () => void
}) {
  const overlay = useMemo(
    () => buildLogisticsOverlay(world, freight, accessRequests),
    [world, freight, accessRequests],
  )

  useEffect(() => {
    if (overlay) invalidate()
  }, [overlay, invalidate])

  const freightGeometry = useMemo(() => {
    if (!overlay.freightRoute || overlay.freightRoute.dashes.length === 0) {
      return null
    }
    return createBatchedQuadGeometry(
      overlay.freightRoute.dashes.map((dash) => ({
        x: dash.x,
        y: dash.y,
        halfW: dash.length / 2,
        halfH: FREIGHT_DASH_HALF_WIDTH,
        angle: dash.angle,
        color: FREIGHT_ROUTE_COLOR,
      })),
    )
  }, [overlay.freightRoute])
  useEffect(() => () => freightGeometry?.dispose(), [freightGeometry])

  const accessGeometry = useMemo(() => {
    const quads: QuadSpec[] = []
    for (const marker of overlay.accessMarkers) {
      const cx = marker.x + 0.5
      const cy = marker.y + 0.5
      pushOutlineQuads(quads, cx, cy, 0.48, 0.085, marker.color)
      quads.push({
        x: cx,
        y: cy,
        halfW: 0.14,
        halfH: 0.14,
        angle: Math.PI / 4,
        color: marker.color,
      })
    }
    return createBatchedQuadGeometry(quads)
  }, [overlay.accessMarkers])
  useEffect(() => () => accessGeometry?.dispose(), [accessGeometry])

  const { freightRoute, coverageRings } = overlay

  return (
    <group>
      {coverageRings.map((ring) => (
        <group
          key={ring.buildingId}
          position={[ring.center.x, ring.center.y, 0]}
        >
          <mesh position={[0, 0, MAP_OVERLAY_Z.ringsFill]}>
            <circleGeometry args={[ring.radius - 0.09, 48]} />
            <meshBasicMaterial
              color={ring.color}
              transparent
              opacity={0.055}
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, 0, MAP_OVERLAY_Z.rings]}>
            <ringGeometry args={[ring.radius - 0.09, ring.radius, 48]} />
            <meshBasicMaterial
              color={ring.color}
              transparent
              opacity={0.38}
              depthWrite={false}
              side={DoubleSide}
              toneMapped={false}
            />
          </mesh>
        </group>
      ))}
      {freightGeometry && (
        <mesh
          geometry={freightGeometry}
          position={[0, 0, MAP_OVERLAY_Z.freight]}
        >
          <meshBasicMaterial
            vertexColors
            transparent
            opacity={0.82}
            depthWrite={false}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
      {freightRoute && (
        <>
          <mesh
            position={[
              freightRoute.depotCenter.x,
              freightRoute.depotCenter.y,
              MAP_OVERLAY_Z.freight + 0.01,
            ]}
          >
            <ringGeometry args={[0.58, 0.72, 24]} />
            <meshBasicMaterial
              color={
                freightRoute.connected
                  ? FREIGHT_ENDPOINT_COLOR
                  : FREIGHT_DISCONNECTED_COLOR
              }
              transparent
              opacity={0.9}
              depthWrite={false}
              side={DoubleSide}
              toneMapped={false}
            />
          </mesh>
          <mesh
            position={[
              freightRoute.stockpileCenter.x,
              freightRoute.stockpileCenter.y,
              MAP_OVERLAY_Z.freight + 0.01,
            ]}
          >
            <ringGeometry args={[0.92, 1.06, 28]} />
            <meshBasicMaterial
              color={
                freightRoute.connected
                  ? FREIGHT_ENDPOINT_COLOR
                  : FREIGHT_DISCONNECTED_COLOR
              }
              transparent
              opacity={0.8}
              depthWrite={false}
              side={DoubleSide}
              toneMapped={false}
            />
          </mesh>
        </>
      )}
      {accessGeometry && (
        <mesh geometry={accessGeometry} position={[0, 0, MAP_OVERLAY_Z.access]}>
          <meshBasicMaterial
            vertexColors
            transparent
            opacity={0.92}
            depthWrite={false}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  )
})

const BiomesOverlay = memo(function BiomesOverlay({
  world,
  biomeBands,
  invalidate,
}: {
  world: World
  biomeBands?: readonly BiomeBandMarker[]
  invalidate: () => void
}) {
  const bands = useMemo(
    () => biomeBands ?? buildBiomeBands(world),
    [biomeBands, world],
  )

  useEffect(() => {
    if (bands) invalidate()
  }, [bands, invalidate])

  const geometry = useMemo(() => {
    const quads: QuadSpec[] = []
    for (let index = 0; index < bands.length; index += 1) {
      const band = bands[index]
      // Small diamond anchor just beneath the projected biome label.
      quads.push({
        x: band.centerX,
        y: Math.max(0.5, band.labelY - 1.15),
        halfW: 0.24,
        halfH: 0.24,
        angle: Math.PI / 4,
        color: band.accent,
      })

      if (index < bands.length - 1) {
        const boundaryX = band.endX + 1
        const sampleX = Math.max(
          0,
          Math.min(world.surfaceHeights.length - 1, boundaryX),
        )
        const boundarySurfaceY = world.surfaceHeights[sampleX] ?? band.surfaceY
        const startY = Math.max(1, boundarySurfaceY - 4)
        const endY = Math.min(world.height - 1, boundarySurfaceY + 5)
        for (let y = startY; y < endY; y += 0.9) {
          quads.push({
            x: boundaryX,
            y: Math.min(endY, y + 0.22),
            halfW: 0.04,
            halfH: 0.22,
            angle: 0,
            color: '#f1e7c8',
          })
        }
      }
    }
    return createBatchedQuadGeometry(quads)
  }, [bands, world.height, world.surfaceHeights])
  useEffect(() => () => geometry?.dispose(), [geometry])

  if (!geometry) return null

  return (
    <mesh geometry={geometry} position={[0, 0, MAP_OVERLAY_Z.biomes]}>
      <meshBasicMaterial
        vertexColors
        transparent
        opacity={0.48}
        depthWrite={false}
        side={DoubleSide}
        toneMapped={false}
      />
    </mesh>
  )
})

type OverlayLayerProps = {
  world: World
  dwarves: readonly DwarfState[]
  freight?: SimulationState['freight']
  accessRequests?: readonly AccessRequest[]
  selectedDwarfId?: string | null
  overlays: MapOverlayState
  biomeBands?: readonly BiomeBandMarker[]
}

/**
 * Renders the toggleable Routes, Logistics, and Biomes map lenses beneath
 * dwarf sprites (`z = 1.0`) and `#145`'s selected-dwarf highlight (`z = 0.85`).
 * Zero work and zero allocations occur when all lenses are off.
 */
const OverlayLayer = memo(function OverlayLayer({
  world,
  dwarves,
  freight,
  accessRequests = [],
  selectedDwarfId = null,
  overlays,
  biomeBands,
}: OverlayLayerProps) {
  const invalidate = useThree((state) => state.invalidate)
  const anyActive = overlays.routes || overlays.logistics || overlays.biomes
  const lensKey = `${overlays.routes}:${overlays.logistics}:${overlays.biomes}`
  const prevAnyActiveRef = useRef(anyActive)

  useEffect(() => {
    if (lensKey && (anyActive || prevAnyActiveRef.current)) {
      invalidate()
    }
    prevAnyActiveRef.current = anyActive
  }, [anyActive, lensKey, invalidate])

  if (!anyActive) return null

  return (
    <group>
      {overlays.routes && (
        <RoutesOverlay
          dwarves={dwarves}
          selectedDwarfId={selectedDwarfId}
          invalidate={invalidate}
        />
      )}
      {overlays.logistics && (
        <LogisticsOverlay
          world={world}
          freight={freight}
          accessRequests={accessRequests}
          invalidate={invalidate}
        />
      )}
      {overlays.biomes && (
        <BiomesOverlay
          world={world}
          biomeBands={biomeBands}
          invalidate={invalidate}
        />
      )}
    </group>
  )
})

export default OverlayLayer
