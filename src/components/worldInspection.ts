import { getBlock } from '../game/blocks'
import {
  BIOME_DEFINITIONS,
  BLOCK_COLORS,
  BLOCK_LABELS,
  MINEABLE_BLOCKS,
} from '../game/content'
import type {
  BiomeId,
  BlockType,
  BuildingConstruction,
  BuildingState,
  BuildingType,
  ConstructionOrder,
  DwarfState,
  MineableBlockType,
  Position,
  World,
} from '../game/types'
import { constructionProgress } from './buildingScaffold'
import type { Viewport } from './cameraTracking'
import { digProgressRatio } from './miningFeedback'

export const DWARF_HIT_RADIUS = 0.9
export const CLICK_DRAG_THRESHOLD_PX = 6

export const BUILDING_LABELS: Record<BuildingType, string> = {
  stockpile: 'Stockpile',
  outpost: 'Outpost',
  depot: 'Depot',
  bridge: 'Bridge',
  ladder: 'Ladder',
}

export type CameraSnapshot = {
  position: Position
  zoom: number
}

export type PointerOffset = {
  x: number
  y: number
}

export type StoredMaterialSummary = {
  block: MineableBlockType
  label: string
  color: string
  count: number
}

export type DwarfInspection = {
  kind: 'dwarf'
  dwarf: DwarfState
  ordinal: number
  name: string
  cell: Position
  taskLabel: string
  purposeLabel: string
  movementLabel: string
  carryingLabel: string
  carryingColor: string | null
  carryingCount: number
  pathSteps: number
}

export type BuildingInspection = {
  kind: 'building'
  building: BuildingState
  label: string
  cell: Position
  construction: BuildingConstruction
  constructionLabel: string
  constructionProgressPercent: number | null
  storage: {
    used: number
    capacity: number
    fillPercent: number
    topMaterials: StoredMaterialSummary[]
  } | null
}

export type TerrainInspection = {
  kind: 'terrain'
  cell: Position
  block: BlockType
  blockLabel: string
  blockColor: string
  biomeId: BiomeId
  biomeLabel: string
  depth: number
  depthLabel: string
  digProgressPercent: number | null
}

export type WorldInspection =
  | DwarfInspection
  | BuildingInspection
  | TerrainInspection

export type PathPreview = {
  points: Position[]
  target: Position | null
}

export type PathDashSegment = {
  x: number
  y: number
  angle: number
  length: number
}

export type TooltipPlacement = {
  x: number
  y: number
  flipX: boolean
  flipY: boolean
}

function isFinitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

/**
 * Converts a canvas-local pointer offset (CSS pixels from the canvas top-left
 * corner) into continuous world coordinates `(0..width, 0..height)`.
 *
 * Both `pointer` and R3F's orthographic `viewport` (`useThree().size`) are in
 * CSS pixels, so this conversion is invariant to device pixel ratio (`dpr`).
 */
export function screenToWorldPoint(
  pointer: PointerOffset,
  camera: CameraSnapshot,
  viewport: Viewport,
  worldSize: Pick<World, 'width' | 'height'>,
  elementSize: Viewport = viewport,
): Position | null {
  if (
    !Number.isFinite(pointer.x) ||
    !Number.isFinite(pointer.y) ||
    !Number.isFinite(camera.position.x) ||
    !Number.isFinite(camera.position.y) ||
    !isFinitePositive(camera.zoom) ||
    !isFinitePositive(viewport.width) ||
    !isFinitePositive(viewport.height) ||
    !isFinitePositive(elementSize.width) ||
    !isFinitePositive(elementSize.height)
  ) {
    return null
  }

  const ndcX = (pointer.x / elementSize.width) * 2 - 1
  const ndcY = 1 - (pointer.y / elementSize.height) * 2
  const sceneX = camera.position.x + (ndcX * viewport.width) / (2 * camera.zoom)
  const sceneY =
    camera.position.y + (ndcY * viewport.height) / (2 * camera.zoom)

  return {
    x: sceneX + worldSize.width / 2,
    y: sceneY + worldSize.height / 2,
  }
}

/**
 * Maps a continuous world coordinate to an integer cell `(x, y)`, or `null`
 * when outside `[0, width) × [0, height)`.
 */
