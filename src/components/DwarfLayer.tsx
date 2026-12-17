import { useFrame, useThree } from '@react-three/fiber'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react'
import { DoubleSide, type Group, type Texture } from 'three'
import { BLOCK_COLORS } from '../game/content'
import { getDwarfRecoveryWait } from '../game/selectors'
import { SIMULATION_TICK_MS } from '../game/state'
import type {
  DwarfState,
  MineableBlockType,
  UpgradeLevels,
} from '../game/types'
import {
  BLOCK_CHIP_HEIGHT,
  BLOCK_CHIP_PLANE_SIZE,
  createBlockChipTexture,
} from './blockTexture'
import {
  type DwarfTrack,
  isAnyTrackMoving,
  isTrackClimbing,
  isTrackMoving,
  nextTracks,
  snapDistanceFor,
  trackPosition,
} from './dwarfInterpolation'
import {
  type DwarfPose,
  type DwarfUpgradeTiers,
  dwarfFrameFor,
  dwarfFrameOffset,
  dwarfFrameSlot,
  dwarfIndicatorFor,
  dwarfPoseFor,
  dwarfUpgradeTiersFor,
} from './dwarfSprite'
import {
  createDwarfSpriteTexture,
  DWARF_PLANE_SIZE,
  DWARF_SPRITE_CENTER_Y,
} from './dwarfTexture'

export const DWARF_COLORS = [
  '#e3b96f',
  '#81b2a3',
  '#c47768',
  '#b19ad2',
  '#d8d18a',
  '#8daac5',
]

/** Group z, above terrain (0) and buildings (0.5). */
const DWARF_Z = 1

/** Per-dwarf animation offset, so a crowd does not march in lockstep. */
const FRAME_PHASE_STEP_MS = 73

type DwarfLayerProps = {
  dwarves: DwarfState[]
  upgrades: UpgradeLevels
  speed: number
  paused: boolean
  selectedDwarfId?: string | null
}

/** Everything the render loop needs to pose one dwarf, without React state. */
type DwarfVisual = {
  group: Group
  texture: Texture
  /** Sheet slot currently showing, so a frame only redraws when it changes. */
  slot: number
  facing: 1 | -1
  lastX: number
}

type DwarfActorProps = {
  id: string
  color: string
  variantIndex: number
  toolTier: number
  satchelTier: number
  lampTier: number
  /** Block being hauled, or null. Drives the carried chip above the head. */
  carrying: MineableBlockType | null
  awaitingRecovery: boolean
  selected: boolean
  register: (
    id: string,
    visual: { group: Group; texture: Texture } | null,
  ) => void
  setVisualTexture: (id: string, texture: Texture) => void
}

/**
 * One dwarf: a single quad showing one frame of the generated sprite sheet,
 * plus the block chip when it is hauling something. Position, facing and
 * frame are driven imperatively by the layer's render loop, so a simulation
 * tick does not have to re-render (or re-mount) it.
 */
