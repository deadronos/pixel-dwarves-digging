import { getPrimaryStockpile } from '../game/buildings'
import {
  BIOME_DEFINITIONS,
  BIOME_IDS,
  BUILDING_COLORS,
  FRONTIER_DEPOT_SEARCH_RADIUS,
} from '../game/content'
import { findPath } from '../game/pathfinding'
import type {
  AccessRequest,
  BiomeId,
  DwarfState,
  Position,
  SimulationState,
  World,
} from '../game/types'
import type { Viewport } from './cameraTracking'
import { DWARF_COLORS } from './dwarfSprite'
import {
  buildDwarfPathPreview,
  buildPathDashSegments,
  type CameraSnapshot,
  type PathDashSegment,
  type PointerOffset,
} from './worldInspection'

export type MapOverlayLens = 'routes' | 'logistics' | 'biomes'

export type MapOverlayState = Record<MapOverlayLens, boolean>

export const DEFAULT_MAP_OVERLAYS: MapOverlayState = {
  routes: false,
  logistics: false,
  biomes: false,
}

/** Layer z-planes kept strictly beneath `#145` path (0.85) and dwarves (1.0). */
export const MAP_OVERLAY_Z = {
  ringsFill: 0.68,
  rings: 0.7,
  biomes: 0.7,
  routes: 0.71,
  targets: 0.73,
  freight: 0.75,
  access: 0.8,
} as const

export const ROUTE_DASH_LENGTH = 0.16
export const ROUTE_GAP_LENGTH = 0.2
export const FREIGHT_DASH_LENGTH = 0.3
export const FREIGHT_GAP_LENGTH = 0.18

export const DEPOT_COVERAGE_RADIUS = FRONTIER_DEPOT_SEARCH_RADIUS
export const OUTPOST_COVERAGE_RADIUS = FRONTIER_DEPOT_SEARCH_RADIUS * 2

export const FREIGHT_ROUTE_COLOR = '#e8a846'
export const FREIGHT_ENDPOINT_COLOR = '#fff1b5'
export const FREIGHT_DISCONNECTED_COLOR = '#f06454'
export const ACCESS_OPEN_COLOR = '#ffd178'
export const ACCESS_BLOCKED_COLOR = '#f06454'

const BIOME_LABEL_SURFACE_OFFSET = 4.5
const BIOME_LABEL_CULL_MARGIN_X = 48
const BIOME_LABEL_CULL_MARGIN_Y = 24

export type ColoredDashSegment = PathDashSegment & {
  color: string
}

export type RouteTargetMarker = {
  dwarfId: string
  x: number
  y: number
  kind: 'dig' | 'build'
  color: string
}

export type RoutesOverlayData = {
  dashes: ColoredDashSegment[]
  targets: RouteTargetMarker[]
}

export type FreightRouteOverlay = {
  depotId: string
  depotCenter: Position
  stockpileCenter: Position
  dashes: PathDashSegment[]
  connected: boolean
}

export type CoverageRingOverlay = {
  buildingId: string
  type: 'depot' | 'outpost'
  center: Position
  radius: number
  color: string
}

export type AccessRequestMarker = {
  id: string
  x: number
  y: number
  failure: AccessRequest['failure']
  severity: 'open' | 'blocked'
  color: string
}

export type LogisticsOverlayData = {
  freightRoute: FreightRouteOverlay | null
  coverageRings: CoverageRingOverlay[]
  accessMarkers: AccessRequestMarker[]
}

export type BiomeBandMarker = {
  biomeId: BiomeId
  label: string
  accent: string
  startX: number
  endX: number
  centerX: number
  surfaceY: number
  labelY: number
}

export type BiomeLabelPlacement = {
  biomeId: BiomeId
  label: string
  accent: string
  x: number
  y: number
  visible: boolean
}

export function dwarfColorAt(index: number): string {
  const safeIndex =
    ((index % DWARF_COLORS.length) + DWARF_COLORS.length) % DWARF_COLORS.length
  return DWARF_COLORS[safeIndex]
}

/**
 * Computes subtle dashed routes and reserved dig/build target markers for all
 * active dwarves, skipping `selectedDwarfId` so `#145`'s highlight stays clean.
 */