export function worldPointToCell(
  point: Position,
  worldSize: Pick<World, 'width' | 'height'>,
): Position | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
  const x = Math.floor(point.x)
  const y = Math.floor(point.y)
  if (x < 0 || x >= worldSize.width || y < 0 || y >= worldSize.height) {
    return null
  }
  return { x, y }
}

/** Distinguishes a tap/click from a pan drag using a CSS-pixel threshold. */
export function isPointerClick(
  down: PointerOffset,
  up: PointerOffset,
  thresholdPx = CLICK_DRAG_THRESHOLD_PX,
): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) < thresholdPx
}

/** Keeps the hover tooltip inside the `.world-stage` bounds near the pointer. */
export function getTooltipPlacement(
  pointer: PointerOffset,
  stageSize: Viewport,
  margin = { x: 14, y: 14, flipWidth: 230, flipHeight: 115 },
): TooltipPlacement {
  const flipX = pointer.x + margin.x + margin.flipWidth > stageSize.width
  const flipY = pointer.y + margin.y + margin.flipHeight > stageSize.height
  return {
    x: Math.max(8, Math.min(stageSize.width - 8, pointer.x)),
    y: Math.max(8, Math.min(stageSize.height - 8, pointer.y)),
    flipX,
    flipY,
  }
}

export function resolveDwarfAt(
  worldPoint: Position,
  dwarves: readonly DwarfState[],
  radius = DWARF_HIT_RADIUS,
): { dwarf: DwarfState; ordinal: number; distance: number } | null {
  let closest: { dwarf: DwarfState; ordinal: number; distance: number } | null =
    null
  for (let index = 0; index < dwarves.length; index += 1) {
    const dwarf = dwarves[index]
    const distance = Math.hypot(
      worldPoint.x - (dwarf.position.x + 0.5),
      worldPoint.y - (dwarf.position.y + 0.5),
    )
    if (distance <= radius && (!closest || distance < closest.distance)) {
      closest = { dwarf, ordinal: index + 1, distance }
    }
  }
  return closest
}

export function resolveBuildingAt(
  cell: Position,
  buildings: readonly BuildingState[],
): BuildingState | null {
  let fallback: BuildingState | null = null
  for (const building of buildings) {
    const withinX =
      cell.x >= building.position.x &&
      cell.x < building.position.x + building.width
    const withinY =
      cell.y >= building.position.y &&
      cell.y < building.position.y + building.height
    if (!withinX || !withinY) continue
    if (building.type !== 'ladder' && building.construction === 'completed') {
      return building
    }
    fallback ??= building
  }
  return fallback
}

export function formatDwarfTask(
  dwarf: Pick<DwarfState, 'task' | 'carrying'>,
  world?: Pick<World, 'cells' | 'width' | 'height' | 'buildings'>,
): string {
  const { task } = dwarf
  switch (task.kind) {
    case 'idle':
      return 'Idle'
    case 'dig': {
      const targetBlock =
        task.block ??
        (world && task.target
          ? getBlock(world, task.target.x, task.target.y)
          : undefined)
      return targetBlock && targetBlock !== 'air'
        ? `Digging ${BLOCK_LABELS[targetBlock]}`
        : 'Digging'
    }
    case 'haul':
      return dwarf.carrying
        ? `Hauling ${BLOCK_LABELS[dwarf.carrying]}`
        : 'Hauling'
    case 'build': {
      const building =
        world && task.buildingId
          ? world.buildings.find((entry) => entry.id === task.buildingId)
          : undefined
      if (building) {
        return building.construction === 'completed'
          ? `Upgrading ${BUILDING_LABELS[building.type]}`
          : `Building ${BUILDING_LABELS[building.type]}`
      }
      return 'Building'
    }
    case 'anchor':
      return 'Anchoring ladder'
  }
}

export function formatDwarfPurpose(
  dwarf: Pick<DwarfState, 'task' | 'movement'>,
): string {
  if (dwarf.movement === 'stranded') return 'recovery (stranded)'
  if (dwarf.task.purpose === 'recovery') {
    if (dwarf.task.recoveryReason === 'storage-route') {
      return 'recovery (storage route)'
    }
    if (dwarf.task.recoveryReason === 'stranded') {
      return 'recovery (stranded)'
    }
    return 'recovery'
  }
  if (dwarf.task.purpose === 'access') return 'access'
  return 'ordinary'
}

