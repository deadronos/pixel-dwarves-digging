import { AIR_ID, BLOCK_IDS } from '../game/blocks'
import type { BuildingState, DwarfState, World } from '../game/types'

export const BYTES_PER_LIGHTMAP_TEXEL = 4

/**
 * Minimum ambient brightness retained in deep unlit rock so terrain silhouettes
 * and ore contrast remain readable without an active torch.
 */
export const MIN_AMBIENT_BRIGHTNESS = 0.42
export const MAX_SHADOW_ALPHA = 1 - MIN_AMBIENT_BRIGHTNESS

/** Cool deep-cave shadow colour blended over unlit underground terrain. */
export const SHADOW_RGB: readonly [number, number, number] = [10, 14, 18]

/** Warm amber radial torchlight for dwarves and completed colony buildings. */
export const TORCH_RGB: readonly [number, number, number] = [255, 196, 108]

/** Subtle emissive tints for exposed or near-surface crystal and relic veins. */
export const CRYSTAL_GLOW_RGB: readonly [number, number, number] = [
  56, 238, 204,
]
export const RELIC_GLOW_RGB: readonly [number, number, number] = [255, 222, 104]

export const TORCH_MAX_GLOW_ALPHA = 0.16
export const CRYSTAL_MAX_GLOW_ALPHA = 0.24
export const RELIC_MAX_GLOW_ALPHA = 0.26

export const DWARF_TORCH_BASE_RADIUS = 7.5
export const PROSPECTING_RADIUS_PER_LEVEL = 0.75
export const MAX_PROSPECTING_RADIUS_BONUS = 4.5

export const BUILDING_LANTERN_RADII: Readonly<
  Partial<Record<BuildingState['type'], { radius: number; strength: number }>>
> = {
  stockpile: { radius: 9.5, strength: 1.0 },
  outpost: { radius: 8.0, strength: 0.95 },
  depot: { radius: 6.5, strength: 0.9 },
}

const DAYLIGHT_SHAFT_ATTENUATION = 0.19
const DAYLIGHT_WALL_BLEED = 0.75
const DAYLIGHT_TOPSOIL_ROW1 = 0.42
const DAYLIGHT_TOPSOIL_ROW2 = 0.12
const NEAR_SURFACE_GLOW_DEPTH = 6

const CRYSTAL_ID = BLOCK_IDS.crystal
const RELIC_ID = BLOCK_IDS.relic

export type LightingWorldInput = Pick<
  World,
  'width' | 'height' | 'cells' | 'surfaceHeights' | 'buildings'
>

export type LightingSolverInput = {
  world: LightingWorldInput
  dwarves: readonly Pick<DwarfState, 'position'>[]
  prospectingLevel: number
}

type LightingScratch = {
  totalCells: number
  daylight: Float32Array
  torch: Float32Array
  crystalGlow: Float32Array
  relicGlow: Float32Array
  queue: Int32Array
}

const scratchByOutput = new WeakMap<Uint8Array, LightingScratch>()

/** Byte length of an RGBA cell-resolution lightmap buffer. */
export function lightmapBufferLength(width: number, height: number): number {
  return Math.max(0, width) * Math.max(0, height) * BYTES_PER_LIGHTMAP_TEXEL
}

/** Dwarf torchlight radius in world cells for a given prospecting upgrade level. */
export function dwarfTorchRadius(prospectingLevel: number): number {
  const safeLevel =
    Number.isFinite(prospectingLevel) && prospectingLevel > 0
      ? prospectingLevel
      : 0
  return (
    DWARF_TORCH_BASE_RADIUS +
    Math.min(
      MAX_PROSPECTING_RADIUS_BONUS,
      safeLevel * PROSPECTING_RADIUS_PER_LEVEL,
    )
  )
}

function getScratch(out: Uint8Array, totalCells: number): LightingScratch {
  const existing = scratchByOutput.get(out)
  if (existing && existing.totalCells >= totalCells) {
    return existing
  }
  const created: LightingScratch = {
    totalCells,
    daylight: new Float32Array(totalCells),
    torch: new Float32Array(totalCells),
    crystalGlow: new Float32Array(totalCells),
    relicGlow: new Float32Array(totalCells),
    queue: new Int32Array(totalCells),
  }
  scratchByOutput.set(out, created)
  return created
}

