import { useFrame, useThree } from '@react-three/fiber'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import {
  Color,
  type InstancedMesh,
  type Mesh,
  type MeshBasicMaterial,
  Object3D,
} from 'three'
import type { SimulationEvent } from '../game/events'
import { createPopupTextureCache } from './fxPopupTexture'
import {
  createFxState,
  FX_Z,
  hasActiveFx,
  MAX_FRAME_DELTA,
  MAX_FREIGHT_PULSES,
  MAX_PARTICLES,
  MAX_POPUPS,
  particleScaleAt,
  popupOpacityAt,
  resetFx,
  spawnFxFromEvents,
  stepFx,
} from './fxState'

const MAX_INSTANCES = MAX_PARTICLES + MAX_FREIGHT_PULSES * 2
const FREIGHT_OUTER_COLOR = '#e8a846'
const FREIGHT_CORE_COLOR = '#fff1b5'
const POPUP_SLOTS = Array.from(
  { length: MAX_POPUPS },
  (_, index) => `fx-popup-${index}`,
)

type FxLayerProps = {
  events: readonly SimulationEvent[]
  worldSeed: string
  worldRunNumber: number
  paused: boolean
}

/**
 * Pooled pixel-art particle, freight pulse, and floating micro-popup layer.
 * Renders all particles and freight packets via a single `InstancedMesh` plus
 * a fixed pool of popup quads at `z = 1.2`, waking `frameloop="demand"` only
 * while effects remain alive.
 */