export function buildRoutesOverlay(
  dwarves: readonly DwarfState[],
  selectedDwarfId: string | null = null,
): RoutesOverlayData {
  const dashes: ColoredDashSegment[] = []
  const targets: RouteTargetMarker[] = []
  const seenTargets = new Set<string>()

  for (let index = 0; index < dwarves.length; index += 1) {
    const dwarf = dwarves[index]
    if (dwarf.id === selectedDwarfId) continue

    const { task } = dwarf
    if (task.kind === 'idle' && task.path.length === 0 && !task.target) {
      continue
    }

    const color = dwarfColorAt(index)
    const preview = buildDwarfPathPreview(dwarf)
    const segments = buildPathDashSegments(
      preview.points,
      ROUTE_DASH_LENGTH,
      ROUTE_GAP_LENGTH,
    )
    for (const segment of segments) {
      dashes.push({ ...segment, color })
    }

    if (
      (task.kind === 'dig' || task.kind === 'build') &&
      task.target !== undefined
    ) {
      const targetKey = `${task.target.x}:${task.target.y}`
      if (!seenTargets.has(targetKey)) {
        seenTargets.add(targetKey)
        targets.push({
          dwarfId: dwarf.id,
          x: task.target.x,
          y: task.target.y,
          kind: task.kind,
          color,
        })
      }
    }
  }

  return { dashes, targets }
}

/**
 * Computes logistics overlay geometry: active linked freight route between
 * the linked depot and primary stockpile, coverage rings around completed
 * depots/outposts, and amber/red markers for open access requests.
 */
export function buildLogisticsOverlay(
  world: World,
  freight: SimulationState['freight'] | undefined,
  accessRequests: readonly AccessRequest[] = [],
): LogisticsOverlayData {
  let freightRoute: FreightRouteOverlay | null = null
  const stockpile = getPrimaryStockpile(world)

  if (freight?.enabled && freight.depotId && stockpile) {
    const depot = world.buildings.find(
      (building) =>
        building.id === freight.depotId &&
        building.type === 'depot' &&
        building.construction === 'completed',
    )
    if (depot) {
      const depotCenter = {
        x: depot.position.x + depot.width / 2,
        y: depot.position.y + depot.height / 2,
      }
      const stockpileCenter = {
        x: stockpile.position.x + stockpile.width / 2,
        y: stockpile.position.y + stockpile.height / 2,
      }
      const path = findPath(world, depot.position, stockpile.position)
      freightRoute = path
        ? {
            depotId: depot.id,
            depotCenter,
            stockpileCenter,
            dashes: buildPathDashSegments(
              [depot.position, ...path],
              FREIGHT_DASH_LENGTH,
              FREIGHT_GAP_LENGTH,
            ),
            connected: true,
          }
        : {
            depotId: depot.id,
            depotCenter,
            stockpileCenter,
            dashes: [],
            connected: false,
          }
    }
  }

  const coverageRings: CoverageRingOverlay[] = []
  for (const building of world.buildings) {
    if (building.construction !== 'completed') continue
    if (building.type !== 'depot' && building.type !== 'outpost') continue

    coverageRings.push({
      buildingId: building.id,
      type: building.type,
      center: {
        x: building.position.x + building.width / 2,
        y: building.position.y + building.height / 2,
      },
      radius:
        building.type === 'depot'
          ? DEPOT_COVERAGE_RADIUS
          : OUTPOST_COVERAGE_RADIUS,
      color: BUILDING_COLORS[building.type],
    })
  }

  const accessMarkers: AccessRequestMarker[] = []
  for (const request of accessRequests) {
    if (request.status !== 'open') continue
    const severity = request.blockedReason ? 'blocked' : 'open'
    accessMarkers.push({
      id: request.id,
      x: request.target.x,
      y: request.target.y,
      failure: request.failure,
      severity,
      color: severity === 'blocked' ? ACCESS_BLOCKED_COLOR : ACCESS_OPEN_COLOR,
    })
  }

  return { freightRoute, coverageRings, accessMarkers }
}

/**
 * Extracts at most one primary horizontal band per biome from `world.biomes`
 * and aligns its marker height with `world.surfaceHeights`.
 */