function resolveSurfaceY(
  surfaceHeights: readonly number[],
  x: number,
  height: number,
): number {
  const raw = surfaceHeights[x]
  if (raw === undefined || !Number.isFinite(raw)) {
    return height - 1
  }
  return Math.max(-1, Math.min(height, Math.round(raw)))
}

function stampRadialLight(
  buf: Float32Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  strength: number,
): void {
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    radius <= 0 ||
    strength <= 0
  ) {
    return
  }
  const minX = Math.max(0, Math.floor(cx - radius))
  const maxX = Math.min(width - 1, Math.ceil(cx + radius))
  const minY = Math.max(0, Math.floor(cy - radius))
  const maxY = Math.min(height - 1, Math.ceil(cy + radius))
  const invRadiusSq = 1 / (radius * radius)

  for (let y = minY; y <= maxY; y += 1) {
    const dy = y - cy
    const dySq = dy * dy
    const rowOffset = y * width
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - cx
      const normSq = (dx * dx + dySq) * invRadiusSq
      if (normSq >= 1) continue
      const u = 1 - normSq
      const contribution = u * u * strength
      const idx = rowOffset + x
      // Soft screen-like blend keeps overlapping lanterns smooth without exceeding 1.
      const prev = buf[idx]
      buf[idx] = prev + contribution * (1 - prev)
    }
  }
}

function computeMineralExposure(
  cells: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  surfaceY: number,
): number {
  for (let dy = -1; dy <= 1; dy += 1) {
    const ny = y + dy
    if (ny < 0 || ny >= height) continue
    const rowOffset = ny * width
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue
      const nx = x + dx
      if (nx < 0 || nx >= width) continue
      if (cells[rowOffset + nx] === AIR_ID) {
        return 1
      }
    }
  }

  if (
    (x >= 2 && cells[y * width + (x - 2)] === AIR_ID) ||
    (x + 2 < width && cells[y * width + (x + 2)] === AIR_ID) ||
    (y >= 2 && cells[(y - 2) * width + x] === AIR_ID) ||
    (y + 2 < height && cells[(y + 2) * width + x] === AIR_ID)
  ) {
    return 0.6
  }

  if (y <= surfaceY && surfaceY - y <= NEAR_SURFACE_GLOW_DEPTH) {
    return 0.75
  }

  return 0
}

