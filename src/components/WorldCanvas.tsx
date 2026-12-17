import { OrbitControls } from '@react-three/drei'
import { type Camera, Canvas, useFrame, useThree } from '@react-three/fiber'
import {
  memo,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  MOUSE,
  TOUCH,
} from 'three'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import type { SimulationEvent } from '../game/events'
import type {
  AccessRequest,
  ConstructionOrder,
  DwarfState,
  Position,
  SimulationState,
  UpgradeLevels,
  World,
} from '../game/types'
import BuildingLayer from './BuildingLayer'
import {
  CAMERA_PAUSE_MS,
  clampCameraCenter,
  createCameraPauseController,
  createFollowCamera,
  dampCameraValue,
  getMapFitZoom,
  hasCameraSettled,
  isDynamicCameraActive,
  MAX_ZOOM,
  stepCameraZoom,
  syncCameraControlTarget,
  type Viewport,
} from './cameraTracking'
import DwarfLayer, { DWARF_COLORS } from './DwarfLayer'
import FxLayer from './FxLayer'
import {
  cycleDwarfSelection,
  type DwarfCycleDirection,
} from './keyboardShortcuts'
import LightingLayer from './LightingLayer'
import MiningLayer from './MiningLayer'
import {
  type BiomeBandMarker,
  buildBiomeBands,
  DEFAULT_MAP_OVERLAYS,
  type MapOverlayLens,
  type MapOverlayState,
  projectBiomeLabels,
} from './mapOverlays'
import OverlayLayer from './OverlayLayer'
import TerrainLayer from './TerrainLayer'
import {
  buildDwarfPathPreview,
  buildPathDashSegments,
  type CameraSnapshot,
  getTooltipPlacement,
  inspectDwarf,
  inspectWorldAt,
  isPointerClick,
  type PointerOffset,
  screenToWorldPoint,
  type WorldInspection,
} from './worldInspection'

const RECOVERY_FOCUS_ZOOM = 12
const PATH_COLOR = '#7ee8fa'
const PATH_DASH_HALF_WIDTH = 0.045

export type CameraCommand = {
  id: number
  kind: 'recenter' | 'fit' | 'zoom-in' | 'zoom-out'
}

export type DwarfCycleCommand = {
  id: number
  direction: DwarfCycleDirection
}

type WorldCanvasProps = {
  world: World
  dwarves: DwarfState[]
  constructionOrders: ConstructionOrder[]
  upgrades: UpgradeLevels
  freight?: SimulationState['freight']
  accessRequests?: AccessRequest[]
  lastEvents: readonly SimulationEvent[]
  speed: number
  paused: boolean
  dynamicCameraEnabled: boolean
  onTemporaryPauseChange: (paused: boolean) => void
  recoveryFocus: Position | null
  cameraCommand?: CameraCommand | null
  dwarfCycleCommand?: DwarfCycleCommand | null
}

type CameraAction = CameraCommand

type SceneBridge = {
  camera: Camera
  size: Viewport
}

type HoverState = {
  pointer: PointerOffset
  elementSize: Viewport
  camera: CameraSnapshot
  viewport: Viewport
}

type ActiveGesture = {
  pointerId: number
  button: number
  pointerType: string
  down: PointerOffset
  dragged: boolean
  multiTouch: boolean
}