export function formatDepthLabel(depth: number): string {
  if (depth > 0) return `Depth ${depth}`
  if (depth === 0) return 'Surface'
  return `Sky (+${Math.abs(depth)})`
}

export function inspectDwarf(
  dwarf: DwarfState,
  ordinal: number,
  world?: Pick<World, 'cells' | 'width' | 'height' | 'buildings'>,
): DwarfInspection {
  const carryingCount = dwarf.carrying ? (dwarf.carryingCount ?? 1) : 0
  return {
    kind: 'dwarf',
    dwarf,
    ordinal,
    name: `Dwarf ${ordinal}`,
    cell: { x: dwarf.position.x, y: dwarf.position.y },
    taskLabel: formatDwarfTask(dwarf, world),
    purposeLabel: formatDwarfPurpose(dwarf),
    movementLabel: dwarf.movement,
    carryingLabel: dwarf.carrying
      ? `${BLOCK_LABELS[dwarf.carrying]} ×${carryingCount}`
      : 'Empty',
    carryingColor: dwarf.carrying ? BLOCK_COLORS[dwarf.carrying] : null,
    carryingCount,
    pathSteps: dwarf.task.path.length,
  }
}

export function inspectBuilding(
  building: BuildingState,
  constructionOrders: readonly ConstructionOrder[],
  topLimit = 3,
): BuildingInspection {
  const baseLabel = BUILDING_LABELS[building.type]
  const label =
    building.level > 1 ? `${baseLabel} Lv.${building.level}` : baseLabel

  const activeOrder = constructionOrders.find(
    (order) => order.buildingId === building.id,
  )
  const orderPercent = activeOrder
    ? Math.round(constructionProgress(activeOrder) * 100)
    : null

  let constructionLabel = 'Completed'
  let constructionProgressPercent: number | null = null
  if (building.construction === 'planned') {
    constructionProgressPercent = orderPercent ?? 0
    constructionLabel = `Planned · ${constructionProgressPercent}%`
  } else if (building.construction === 'under-construction') {
    constructionProgressPercent = orderPercent ?? 0
    constructionLabel = `Under construction · ${constructionProgressPercent}%`
  } else if (activeOrder?.reason === 'storage-upgrade') {
    constructionProgressPercent = orderPercent ?? 0
    constructionLabel = `Upgrading · ${constructionProgressPercent}%`
  }

  let storage: BuildingInspection['storage'] = null
  if (building.storage) {
    const capacity = building.storage.capacity
    let used = 0
    const materials: StoredMaterialSummary[] = []
    for (const block of MINEABLE_BLOCKS) {
      const count = building.storage.inventory[block] ?? 0
      if (count > 0) {
        used += count
        materials.push({
          block,
          label: BLOCK_LABELS[block],
          color: BLOCK_COLORS[block],
          count,
        })
      }
    }
    materials.sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label),
    )
    const fillPercent =
      capacity > 0 ? Math.min(100, Math.round((used / capacity) * 100)) : 0
    storage = {
      used,
      capacity,
      fillPercent,
      topMaterials: materials.slice(0, topLimit),
    }
  }

  return {
    kind: 'building',
    building,
    label,
    cell: { x: building.position.x, y: building.position.y },
    construction: building.construction,
    constructionLabel,
    constructionProgressPercent,
    storage,
  }
}