const DwarfActor = memo(function DwarfActor({
  id,
  color,
  variantIndex,
  toolTier,
  satchelTier,
  lampTier,
  carrying,
  awaitingRecovery,
  selected,
  register,
  setVisualTexture,
}: DwarfActorProps) {
  const texture = useMemo(
    () =>
      createDwarfSpriteTexture(color, {
        variant: variantIndex,
        upgrades: { toolTier, satchelTier, lampTier },
      }),
    [color, variantIndex, toolTier, satchelTier, lampTier],
  )
  useEffect(() => () => texture.dispose(), [texture])

  const textureRef = useRef(texture)
  textureRef.current = texture

  const chipColor = carrying ? BLOCK_COLORS[carrying] : null
  const chipTexture = useMemo(
    () => (chipColor ? createBlockChipTexture(chipColor) : null),
    [chipColor],
  )
  useEffect(() => () => chipTexture?.dispose(), [chipTexture])

  const attach = useCallback(
    (group: Group | null) => {
      register(id, group ? { group, texture: textureRef.current } : null)
      return () => register(id, null)
    },
    [id, register],
  )

  useLayoutEffect(() => {
    setVisualTexture(id, texture)
  }, [id, texture, setVisualTexture])

  return (
    <group ref={attach}>
      <mesh position={[0, DWARF_SPRITE_CENTER_Y, 0]}>
        <planeGeometry args={[DWARF_PLANE_SIZE[0], DWARF_PLANE_SIZE[1]]} />
        {/* alphaTest keeps the cut-out sprite in the opaque pass, so
            overlapping dwarves sort with the depth buffer instead of
            flickering against each other. */}
        <meshBasicMaterial
          map={texture}
          alphaTest={0.5}
          side={DoubleSide}
          toneMapped={false}
        />
      </mesh>
      {awaitingRecovery && (
        <mesh position={[0, DWARF_SPRITE_CENTER_Y, 0.02]}>
          <ringGeometry args={[0.68, 0.83, 24]} />
          <meshBasicMaterial
            color="#ffd178"
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
      {selected && (
        <mesh position={[0, DWARF_SPRITE_CENTER_Y, 0.03]}>
          <ringGeometry args={[0.86, 0.98, 32]} />
          <meshBasicMaterial
            color="#7ee8fa"
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
      {chipTexture ? (
        // Above the raised hands of the carry pose, in the hauled block's own
        // terrain colour so the load is identifiable at a glance.
        <mesh position={[0, BLOCK_CHIP_HEIGHT - 0.5, 0.01]}>
          <planeGeometry
            args={[BLOCK_CHIP_PLANE_SIZE, BLOCK_CHIP_PLANE_SIZE]}
          />
          <meshBasicMaterial
            map={chipTexture}
            alphaTest={0.5}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      ) : null}
    </group>
  )
})

/** Picks the pose for a dwarf from its task and whether it is mid-stride. */
function poseFor(
  dwarf: DwarfState,
  moving: boolean,
  climbing: boolean,
): DwarfPose {
  return dwarfPoseFor({
    taskKind: dwarf.task.kind,
    carrying: dwarf.carrying !== null,
    moving,
    climbing,
  })
}

function indicatorFor(dwarf: DwarfState) {
  return dwarfIndicatorFor({
    isRecovery:
      dwarf.task.purpose === 'recovery' || dwarf.movement === 'stranded',
    isWorking: dwarf.task.kind !== 'idle',
  })
}

function sameUpgradeTiers(a: DwarfUpgradeTiers, b: DwarfUpgradeTiers): boolean {
  return (
    a.toolTier === b.toolTier &&
    a.satchelTier === b.satchelTier &&
    a.lampTier === b.lampTier
  )
}

/**
 * Draws dwarves and glides them between simulation ticks. The simulation is
 * 10 Hz; without interpolation the dwarves would jump a tile every 100 ms.
 * Each tick starts a new segment on the track, and every rendered frame
 * samples it, asking for another frame while anyone is still walking or a
 * sprite frame changed. Demand rendering then stops by itself once all
 * dwarves have arrived and the sprites are at rest.
 */
export default function DwarfLayer({
  dwarves,
  upgrades,
  speed,
  paused,
  selectedDwarfId = null,
}: DwarfLayerProps) {
  const invalidate = useThree((state) => state.invalidate)
  const tracks = useRef<Map<string, DwarfTrack>>(new Map())
  const visuals = useRef<Map<string, DwarfVisual>>(new Map())
  // Animation clock in ms. It only advances while the simulation runs, so a
  // paused colony shows a frozen pose instead of breathing in place.
  const clock = useRef(0)

  const { toolPower, satchel, prospecting } = upgrades
  const upgradeTiers = useMemo(
    () => dwarfUpgradeTiersFor({ toolPower, satchel, prospecting }),
    [toolPower, satchel, prospecting],
  )
  const lastUpgradeTiers = useRef<DwarfUpgradeTiers>(upgradeTiers)

  const register = useCallback(
    (id: string, visual: { group: Group; texture: Texture } | null) => {
      if (!visual) {
        visuals.current.delete(id)
        return
      }
      const existing = visuals.current.get(id)
      const facing = existing?.facing ?? 1
      visuals.current.set(id, {
        group: visual.group,
        texture: visual.texture,
        slot: existing?.slot ?? -1,
        facing,
        lastX: existing?.lastX ?? Number.NaN,
      })
      visual.group.scale.x = facing
      const track = tracks.current.get(id)
      if (track) {
        const position = trackPosition(track, performance.now())
        visual.group.position.set(position.x + 0.5, position.y + 0.5, DWARF_Z)
      }
    },
    [],
  )

  const setVisualTexture = useCallback((id: string, texture: Texture) => {
    const visual = visuals.current.get(id)
    if (!visual || visual.texture === texture) return
    visual.texture = texture
    if (visual.slot >= 0) {
      texture.offset.x = dwarfFrameOffset(visual.slot)
    }
  }, [])

  // A tick landed: start a new segment per dwarf from where it was heading.
  useLayoutEffect(() => {
    const now = performance.now()
    tracks.current = nextTracks(
      tracks.current,
      dwarves,
      now,
      SIMULATION_TICK_MS,
      snapDistanceFor(upgrades, speed),
    )
    dwarves.forEach((dwarf, index) => {
      const track = tracks.current.get(dwarf.id)
      const visual = visuals.current.get(dwarf.id)
      if (!track || !visual) return
      const position = trackPosition(track, now)
      visual.group.position.set(position.x + 0.5, position.y + 0.5, DWARF_Z)
      visual.lastX = position.x

      const moving = isTrackMoving(track, now)
      const climbing = isTrackClimbing(track, now, dwarf.movement)
      if (track.to.x !== track.from.x) {
        visual.facing = track.to.x > track.from.x ? 1 : -1
        visual.group.scale.x = visual.facing
      } else if (!climbing) {
        // A dwarf standing at its target turns towards it, so the pickaxe or
        // hammer swings at the block or site it is actually working on.
        const target = dwarf.task.target
        if (target && target.x !== dwarf.position.x) {
          visual.facing = target.x < dwarf.position.x ? -1 : 1
          visual.group.scale.x = visual.facing
        }
      }

      if (paused) {
        const pose = poseFor(dwarf, moving, climbing)
        const frame = dwarfFrameFor(
          pose,
          clock.current + index * FRAME_PHASE_STEP_MS,
        )
        const slot = dwarfFrameSlot(pose, frame, indicatorFor(dwarf))
        if (slot !== visual.slot) {
          visual.slot = slot
          visual.texture.offset.x = dwarfFrameOffset(slot)
        }
      }
    })

    const upgradesChanged = !sameUpgradeTiers(
      lastUpgradeTiers.current,
      upgradeTiers,
    )
    lastUpgradeTiers.current = upgradeTiers
    // Dwarves or upgrades can change while paused (save import, new run,
    // purchase), and upgrades can change while idle without a tick arriving.
    if (paused || upgradesChanged) invalidate()
  }, [dwarves, upgrades, upgradeTiers, speed, invalidate, paused])

  useFrame((_, delta) => {
    // Paused means static: keep the last rendered pose and request no frames.
    if (paused) return
    clock.current += delta * 1000
    const now = performance.now()
    let awake = false

    dwarves.forEach((dwarf, index) => {
      const visual = visuals.current.get(dwarf.id)
      if (!visual) return
      const track = tracks.current.get(dwarf.id)
      const moving = track ? isTrackMoving(track, now) : false
      const climbing = track
        ? isTrackClimbing(track, now, dwarf.movement)
        : false
      const position = track ? trackPosition(track, now) : dwarf.position
      if (moving) awake = true

      // Face the horizontal direction of travel; keep facing steady on ladders.
      const dx = position.x - visual.lastX
      if (Math.abs(dx) > 1e-4) {
        visual.facing = dx > 0 ? 1 : -1
        visual.group.scale.x = visual.facing
        visual.lastX = position.x
      }

      visual.group.position.set(position.x + 0.5, position.y + 0.5, DWARF_Z)

      const pose = poseFor(dwarf, moving, climbing)
      const frame = dwarfFrameFor(
        pose,
        clock.current + index * FRAME_PHASE_STEP_MS,
      )
      const slot = dwarfFrameSlot(pose, frame, indicatorFor(dwarf))
      if (slot !== visual.slot) {
        visual.slot = slot
        visual.texture.offset.x = dwarfFrameOffset(slot)
        awake = true
      }
    })

    // Keep demand rendering awake while anyone is mid-interpolation or a
    // sprite frame changed, and let it fall asleep on the frame where the
    // last dwarf arrives and the last frame is drawn.
    if (awake || isAnyTrackMoving(tracks.current.values(), now)) invalidate()
  })

  return (
    <group>
      {dwarves.map((dwarf, index) => (
        <DwarfActor
          key={dwarf.id}
          id={dwarf.id}
          color={DWARF_COLORS[index % DWARF_COLORS.length]}
          variantIndex={index}
          toolTier={upgradeTiers.toolTier}
          satchelTier={upgradeTiers.satchelTier}
          lampTier={upgradeTiers.lampTier}
          carrying={dwarf.carrying}
          awaitingRecovery={getDwarfRecoveryWait(dwarf) !== null}
          selected={dwarf.id === selectedDwarfId}
          register={register}
          setVisualTexture={setVisualTexture}
        />
      ))}
    </group>
  )
}