const FxLayer = memo(function FxLayer({
  events,
  worldSeed,
  worldRunNumber,
  paused,
}: FxLayerProps) {
  const invalidate = useThree((state) => state.invalidate)
  const fxRef = useRef(createFxState())
  const lastEventsRef = useRef<readonly SimulationEvent[] | null>(null)
  const lastWorldRef = useRef<{ seed: string; runNumber: number } | null>(null)
  const instancedRef = useRef<InstancedMesh>(null)
  const popupRefs = useRef<(Mesh | null)[]>([])

  const dummy = useMemo(() => new Object3D(), [])
  const scratchColor = useMemo(() => new Color(), [])
  const popupCache = useMemo(() => createPopupTextureCache(), [])

  useEffect(() => {
    const meshes = popupRefs.current
    return () => {
      for (const mesh of meshes) {
        if (!mesh) continue
        const mat = mesh.material as MeshBasicMaterial
        mat.map = null
      }
      popupCache.dispose()
    }
  }, [popupCache])

  const syncVisuals = useCallback(() => {
    const fx = fxRef.current
    const mesh = instancedRef.current
    if (mesh) {
      let instanceIndex = 0
      for (let i = 0; i < fx.particles.length; i += 1) {
        const p = fx.particles[i]
        if (!p.active) continue
        const scale = particleScaleAt(p)
        if (scale <= 0) continue
        dummy.position.set(p.x, p.y, p.zOffset)
        dummy.rotation.set(0, 0, p.rotation)
        dummy.scale.set(scale, scale, 1)
        dummy.updateMatrix()
        mesh.setMatrixAt(instanceIndex, dummy.matrix)
        scratchColor.set(p.color)
        mesh.setColorAt(instanceIndex, scratchColor)
        instanceIndex += 1
      }

      for (let i = 0; i < fx.freightPulses.length; i += 1) {
        const pulse = fx.freightPulses[i]
        if (!pulse.active) continue
        if (instanceIndex + 2 > MAX_INSTANCES) break
        const progress =
          pulse.duration > 0 ? Math.min(1, pulse.age / pulse.duration) : 1
        const fade = progress > 0.85 ? Math.max(0, (1 - progress) / 0.15) : 1

        dummy.position.set(pulse.position.x, pulse.position.y, 0.04)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.set(0.36 * fade, 0.36 * fade, 1)
        dummy.updateMatrix()
        mesh.setMatrixAt(instanceIndex, dummy.matrix)
        scratchColor.set(FREIGHT_OUTER_COLOR)
        mesh.setColorAt(instanceIndex, scratchColor)
        instanceIndex += 1

        dummy.position.set(pulse.position.x, pulse.position.y, 0.06)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.set(0.2 * fade, 0.2 * fade, 1)
        dummy.updateMatrix()
        mesh.setMatrixAt(instanceIndex, dummy.matrix)
        scratchColor.set(FREIGHT_CORE_COLOR)
        mesh.setColorAt(instanceIndex, scratchColor)
        instanceIndex += 1
      }

      mesh.count = instanceIndex
      if (instanceIndex > 0) {
        mesh.instanceMatrix.needsUpdate = true
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      }
    }

    for (let i = 0; i < fx.popups.length; i += 1) {
      const slot = fx.popups[i]
      const popupMesh = popupRefs.current[i]
      if (!popupMesh) continue
      if (!slot.active) {
        popupMesh.visible = false
        continue
      }
      const cached = popupCache.get(slot.text, slot.color)
      const mat = popupMesh.material as MeshBasicMaterial
      if (mat.map !== cached.texture) {
        mat.map = cached.texture
        mat.needsUpdate = true
      }
      mat.opacity = popupOpacityAt(slot)
      popupMesh.visible = true
      popupMesh.position.set(slot.x, slot.y, slot.priority ? 0.08 : 0.07)
      popupMesh.scale.set(cached.worldWidth, cached.worldHeight, 1)
    }
  }, [dummy, scratchColor, popupCache])

  // Allocate `instanceColor` before the first render so Three.js compiles the
  // instanced color shader branch even when the initial count is 0.
  useLayoutEffect(() => {
    const mesh = instancedRef.current
    if (!mesh) return
    dummy.position.set(0, 0, 0)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(0, 0, 1)
    dummy.updateMatrix()
    scratchColor.set('#ffffff')
    for (let i = 0; i < MAX_INSTANCES; i += 1) {
      mesh.setMatrixAt(i, dummy.matrix)
      mesh.setColorAt(i, scratchColor)
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mesh.count = 0
  }, [dummy, scratchColor])

  // Clear all active FX whenever a new world run/seed begins.
  useLayoutEffect(() => {
    const prev = lastWorldRef.current
    lastWorldRef.current = { seed: worldSeed, runNumber: worldRunNumber }
    if (
      prev &&
      (prev.seed !== worldSeed || prev.runNumber !== worldRunNumber)
    ) {
      resetFx(fxRef.current)
      lastEventsRef.current = null
      syncVisuals()
      invalidate()
    }
  }, [worldSeed, worldRunNumber, syncVisuals, invalidate])

  // Ingest each fresh event batch once and wake demand rendering if FX spawned.
  useLayoutEffect(() => {
    if (events === lastEventsRef.current) return
    lastEventsRef.current = events
    if (events.length === 0) return
    spawnFxFromEvents(fxRef.current, events)
    syncVisuals()
    if (!paused && hasActiveFx(fxRef.current)) {
      invalidate()
    }
  }, [events, paused, syncVisuals, invalidate])

  // Resume animating frozen particles when unpausing.
  useEffect(() => {
    if (!paused && hasActiveFx(fxRef.current)) {
      invalidate()
    }
  }, [paused, invalidate])

  useFrame((_, delta) => {
    if (paused) return
    const fx = fxRef.current
    if (!hasActiveFx(fx)) return
    const dt = Math.min(Math.max(0, delta), MAX_FRAME_DELTA)
    stepFx(fx, dt)
    syncVisuals()
    if (hasActiveFx(fx)) {
      invalidate()
    }
  })

  return (
    <group position={[0, 0, FX_Z]}>
      <instancedMesh
        ref={instancedRef}
        args={[undefined, undefined, MAX_INSTANCES]}
        frustumCulled={false}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial toneMapped={false} />
      </instancedMesh>
      {POPUP_SLOTS.map((slotKey, index) => (
        <mesh
          key={slotKey}
          ref={(node) => {
            popupRefs.current[index] = node
          }}
          visible={false}
          frustumCulled={false}
        >
          <planeGeometry args={[1, 1]} />
          <meshBasicMaterial
            transparent
            alphaTest={0.05}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ))}
    </group>
  )
})

export default FxLayer