function propagateDaylight(
  world: LightingWorldInput,
  daylight: Float32Array,
  queue: Int32Array,
): void {
  const { width, height, cells, surfaceHeights } = world
  daylight.fill(0)
  let queueHead = 0
  let queueTail = 0

  for (let x = 0; x < width; x += 1) {
    const surfaceY = resolveSurfaceY(surfaceHeights, x, height)

    for (let y = Math.max(0, surfaceY + 1); y < height; y += 1) {
      const idx = y * width + x
      daylight[idx] = cells[idx] === AIR_ID ? 1 : 0.85
    }

    if (surfaceY >= 0 && surfaceY < height) {
      const surfaceIdx = surfaceY * width + x
      daylight[surfaceIdx] = 1
      if (cells[surfaceIdx] === AIR_ID) {
        queue[queueTail] = surfaceIdx
        queueTail += 1
      } else {
        if (surfaceY - 1 >= 0) {
          const r1Idx = (surfaceY - 1) * width + x
          if (
            cells[r1Idx] !== AIR_ID &&
            daylight[r1Idx] < DAYLIGHT_TOPSOIL_ROW1
          ) {
            daylight[r1Idx] = DAYLIGHT_TOPSOIL_ROW1
          }
        }
        if (surfaceY - 2 >= 0) {
          const r2Idx = (surfaceY - 2) * width + x
          if (
            cells[r2Idx] !== AIR_ID &&
            daylight[r2Idx] < DAYLIGHT_TOPSOIL_ROW2
          ) {
            daylight[r2Idx] = DAYLIGHT_TOPSOIL_ROW2
          }
        }
      }
    }

    // Cliff faces where neighboring columns rise above this column's sky:
    // seed sky air adjacent to subsurface air shafts.
    const leftSurface =
      x > 0 ? resolveSurfaceY(surfaceHeights, x - 1, height) : surfaceY
    const rightSurface =
      x + 1 < width ? resolveSurfaceY(surfaceHeights, x + 1, height) : surfaceY
    const maxNeighborSurface = Math.max(leftSurface, rightSurface)
    const maxCliffY = Math.min(height - 1, maxNeighborSurface)
    for (let y = Math.max(0, surfaceY + 1); y <= maxCliffY; y += 1) {
      const idx = y * width + x
      if (cells[idx] !== AIR_ID) continue
      const touchesSubsurfaceLeft =
        x > 0 && y <= leftSurface && cells[idx - 1] === AIR_ID
      const touchesSubsurfaceRight =
        x + 1 < width && y <= rightSurface && cells[idx + 1] === AIR_ID
      if (touchesSubsurfaceLeft || touchesSubsurfaceRight) {
        queue[queueTail] = idx
        queueTail += 1
      }
    }
  }

  while (queueHead < queueTail) {
    const idx = queue[queueHead]
    queueHead += 1
    const d = daylight[idx]
    const nextAir = d - DAYLIGHT_SHAFT_ATTENUATION
    const wallLight = d * DAYLIGHT_WALL_BLEED
    const x = idx % width
    const y = (idx - x) / width

    // Left
    if (x > 0) {
      const nIdx = idx - 1
      if (cells[nIdx] === AIR_ID) {
        if (nextAir > 0 && daylight[nIdx] < nextAir) {
          daylight[nIdx] = nextAir
          queue[queueTail] = nIdx
          queueTail += 1
        }
      } else if (daylight[nIdx] < wallLight) {
        daylight[nIdx] = wallLight
      }
    }
    // Right
    if (x + 1 < width) {
      const nIdx = idx + 1
      if (cells[nIdx] === AIR_ID) {
        if (nextAir > 0 && daylight[nIdx] < nextAir) {
          daylight[nIdx] = nextAir
          queue[queueTail] = nIdx
          queueTail += 1
        }
      } else if (daylight[nIdx] < wallLight) {
        daylight[nIdx] = wallLight
      }
    }
    // Down
    if (y > 0) {
      const nIdx = idx - width
      if (cells[nIdx] === AIR_ID) {
        if (nextAir > 0 && daylight[nIdx] < nextAir) {
          daylight[nIdx] = nextAir
          queue[queueTail] = nIdx
          queueTail += 1
        }
      } else if (daylight[nIdx] < wallLight) {
        daylight[nIdx] = wallLight
      }
    }
    // Up
    if (y + 1 < height) {
      const nIdx = idx + width
      if (cells[nIdx] === AIR_ID) {
        if (nextAir > 0 && daylight[nIdx] < nextAir) {
          daylight[nIdx] = nextAir
          queue[queueTail] = nIdx
          queueTail += 1
        }
      } else if (daylight[nIdx] < wallLight) {
        daylight[nIdx] = wallLight
      }
    }
  }
}

/**
 * Computes a per-cell RGBA lightmap (`width * height * 4`) combining:
 * 1. Surface daylight and open-shaft bleed
 * 2. Warm radial torchlight around dwarves and completed storage buildings
 * 3. Subtle emissive glow on exposed/near-surface crystal and relic veins
 * 4. Minimum ambient floor so deep unlit rock stays readable
 *
 * Reuses internal typed arrays keyed on `out` so steady-state updates allocate
 * zero heap memory.
 */