export function inspectTerrainCell(
  cell: Position,
  world: Pick<
    World,
    'cells' | 'width' | 'height' | 'surfaceHeights' | 'biomes'
  >,
  dwarves: readonly DwarfState[],
  toolPower: number,
): TerrainInspection {
  const block = getBlock(world, cell.x, cell.y)
  const biomeId = world.biomes[cell.x] ?? 'meadow'
  const biomeLabel = BIOME_DEFINITIONS[biomeId]?.label ?? biomeId
  const surfaceY = world.surfaceHeights[cell.x] ?? cell.y
  const depth = surfaceY - cell.y

  let digProgressPercent: number | null = null
  if (block !== 'air' && block !== 'bedrock') {
    let bestRatio = -1
    for (const dwarf of dwarves) {
      const { task } = dwarf
      if (
        task.kind !== 'dig' ||
        !task.target ||
        task.target.x !== cell.x ||
        task.target.y !== cell.y
      ) {
        continue
      }
      if (!(task.progress > 0 || task.path.length === 0)) continue
      const ratio = digProgressRatio(task.progress, block, toolPower)
      if (ratio > bestRatio) {
        bestRatio = ratio
      }
    }
    if (bestRatio >= 0) {
      digProgressPercent = Math.round(bestRatio * 100)
    }
  }

  return {
    kind: 'terrain',
    cell,
    block,
    blockLabel: BLOCK_LABELS[block],
    blockColor: BLOCK_COLORS[block],
    biomeId,
    biomeLabel,
    depth,
    depthLabel: formatDepthLabel(depth),
    digProgressPercent,
  }
}

/**
 * Resolves the highest-priority inspectable entity at `worldPoint`:
 * dwarf (within 0.9 cells) > building footprint > terrain cell.
 * Returns `null` when `worldPoint` falls outside the world bounds.
 */
export function inspectWorldAt(
  worldPoint: Position,
  world: World,
  dwarves: readonly DwarfState[],
  constructionOrders: readonly ConstructionOrder[],
  toolPower: number,
): WorldInspection | null {
  const cell = worldPointToCell(worldPoint, world)
  if (!cell) return null

  const dwarfHit = resolveDwarfAt(worldPoint, dwarves)
  if (dwarfHit) {
    return inspectDwarf(dwarfHit.dwarf, dwarfHit.ordinal, world)
  }

  const buildingHit = resolveBuildingAt(cell, world.buildings)
  if (buildingHit) {
    return inspectBuilding(buildingHit, constructionOrders)
  }

  return inspectTerrainCell(cell, world, dwarves, toolPower)
}

function sameCell(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y
}

/**
 * Builds the cell polyline and optional target highlight for a selected dwarf.
 */
export function buildDwarfPathPreview(
  dwarf: Pick<DwarfState, 'position' | 'task'>,
): PathPreview {
  const target = dwarf.task.target ?? null
  if (dwarf.task.path.length === 0 && !target) {
    return { points: [], target: null }
  }

  const points: Position[] = [{ x: dwarf.position.x, y: dwarf.position.y }]
  for (const step of dwarf.task.path) {
    const prev = points[points.length - 1]
    if (!sameCell(prev, step)) {
      points.push({ x: step.x, y: step.y })
    }
  }
  if (target) {
    const prev = points[points.length - 1]
    if (!sameCell(prev, target)) {
      points.push({ x: target.x, y: target.y })
    }
  }

  return { points, target }
}

/**
 * Converts cell path waypoints into world-space dash segments centered on cells
 * so the preview line stays crisp regardless of WebGL `lineWidth` limits.
 */
export function buildPathDashSegments(
  points: readonly Position[],
  dashLength = 0.24,
  gapLength = 0.18,
): PathDashSegment[] {
  if (points.length < 2 || dashLength <= 0 || gapLength < 0) return []
  const stride = dashLength + gapLength
  if (stride <= 0) return []

  const dashes: PathDashSegment[] = []
  for (let index = 0; index < points.length - 1; index += 1) {
    const ax = points[index].x + 0.5
    const ay = points[index].y + 0.5
    const bx = points[index + 1].x + 0.5
    const by = points[index + 1].y + 0.5
    const dx = bx - ax
    const dy = by - ay
    const segmentLength = Math.hypot(dx, dy)
    if (segmentLength <= 1e-6) continue

    const angle = Math.atan2(dy, dx)
    const ux = dx / segmentLength
    const uy = dy / segmentLength
    for (let cursor = 0; cursor < segmentLength; cursor += stride) {
      const end = Math.min(segmentLength, cursor + dashLength)
      const length = end - cursor
      if (length <= 0.02) continue
      const mid = (cursor + end) / 2
      dashes.push({
        x: ax + ux * mid,
        y: ay + uy * mid,
        angle,
        length,
      })
    }
  }
  return dashes
}