function DwarfPathOverlay({ dwarf }: { dwarf: DwarfState | null }) {
  const preview = useMemo(
    () => (dwarf ? buildDwarfPathPreview(dwarf) : null),
    [dwarf],
  )
  const dashes = useMemo(
    () => (preview ? buildPathDashSegments(preview.points) : []),
    [preview],
  )

  const dashGeometry = useMemo(() => {
    if (dashes.length === 0) return null
    const positions = new Float32Array(dashes.length * 4 * 3)
    const indices = new Uint32Array(dashes.length * 6)
    for (let index = 0; index < dashes.length; index += 1) {
      const dash = dashes[index]
      const cos = Math.cos(dash.angle)
      const sin = Math.sin(dash.angle)
      const halfL = dash.length / 2
      const lx = cos * halfL
      const ly = sin * halfL
      const wx = -sin * PATH_DASH_HALF_WIDTH
      const wy = cos * PATH_DASH_HALF_WIDTH

      const vBase = index * 4
      const pOffset = vBase * 3
      positions[pOffset] = dash.x - lx - wx
      positions[pOffset + 1] = dash.y - ly - wy
      positions[pOffset + 2] = 0

      positions[pOffset + 3] = dash.x + lx - wx
      positions[pOffset + 4] = dash.y + ly - wy
      positions[pOffset + 5] = 0

      positions[pOffset + 6] = dash.x + lx + wx
      positions[pOffset + 7] = dash.y + ly + wy
      positions[pOffset + 8] = 0

      positions[pOffset + 9] = dash.x - lx + wx
      positions[pOffset + 10] = dash.y - ly + wy
      positions[pOffset + 11] = 0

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
    geometry.setIndex(new BufferAttribute(indices, 1))
    geometry.computeBoundingSphere()
    return geometry
  }, [dashes])

  useEffect(() => () => dashGeometry?.dispose(), [dashGeometry])

  if (!preview || (!dashGeometry && !preview.target)) return null

  return (
    <group>
      {dashGeometry && (
        <mesh geometry={dashGeometry} position={[0, 0, 0.85]}>
          <meshBasicMaterial
            color={PATH_COLOR}
            transparent
            opacity={0.9}
            side={DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
      {preview.target && (
        <group
          position={[preview.target.x + 0.5, preview.target.y + 0.5, 0.86]}
        >
          <mesh position={[0, 0.455, 0]}>
            <planeGeometry args={[0.98, 0.07]} />
            <meshBasicMaterial color={PATH_COLOR} toneMapped={false} />
          </mesh>
          <mesh position={[0, -0.455, 0]}>
            <planeGeometry args={[0.98, 0.07]} />
            <meshBasicMaterial color={PATH_COLOR} toneMapped={false} />
          </mesh>
          <mesh position={[-0.455, 0, 0]}>
            <planeGeometry args={[0.07, 0.84]} />
            <meshBasicMaterial color={PATH_COLOR} toneMapped={false} />
          </mesh>
          <mesh position={[0.455, 0, 0]}>
            <planeGeometry args={[0.07, 0.84]} />
            <meshBasicMaterial color={PATH_COLOR} toneMapped={false} />
          </mesh>
        </group>
      )}
    </group>
  )
}

type WorldSceneProps = WorldCanvasProps & {
  cameraAction: CameraAction | null
  selectedDwarfId: string | null
  followSelectedDwarf: boolean
  overlays: MapOverlayState
  xrayEnabled: boolean
  biomeBands: readonly BiomeBandMarker[]
  biomeLabelRefs: RefObject<(HTMLDivElement | null)[]>
  sceneBridgeRef: RefObject<SceneBridge | null>
}

const WorldScene = memo(function WorldScene({
  world,
  dwarves,
  constructionOrders,
  upgrades,
  freight,
  accessRequests,
  lastEvents,
  speed,
  paused,
  dynamicCameraEnabled,
  onTemporaryPauseChange,
  recoveryFocus,
  cameraAction,
  selectedDwarfId,
  followSelectedDwarf,
  overlays,
  xrayEnabled,
  biomeBands,
  biomeLabelRefs,
  sceneBridgeRef,
}: WorldSceneProps) {
  const { camera, size, invalidate } = useThree()
  const controlsRef = useRef<OrbitControlsImpl>(null)
  const pauseController = useRef(createCameraPauseController())
  const followCamera = useRef(createFollowCamera())
  const temporaryPaused = useRef(false)
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const previousMapFit = useRef<number | null>(null)
  const minZoom = getMapFitZoom(world, size)
  const maxZoom = Math.max(minZoom, MAX_ZOOM)

  useLayoutEffect(() => {
    sceneBridgeRef.current = { camera, size }
  }, [camera, size, sceneBridgeRef])

  const selectedDwarf = useMemo(
    () =>
      selectedDwarfId
        ? (dwarves.find((dwarf) => dwarf.id === selectedDwarfId) ?? null)
        : null,
    [dwarves, selectedDwarfId],
  )
  const selectedDwarfPosX = selectedDwarf?.position.x ?? null
  const selectedDwarfPosY = selectedDwarf?.position.y ?? null

  useEffect(() => {
    return () => {
      sceneBridgeRef.current = null
      if (resumeTimer.current) clearTimeout(resumeTimer.current)
    }
  }, [sceneBridgeRef])

  // Demand rendering: request a frame whenever the rendered simulation changes.
  // Terrain texels are written imperatively rather than through JSX props,
  // so this is the reliable wake-up for mining and dwarf movement.
  useEffect(() => {
    if (world && dwarves) invalidate()
  }, [world, dwarves, invalidate])

  // Enabling the follow camera should start animating even while the
  // simulation is paused and no simulation update would otherwise arrive.
  useEffect(() => {
    if (dynamicCameraEnabled) invalidate()
  }, [dynamicCameraEnabled, invalidate])

  const flushManualDamping = () => {
    const controls = controlsRef.current
    if (!controls) return
    const damping = controls.enableDamping
    controls.enableDamping = false
    controls.update()
    controls.enableDamping = damping
  }

  const onFollowSelectionChange = useEffectEvent(
    (
      following: boolean,
      _dwarfId: string | null,
      _posX: number | null,
      _posY: number | null,
    ) => {
      if (following) flushManualDamping()
      invalidate()
    },
  )

  // Demand rendering: wake up only when selection, follow state, or the
  // selected dwarf's coordinates change.
  useEffect(() => {
    onFollowSelectionChange(
      followSelectedDwarf,
      selectedDwarfId,
      selectedDwarfPosX,
      selectedDwarfPosY,
    )
  }, [
    selectedDwarfId,
    followSelectedDwarf,
    selectedDwarfPosX,
    selectedDwarfPosY,
  ])

  const lastBiomeProjectionRef = useRef<{
    camX: number
    camY: number
    zoom: number
    width: number
    height: number
    bands: readonly BiomeBandMarker[]
  } | null>(null)

  const syncBiomeLabels = useCallback(
    (force = false) => {
      if (!overlays.biomes || biomeBands.length === 0) {
        lastBiomeProjectionRef.current = null
        return
      }
      const prev = lastBiomeProjectionRef.current
      if (
        !force &&
        prev &&
        prev.camX === camera.position.x &&
        prev.camY === camera.position.y &&
        prev.zoom === camera.zoom &&
        prev.width === size.width &&
        prev.height === size.height &&
        prev.bands === biomeBands
      ) {
        return
      }
      lastBiomeProjectionRef.current = {
        camX: camera.position.x,
        camY: camera.position.y,
        zoom: camera.zoom,
        width: size.width,
        height: size.height,
        bands: biomeBands,
      }
      const placements = projectBiomeLabels(
        biomeBands,
        {
          position: { x: camera.position.x, y: camera.position.y },
          zoom: camera.zoom,
        },
        size,
        world,
      )
      for (let index = 0; index < placements.length; index += 1) {
        const node = biomeLabelRefs.current[index]
        if (!node) continue
        const placement = placements[index]
        node.style.transform = `translate(${placement.x.toFixed(1)}px, ${placement.y.toFixed(1)}px) translate(-50%, -50%)`
        node.style.opacity = placement.visible ? '1' : '0'
      }
    },
    [overlays.biomes, biomeBands, biomeLabelRefs, camera, size, world],
  )

  useLayoutEffect(() => {
    syncBiomeLabels(true)
  }, [syncBiomeLabels])

  const reportPause = (isPaused: boolean) => {
    if (temporaryPaused.current === isPaused) return
    temporaryPaused.current = isPaused
    onTemporaryPauseChange(isPaused)
  }

  useFrame((_, delta) => {
    const now = performance.now()
    const cameraPaused = pauseController.current.isPaused(now)
    reportPause(cameraPaused)

    if (followSelectedDwarf && selectedDwarf) {
      const clampedTarget = clampCameraCenter(
        {
          x: selectedDwarf.position.x + 0.5,
          y: selectedDwarf.position.y + 0.5,
        },
        camera.zoom,
        size,
        world,
      )
      const targetX = clampedTarget.x - world.width / 2
      const targetY = clampedTarget.y - world.height / 2
      camera.position.x = dampCameraValue(camera.position.x, targetX, delta, 6)
      camera.position.y = dampCameraValue(camera.position.y, targetY, delta, 6)
      clampManualView()
      camera.updateProjectionMatrix()

      if (
        !hasCameraSettled(
          camera.position,
          camera.zoom,
          { x: targetX, y: targetY },
          camera.zoom,
        )
      ) {
        invalidate()
      }
      syncBiomeLabels()
      return
    }

    if (!isDynamicCameraActive(dynamicCameraEnabled, cameraPaused)) {
      syncBiomeLabels()
      return
    }

    const target = followCamera.current.update(world, dwarves, size, now)
    const targetX = target.center.x - world.width / 2
    const targetY = target.center.y - world.height / 2
    camera.position.x = dampCameraValue(camera.position.x, targetX, delta, 2.2)
    camera.position.y = dampCameraValue(camera.position.y, targetY, delta, 2.2)
    const zoomRate = target.zoom < camera.zoom ? 5.5 : 2.2
    camera.zoom = dampCameraValue(camera.zoom, target.zoom, delta, zoomRate)
    clampManualView()
    camera.updateProjectionMatrix()

    // Keep requesting frames until the camera settles, otherwise demand
    // rendering would freeze the follow animation mid-flight.
    if (
      followCamera.current.switching ||
      !hasCameraSettled(
        camera.position,
        camera.zoom,
        { x: targetX, y: targetY },
        target.zoom,
      )
    ) {
      invalidate()
    }
    syncBiomeLabels()
  })

  // Manual pan and zoom must not reveal empty space beyond the world. The
  // scene is offset by half the world size, so convert to world coordinates,
  // clamp, and convert back.
  const clampManualView = () => {
    const clamped = clampCameraCenter(
      {
        x: camera.position.x + world.width / 2,
        y: camera.position.y + world.height / 2,
      },
      camera.zoom,
      size,
      world,
    )
    camera.position.x = clamped.x - world.width / 2
    camera.position.y = clamped.y - world.height / 2
    if (controlsRef.current) {
      syncCameraControlTarget(controlsRef.current.target, camera.position)
    }
  }

  const fitResizedView = useEffectEvent(
    (viewport: Viewport, width: number, height: number) => {
      const fit = getMapFitZoom({ width, height }, viewport)
      const wasFitted =
        previousMapFit.current !== null &&
        Math.abs(camera.zoom - previousMapFit.current) < 0.01
      previousMapFit.current = fit
      camera.zoom = wasFitted ? fit : Math.max(camera.zoom, fit)
      clampManualView()
      camera.updateProjectionMatrix()
      invalidate()
    },
  )

  useEffect(() => {
    fitResizedView(size, world.width, world.height)
  }, [size, world.width, world.height])

  const registerManualStart = () => {
    followCamera.current.reset()
    pauseController.current.onDragStart(performance.now())
    reportPause(true)
    if (resumeTimer.current) clearTimeout(resumeTimer.current)
  }

  const registerManualEnd = () => {
    pauseController.current.onDragEnd(performance.now())
    reportPause(true)
    // Demand rendering stops once input stops, so wake the loop when the
    // manual-pause window expires to let the camera resume following.
    if (resumeTimer.current) clearTimeout(resumeTimer.current)
    resumeTimer.current = setTimeout(() => invalidate(), CAMERA_PAUSE_MS + 32)
  }

  const focusRecovery = useEffectEvent((position: Position) => {
    flushManualDamping()
    camera.position.x = position.x + 0.5 - world.width / 2
    camera.position.y = position.y + 0.5 - world.height / 2
    camera.zoom = Math.max(camera.zoom, RECOVERY_FOCUS_ZOOM)
    camera.updateProjectionMatrix()
    clampManualView()
    registerManualEnd()
    invalidate()
  })

  useEffect(() => {
    if (recoveryFocus) focusRecovery(recoveryFocus)
  }, [recoveryFocus])

  const applyCameraAction = useEffectEvent((action: CameraAction) => {
    if (action.kind === 'recenter') {
      if (resumeTimer.current) clearTimeout(resumeTimer.current)
      pauseController.current.resume()
      reportPause(false)
      flushManualDamping()
      followCamera.current.reset()
      const target = followCamera.current.update(
        world,
        dwarves,
        size,
        performance.now(),
      )
      camera.position.x = target.center.x - world.width / 2
      camera.position.y = target.center.y - world.height / 2
      camera.zoom = target.zoom
      clampManualView()
      camera.updateProjectionMatrix()
      invalidate()
      return
    }

    flushManualDamping()
    followCamera.current.reset()
    if (action.kind === 'fit') {
      camera.position.x = 0
      camera.position.y = 0
      camera.zoom = minZoom
    } else {
      camera.zoom = stepCameraZoom(
        camera.zoom,
        action.kind === 'zoom-in' ? 'in' : 'out',
        minZoom,
        maxZoom,
      )
    }
    clampManualView()
    camera.updateProjectionMatrix()
    registerManualEnd()
    invalidate()
  })

  useEffect(() => {
    if (cameraAction) applyCameraAction(cameraAction)
  }, [cameraAction])

  const handleControlsChange = () => {
    clampManualView()
    syncBiomeLabels()
  }

  return (
    <>
      <group position={[-world.width / 2, -world.height / 2, 0]}>
        <TerrainLayer world={world} />
        <LightingLayer
          world={world}
          dwarves={dwarves}
          prospectingLevel={upgrades.prospecting}
          xrayEnabled={xrayEnabled}
        />
        <MiningLayer world={world} dwarves={dwarves} upgrades={upgrades} />
        <BuildingLayer world={world} constructionOrders={constructionOrders} />
        <OverlayLayer
          world={world}
          dwarves={dwarves}
          freight={freight}
          accessRequests={accessRequests}
          selectedDwarfId={selectedDwarfId}
          overlays={overlays}
          biomeBands={biomeBands}
        />
        <DwarfPathOverlay dwarf={selectedDwarf} />
        <DwarfLayer
          dwarves={dwarves}
          upgrades={upgrades}
          speed={speed}
          paused={paused}
          selectedDwarfId={selectedDwarfId}
        />
        <FxLayer
          events={lastEvents}
          worldSeed={world.seed}
          worldRunNumber={world.runNumber}
          paused={paused}
        />
      </group>
      <OrbitControls
        ref={controlsRef}
        enableRotate={false}
        enablePan
        // Rotation is disabled, so give the primary button and a single
        // finger the pan gesture instead of the default (unused) rotate.
        mouseButtons={{
          LEFT: MOUSE.PAN,
          MIDDLE: MOUSE.DOLLY,
          RIGHT: MOUSE.PAN,
        }}
        touches={{ ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN }}
        minZoom={minZoom}
        maxZoom={maxZoom}
        onChange={handleControlsChange}
        onStart={registerManualStart}
        onEnd={registerManualEnd}
        screenSpacePanning
        zoomToCursor
      />
    </>
  )
})

function HoverTooltip({
  inspection,
  hoverState,
}: {
  inspection: WorldInspection
  hoverState: HoverState
}) {
  const placement = getTooltipPlacement(
    hoverState.pointer,
    hoverState.elementSize,
  )
  const flipClass = `${placement.flipX ? ' is-flip-x' : ''}${
    placement.flipY ? ' is-flip-y' : ''
  }`

  return (
    <div
      className={`world-hover-tooltip${flipClass}`}
      style={{ left: `${placement.x}px`, top: `${placement.y}px` }}
      aria-hidden="true"
    >
      {inspection.kind === 'dwarf' && (
        <>
          <div className="tooltip-header">
            <span
              className="tooltip-swatch"
              style={{
                backgroundColor:
                  DWARF_COLORS[(inspection.ordinal - 1) % DWARF_COLORS.length],
              }}
            />
            <strong>{inspection.name}</strong>
            <span className="tooltip-coords">
              ({inspection.cell.x}, {inspection.cell.y})
            </span>
          </div>
          <p className="tooltip-line">
            {inspection.taskLabel} · {inspection.purposeLabel}
          </p>
          <p className="tooltip-line">
            Carrying: {inspection.carryingLabel} · Click to inspect
          </p>
        </>
      )}
      {inspection.kind === 'building' && (
        <>
          <div className="tooltip-header">
            <strong>{inspection.label}</strong>
            <span className="tooltip-coords">
              ({inspection.cell.x}, {inspection.cell.y})
            </span>
          </div>
          <p className="tooltip-line">{inspection.constructionLabel}</p>
          {inspection.storage && (
            <>
              <p className="tooltip-line">
                Storage: {inspection.storage.used}/{inspection.storage.capacity}{' '}
                ({inspection.storage.fillPercent}
                %)
              </p>
              <p className="tooltip-line">
                {inspection.storage.topMaterials.length > 0
                  ? inspection.storage.topMaterials
                      .map((entry) => `${entry.label} ×${entry.count}`)
                      .join(' · ')
                  : 'Empty'}
              </p>
            </>
          )}
        </>
      )}
      {inspection.kind === 'terrain' && (
        <>
          <div className="tooltip-header">
            <span
              className="tooltip-swatch"
              style={{ backgroundColor: inspection.blockColor }}
            />
            <strong>{inspection.blockLabel}</strong>
            <span className="tooltip-coords">
              ({inspection.cell.x}, {inspection.cell.y})
            </span>
          </div>
          <p className="tooltip-line">
            {inspection.biomeLabel} · {inspection.depthLabel}
          </p>
          {inspection.digProgressPercent !== null && (
            <p className="tooltip-line tooltip-accent">
              Digging: {inspection.digProgressPercent}%
            </p>
          )}
        </>
      )}
    </div>
  )
}

function DwarfCard({
  dwarf,
  ordinal,
  world,
  following,
  onToggleFollow,
  onClose,
}: {
  dwarf: DwarfState
  ordinal: number
  world: World
  following: boolean
  onToggleFollow: () => void
  onClose: () => void
}) {
  const details = inspectDwarf(dwarf, ordinal, world)
  const color = DWARF_COLORS[(ordinal - 1) % DWARF_COLORS.length]

  return (
    <aside className="dwarf-card" aria-label={`${details.name} inspection`}>
      <div className="dwarf-card-header">
        <div className="dwarf-card-title">
          <span
            className="tooltip-swatch"
            style={{ backgroundColor: color }}
            aria-hidden="true"
          />
          <strong>{details.name}</strong>
          <span className="dwarf-card-coords">
            ({details.cell.x}, {details.cell.y})
          </span>
        </div>
        <div className="dwarf-card-actions">
          <button
            type="button"
            className={
              following ? 'dwarf-card-btn is-active' : 'dwarf-card-btn'
            }
            onClick={onToggleFollow}
            aria-pressed={following}
          >
            {following ? 'Unfollow' : 'Follow'}
          </button>
          <button
            type="button"
            className="dwarf-card-close"
            onClick={onClose}
            aria-label="Close dwarf inspection"
            title="Close"
          >
            ×
          </button>
        </div>
      </div>
      <dl className="dwarf-card-details">
        <div>
          <dt>Task</dt>
          <dd>{details.taskLabel}</dd>
        </div>
        <div>
          <dt>Purpose</dt>
          <dd>{details.purposeLabel}</dd>
        </div>
        <div>
          <dt>Carrying</dt>
          <dd className="dwarf-card-carrying">
            {details.carryingColor && (
              <span
                className="tooltip-swatch"
                style={{ backgroundColor: details.carryingColor }}
                aria-hidden="true"
              />
            )}
            <span>{details.carryingLabel}</span>
          </dd>
        </div>
        {details.pathSteps > 0 && (
          <div>
            <dt>Path</dt>
            <dd>
              {details.pathSteps} {details.pathSteps === 1 ? 'step' : 'steps'}
            </dd>
          </div>
        )}
        {details.movementLabel !== 'grounded' && (
          <div>
            <dt>Movement</dt>
            <dd>{details.movementLabel}</dd>
          </div>
        )}
      </dl>
    </aside>
  )
}

export default function WorldCanvas(props: WorldCanvasProps) {
  const {
    world,
    dwarves,
    constructionOrders,
    upgrades,
    recoveryFocus,
    cameraCommand,
    dwarfCycleCommand,
  } = props
  const [cameraAction, setCameraAction] = useState<CameraAction | null>(null)
  const [selectedDwarfId, setSelectedDwarfId] = useState<string | null>(null)
  const [followSelectedDwarf, setFollowSelectedDwarf] = useState(false)
  const [overlays, setOverlays] =
    useState<MapOverlayState>(DEFAULT_MAP_OVERLAYS)
  const [xrayEnabled, setXrayEnabled] = useState(false)
  const [hoverState, setHoverState] = useState<HoverState | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  const sceneBridgeRef = useRef<SceneBridge | null>(null)
  const biomeLabelRefs = useRef<(HTMLDivElement | null)[]>([])
  const activePointersRef = useRef<Map<number, PointerOffset>>(new Map())
  const gestureRef = useRef<ActiveGesture | null>(null)
  const wheelRafRef = useRef<number | null>(null)

  const runKey = `${world.seed}:${world.runNumber}`
  const previousRunKey = useRef(runKey)

  useEffect(() => {
    if (previousRunKey.current !== runKey) {
      previousRunKey.current = runKey
      setSelectedDwarfId(null)
      setFollowSelectedDwarf(false)
      setHoverState(null)
      return
    }
    if (
      selectedDwarfId &&
      !dwarves.some((dwarf) => dwarf.id === selectedDwarfId)
    ) {
      setSelectedDwarfId(null)
      setFollowSelectedDwarf(false)
    }
  }, [runKey, dwarves, selectedDwarfId])

  useEffect(() => {
    if (recoveryFocus) {
      setFollowSelectedDwarf(false)
    }
  }, [recoveryFocus])

  useEffect(() => {
    const resetOnWindowRelease = (event: PointerEvent) => {
      if (
        activePointersRef.current.delete(event.pointerId) &&
        activePointersRef.current.size === 0
      ) {
        gestureRef.current = null
        setIsDragging(false)
      }
    }
    const resetAll = () => {
      if (activePointersRef.current.size > 0) {
        activePointersRef.current.clear()
        gestureRef.current = null
        setIsDragging(false)
      }
      setHoverState(null)
    }
    window.addEventListener('pointerup', resetOnWindowRelease)
    window.addEventListener('pointercancel', resetOnWindowRelease)
    window.addEventListener('blur', resetAll)
    return () => {
      window.removeEventListener('pointerup', resetOnWindowRelease)
      window.removeEventListener('pointercancel', resetOnWindowRelease)
      window.removeEventListener('blur', resetAll)
      if (wheelRafRef.current !== null) {
        cancelAnimationFrame(wheelRafRef.current)
      }
    }
  }, [])

  const toggleOverlay = (lens: MapOverlayLens) => {
    setOverlays((prev) => ({ ...prev, [lens]: !prev[lens] }))
  }

  const biomeBands = useMemo(
    () => (overlays.biomes ? buildBiomeBands(world) : []),
    [overlays.biomes, world],
  )

  const dispatchCameraAction = (kind: CameraAction['kind']) => {
    if (kind === 'fit' || kind === 'recenter') {
      setFollowSelectedDwarf(false)
    }
    setCameraAction((prev) => ({ id: (prev?.id ?? 0) + 1, kind }))
  }

  const lastCameraCommandId = useRef<number | null>(null)
  const onCameraCommand = useEffectEvent((kind: CameraAction['kind']) => {
    dispatchCameraAction(kind)
  })

  useEffect(() => {
    if (!cameraCommand || cameraCommand.id === lastCameraCommandId.current) {
      return
    }
    lastCameraCommandId.current = cameraCommand.id
    onCameraCommand(cameraCommand.kind)
  }, [cameraCommand])

  const lastDwarfCycleId = useRef<number | null>(null)
  const onDwarfCycleCommand = useEffectEvent(
    (direction: DwarfCycleDirection) => {
      const nextDwarfId = cycleDwarfSelection(
        dwarves,
        selectedDwarfId,
        direction,
      )
      if (!nextDwarfId) return
      setSelectedDwarfId(nextDwarfId)
    },
  )

  useEffect(() => {
    if (
      !dwarfCycleCommand ||
      dwarfCycleCommand.id === lastDwarfCycleId.current
    ) {
      return
    }
    lastDwarfCycleId.current = dwarfCycleCommand.id
    onDwarfCycleCommand(dwarfCycleCommand.direction)
  }, [dwarfCycleCommand])

  const pointerOffsetFromEvent = (
    event: { clientX: number; clientY: number },
    element: HTMLElement,
  ): { pointer: PointerOffset; elementSize: Viewport } | null => {
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      pointer: { x: event.clientX - rect.left, y: event.clientY - rect.top },
      elementSize: { width: rect.width, height: rect.height },
    }
  }

  const readCameraSnapshot = (): {
    camera: CameraSnapshot
    viewport: Viewport
  } | null => {
    const bridge = sceneBridgeRef.current
    if (!bridge) return null
    return {
      camera: {
        position: {
          x: bridge.camera.position.x,
          y: bridge.camera.position.y,
        },
        zoom: bridge.camera.zoom,
      },
      viewport: { width: bridge.size.width, height: bridge.size.height },
    }
  }

  const clearGestureState = () => {
    activePointersRef.current.clear()
    gestureRef.current = null
    setIsDragging(false)
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const measured = pointerOffsetFromEvent(event, event.currentTarget)
    if (!measured) return

    activePointersRef.current.set(event.pointerId, measured.pointer)
    if (activePointersRef.current.size > 1) {
      if (gestureRef.current) {
        gestureRef.current.multiTouch = true
        gestureRef.current.dragged = true
      }
      setIsDragging(true)
      setHoverState(null)
      setFollowSelectedDwarf(false)
      return
    }

    if (event.pointerType === 'touch') {
      setHoverState(null)
    }

    gestureRef.current = {
      pointerId: event.pointerId,
      button: event.button,
      pointerType: event.pointerType,
      down: measured.pointer,
      dragged: false,
      multiTouch: false,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      event.pointerType === 'mouse' &&
      event.buttons === 0 &&
      activePointersRef.current.size > 0
    ) {
      clearGestureState()
    }

    const measured = pointerOffsetFromEvent(event, event.currentTarget)
    if (!measured) return

    if (activePointersRef.current.has(event.pointerId)) {
      activePointersRef.current.set(event.pointerId, measured.pointer)
    }

    const gesture = gestureRef.current
    if (gesture && gesture.pointerId === event.pointerId) {
      if (!gesture.dragged && !isPointerClick(gesture.down, measured.pointer)) {
        gesture.dragged = true
        setIsDragging(true)
        setHoverState(null)
        setFollowSelectedDwarf(false)
      }
      if (gesture.dragged) return
    }

    if (activePointersRef.current.size > 0 || event.pointerType === 'touch') {
      return
    }

    const { pointer, elementSize } = measured
    if (
      pointer.x < 0 ||
      pointer.x > elementSize.width ||
      pointer.y < 0 ||
      pointer.y > elementSize.height
    ) {
      setHoverState(null)
      return
    }

    const snapshot = readCameraSnapshot()
    if (!snapshot) return
    setHoverState({
      pointer,
      elementSize,
      camera: snapshot.camera,
      viewport: snapshot.viewport,
    })
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId)
    const gesture = gestureRef.current
    if (activePointersRef.current.size === 0) {
      gestureRef.current = null
      setIsDragging(false)
    }

    if (!gesture || gesture.pointerId !== event.pointerId) return
    const isPrimaryClick =
      !gesture.dragged &&
      !gesture.multiTouch &&
      (gesture.pointerType !== 'mouse' || gesture.button === 0)
    if (!isPrimaryClick) return

    const measured = pointerOffsetFromEvent(event, event.currentTarget)
    const snapshot = readCameraSnapshot()
    if (!measured || !snapshot) return
    if (!isPointerClick(gesture.down, measured.pointer)) return

    const worldPoint = screenToWorldPoint(
      measured.pointer,
      snapshot.camera,
      snapshot.viewport,
      world,
      measured.elementSize,
    )
    if (!worldPoint) return

    const hit = inspectWorldAt(
      worldPoint,
      world,
      dwarves,
      constructionOrders,
      upgrades.toolPower,
    )
    if (hit?.kind === 'dwarf') {
      if (hit.dwarf.id !== selectedDwarfId) {
        setSelectedDwarfId(hit.dwarf.id)
        setFollowSelectedDwarf(false)
      }
    } else {
      setSelectedDwarfId(null)
      setFollowSelectedDwarf(false)
    }
  }

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId)
    if (activePointersRef.current.size === 0) {
      clearGestureState()
    }
    setHoverState(null)
  }

  const handlePointerLeave = () => {
    if (activePointersRef.current.size === 0) {
      setHoverState(null)
    }
  }

  const handleWheel = () => {
    if (wheelRafRef.current !== null) {
      cancelAnimationFrame(wheelRafRef.current)
    }
    wheelRafRef.current = requestAnimationFrame(() => {
      wheelRafRef.current = null
      const snapshot = readCameraSnapshot()
      if (!snapshot) return
      setHoverState((prev) =>
        prev
          ? {
              ...prev,
              camera: snapshot.camera,
              viewport: snapshot.viewport,
            }
          : null,
      )
    })
  }

  const hoverInspection = useMemo(() => {
    if (!hoverState || isDragging) return null
    const worldPoint = screenToWorldPoint(
      hoverState.pointer,
      hoverState.camera,
      hoverState.viewport,
      world,
      hoverState.elementSize,
    )
    if (!worldPoint) return null
    return inspectWorldAt(
      worldPoint,
      world,
      dwarves,
      constructionOrders,
      upgrades.toolPower,
    )
  }, [
    hoverState,
    isDragging,
    world,
    dwarves,
    constructionOrders,
    upgrades.toolPower,
  ])

  const selectedDwarfIndex = selectedDwarfId
    ? dwarves.findIndex((dwarf) => dwarf.id === selectedDwarfId)
    : -1
  const selectedDwarf =
    selectedDwarfIndex >= 0 ? dwarves[selectedDwarfIndex] : null

  const canvasClassName =
    hoverInspection?.kind === 'dwarf' && !isDragging
      ? 'world-canvas is-hovering-dwarf'
      : 'world-canvas'

  return (
    <>
      <div
        className="camera-controls"
        role="toolbar"
        aria-label="Terrain camera controls"
      >
        <button
          type="button"
          className="camera-control-btn"
          onClick={() => dispatchCameraAction('zoom-out')}
          aria-label="Zoom out"
          title="Zoom out"
        >
          −
        </button>
        <button
          type="button"
          className="camera-control-btn"
          onClick={() => dispatchCameraAction('zoom-in')}
          aria-label="Zoom in"
          title="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          className="camera-control-btn"
          onClick={() => dispatchCameraAction('fit')}
          aria-label="Fit world"
          title="Fit entire world in view"
        >
          Fit
        </button>
        <button
          type="button"
          className="camera-control-btn camera-recenter"
          onClick={() => dispatchCameraAction('recenter')}
          title="Center on colony activity"
        >
          Recenter
        </button>
        <span className="camera-controls-divider" aria-hidden="true" />
        <div className="camera-lens-group">
          <button
            type="button"
            className={
              overlays.routes
                ? 'camera-control-btn is-active'
                : 'camera-control-btn'
            }
            onClick={() => toggleOverlay('routes')}
            aria-pressed={overlays.routes}
            title="Toggle dwarf route and target overlay"
          >
            Routes
          </button>
          <button
            type="button"
            className={
              overlays.logistics
                ? 'camera-control-btn is-active'
                : 'camera-control-btn'
            }
            onClick={() => toggleOverlay('logistics')}
            aria-pressed={overlays.logistics}
            title="Toggle freight route, depot/outpost coverage, and access requests"
          >
            Logistics
          </button>
          <button
            type="button"
            className={
              overlays.biomes
                ? 'camera-control-btn is-active'
                : 'camera-control-btn'
            }
            onClick={() => toggleOverlay('biomes')}
            aria-pressed={overlays.biomes}
            title="Toggle biome band markers"
          >
            Biomes
          </button>
          <button
            type="button"
            className={
              xrayEnabled
                ? 'camera-control-btn is-active'
                : 'camera-control-btn'
            }
            onClick={() => setXrayEnabled((prev) => !prev)}
            aria-pressed={xrayEnabled}
            title="Toggle X-Ray full-brightness view"
          >
            X-Ray
          </button>
        </div>
      </div>
      {overlays.biomes && biomeBands.length > 0 && (
        <div className="biome-overlay-labels" aria-hidden="true">
          {biomeBands.map((band, index) => (
            <div
              key={band.biomeId}
              ref={(node) => {
                biomeLabelRefs.current[index] = node
              }}
              className="biome-label"
              style={{ opacity: 0 }}
            >
              <span
                className="biome-label-swatch"
                style={{ backgroundColor: band.accent }}
              />
              <span>{band.label}</span>
            </div>
          ))}
        </div>
      )}
      <p className="terrain-nav-hint">Drag to pan · Scroll or pinch to zoom</p>
      {hoverInspection && hoverState && !isDragging && (
        <HoverTooltip inspection={hoverInspection} hoverState={hoverState} />
      )}
      {selectedDwarf && (
        <DwarfCard
          dwarf={selectedDwarf}
          ordinal={selectedDwarfIndex + 1}
          world={world}
          following={followSelectedDwarf}
          onToggleFollow={() => setFollowSelectedDwarf((prev) => !prev)}
          onClose={() => {
            setSelectedDwarfId(null)
            setFollowSelectedDwarf(false)
          }}
        />
      )}
      <div
        className={canvasClassName}
        role="img"
        aria-label="Side-on pixel terrain simulation"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
        onWheel={handleWheel}
      >
        <Canvas
          orthographic
          camera={{ position: [0, 0, 100], zoom: 9 }}
          // `flat` disables tone mapping, so `BLOCK_COLORS` values reach the
          // screen unchanged and the HUD swatches match the map exactly.
          flat
          dpr={[1, 1.5]}
          frameloop="demand"
          gl={{ antialias: false }}
          onCreated={({ gl }) => gl.setClearColor('#161916')}
        >
          <WorldScene
            {...props}
            cameraAction={cameraAction}
            selectedDwarfId={selectedDwarfId}
            followSelectedDwarf={followSelectedDwarf}
            overlays={overlays}
            xrayEnabled={xrayEnabled}
            biomeBands={biomeBands}
            biomeLabelRefs={biomeLabelRefs}
            sceneBridgeRef={sceneBridgeRef}
          />
        </Canvas>
      </div>
    </>
  )
}