export function fillLightmapRgba(
  { world, dwarves, prospectingLevel }: LightingSolverInput,
  out: Uint8Array,
): void {
  const { width, height, cells, surfaceHeights, buildings } = world
  const totalCells = width * height
  if (
    width <= 0 ||
    height <= 0 ||
    cells.length < totalCells ||
    out.length < totalCells * BYTES_PER_LIGHTMAP_TEXEL
  ) {
    return
  }

  const scratch = getScratch(out, totalCells)
  const { daylight, torch, crystalGlow, relicGlow, queue } = scratch

  propagateDaylight(world, daylight, queue)

  torch.fill(0, 0, totalCells)
  const dwarfRadius = dwarfTorchRadius(prospectingLevel)
  for (let i = 0; i < dwarves.length; i += 1) {
    const pos = dwarves[i].position
    stampRadialLight(torch, width, height, pos.x, pos.y, dwarfRadius, 1)
  }

  for (let i = 0; i < buildings.length; i += 1) {
    const building = buildings[i]
    if (building.construction !== 'completed') continue
    const spec = BUILDING_LANTERN_RADII[building.type]
    if (!spec) continue
    const cx = building.position.x + (building.width - 1) / 2
    const cy = building.position.y + (building.height - 1) / 2
    stampRadialLight(torch, width, height, cx, cy, spec.radius, spec.strength)
  }

  crystalGlow.fill(0, 0, totalCells)
  relicGlow.fill(0, 0, totalCells)
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width
    for (let x = 0; x < width; x += 1) {
      const id = cells[rowOffset + x]
      if (id !== CRYSTAL_ID && id !== RELIC_ID) continue
      const surfaceY = resolveSurfaceY(surfaceHeights, x, height)
      const exposure = computeMineralExposure(
        cells,
        width,
        height,
        x,
        y,
        surfaceY,
      )
      if (exposure <= 0) continue
      if (id === CRYSTAL_ID) {
        stampRadialLight(
          crystalGlow,
          width,
          height,
          x,
          y,
          exposure >= 1 ? 2.6 : 1.9,
          0.85 * exposure,
        )
      } else {
        stampRadialLight(
          relicGlow,
          width,
          height,
          x,
          y,
          exposure >= 1 ? 2.8 : 2.1,
          0.95 * exposure,
        )
      }
    }
  }

  const shadowR = SHADOW_RGB[0]
  const shadowG = SHADOW_RGB[1]
  const shadowB = SHADOW_RGB[2]
  const torchR = TORCH_RGB[0]
  const torchG = TORCH_RGB[1]
  const torchB = TORCH_RGB[2]
  const crystalR = CRYSTAL_GLOW_RGB[0]
  const crystalG = CRYSTAL_GLOW_RGB[1]
  const crystalB = CRYSTAL_GLOW_RGB[2]
  const relicR = RELIC_GLOW_RGB[0]
  const relicG = RELIC_GLOW_RGB[1]
  const relicB = RELIC_GLOW_RGB[2]

  for (let i = 0; i < totalCells; i += 1) {
    const day = daylight[i]
    const t = torch[i]
    const c = crystalGlow[i]
    const r = relicGlow[i]

    const emissiveLift = Math.max(c, r) * 0.65
    let illumination = Math.max(day, t)
    if (emissiveLift > illumination) illumination = emissiveLift
    if (illumination > 1) illumination = 1

    const darkAlpha = MAX_SHADOW_ALPHA * (1 - illumination)

    const torchWeight = t * (1 - day) * TORCH_MAX_GLOW_ALPHA
    const crystalWeight = c * (1 - day * 0.75) * CRYSTAL_MAX_GLOW_ALPHA
    const relicWeight = r * (1 - day * 0.75) * RELIC_MAX_GLOW_ALPHA
    const glowSum = torchWeight + crystalWeight + relicWeight
    const glowAlpha = Math.min(glowSum, 0.32)

    const outOffset = i * BYTES_PER_LIGHTMAP_TEXEL
    if (glowAlpha <= 0.001 && darkAlpha <= 0.001) {
      out[outOffset] = shadowR
      out[outOffset + 1] = shadowG
      out[outOffset + 2] = shadowB
      out[outOffset + 3] = 0
      continue
    }

    const shadowRemain = darkAlpha * (1 - glowAlpha)
    const outAlpha = glowAlpha + shadowRemain

    if (glowAlpha <= 0.001) {
      out[outOffset] = shadowR
      out[outOffset + 1] = shadowG
      out[outOffset + 2] = shadowB
      out[outOffset + 3] = Math.round(outAlpha * 255)
      continue
    }

    const invGlowSum = 1 / glowSum
    const glowR =
      (torchR * torchWeight + crystalR * crystalWeight + relicR * relicWeight) *
      invGlowSum
    const glowG =
      (torchG * torchWeight + crystalG * crystalWeight + relicG * relicWeight) *
      invGlowSum
    const glowB =
      (torchB * torchWeight + crystalB * crystalWeight + relicB * relicWeight) *
      invGlowSum

    const invOutAlpha = 1 / outAlpha
    out[outOffset] = Math.round(
      (glowR * glowAlpha + shadowR * shadowRemain) * invOutAlpha,
    )
    out[outOffset + 1] = Math.round(
      (glowG * glowAlpha + shadowG * shadowRemain) * invOutAlpha,
    )
    out[outOffset + 2] = Math.round(
      (glowB * glowAlpha + shadowB * shadowRemain) * invOutAlpha,
    )
    out[outOffset + 3] = Math.round(outAlpha * 255)
  }
}