export function buildBiomeBands(
  world: Pick<World, 'width' | 'height' | 'biomes' | 'surfaceHeights'>,
): BiomeBandMarker[] {
  const columnCount = Math.min(world.width, world.biomes.length)
  if (columnCount <= 0) return []

  const bestSpanByBiome = new Map<BiomeId, { startX: number; endX: number }>()
  let runBiome = world.biomes[0]
  let runStart = 0

  const recordSpan = (biomeId: BiomeId, startX: number, endX: number) => {
    const existing = bestSpanByBiome.get(biomeId)
    if (!existing || endX - startX > existing.endX - existing.startX) {
      bestSpanByBiome.set(biomeId, { startX, endX })
    }
  }

  for (let x = 1; x < columnCount; x += 1) {
    const nextBiome = world.biomes[x]
    if (nextBiome !== runBiome) {
      recordSpan(runBiome, runStart, x - 1)
      runBiome = nextBiome
      runStart = x
    }
  }
  recordSpan(runBiome, runStart, columnCount - 1)

  const bands: BiomeBandMarker[] = []
  for (const biomeId of BIOME_IDS) {
    const span = bestSpanByBiome.get(biomeId)
    if (!span) continue

    const centerX = (span.startX + span.endX + 1) / 2
    const sampleX = Math.max(
      0,
      Math.min(world.surfaceHeights.length - 1, Math.floor(centerX)),
    )
    const fallbackSurface = Math.floor(world.height * 0.65)
    const surfaceY = world.surfaceHeights[sampleX] ?? fallbackSurface
    const labelY = Math.min(
      Math.max(1, world.height - 2),
      surfaceY + BIOME_LABEL_SURFACE_OFFSET,
    )
    const definition = BIOME_DEFINITIONS[biomeId]

    bands.push({
      biomeId,
      label: definition.label,
      accent: definition.accent,
      startX: span.startX,
      endX: span.endX,
      centerX,
      surfaceY,
      labelY,
    })
  }

  bands.sort((first, second) => first.startX - second.startX)
  return bands
}

function isFinitePositive(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

/**
 * Exact inverse of `screenToWorldPoint`: maps continuous world coordinates
 * `(0..width, 0..height)` to CSS-pixel coordinates inside the canvas element.
 */
export function worldPointToScreen(
  worldPoint: Position,
  camera: CameraSnapshot,
  viewport: Viewport,
  worldSize: Pick<World, 'width' | 'height'>,
  elementSize: Viewport = viewport,
): PointerOffset | null {
  if (
    !Number.isFinite(worldPoint.x) ||
    !Number.isFinite(worldPoint.y) ||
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

  const sceneX = worldPoint.x - worldSize.width / 2
  const sceneY = worldPoint.y - worldSize.height / 2
  const ndcX =
    ((sceneX - camera.position.x) * (2 * camera.zoom)) / viewport.width
  const ndcY =
    ((sceneY - camera.position.y) * (2 * camera.zoom)) / viewport.height

  return {
    x: ((ndcX + 1) / 2) * elementSize.width,
    y: ((1 - ndcY) / 2) * elementSize.height,
  }
}

/**
 * Projects biome band anchor positions into CSS-pixel viewport coordinates
 * and flags offscreen labels as hidden.
 */
export function projectBiomeLabels(
  bands: readonly BiomeBandMarker[],
  camera: CameraSnapshot,
  viewport: Viewport,
  worldSize: Pick<World, 'width' | 'height'>,
  elementSize: Viewport = viewport,
): BiomeLabelPlacement[] {
  return bands.map((band) => {
    const projected = worldPointToScreen(
      { x: band.centerX, y: band.labelY },
      camera,
      viewport,
      worldSize,
      elementSize,
    )
    if (!projected) {
      return {
        biomeId: band.biomeId,
        label: band.label,
        accent: band.accent,
        x: 0,
        y: 0,
        visible: false,
      }
    }

    const visible =
      projected.x >= -BIOME_LABEL_CULL_MARGIN_X &&
      projected.x <= elementSize.width + BIOME_LABEL_CULL_MARGIN_X &&
      projected.y >= -BIOME_LABEL_CULL_MARGIN_Y &&
      projected.y <= elementSize.height + BIOME_LABEL_CULL_MARGIN_Y

    return {
      biomeId: band.biomeId,
      label: band.label,
      accent: band.accent,
      x: projected.x,
      y: projected.y,
      visible,
    }
  })
}
