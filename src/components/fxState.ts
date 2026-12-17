import {
  BLOCK_COLORS,
  BLOCK_LABELS,
  BUILDING_COLORS,
  BUILDING_DEFINITIONS,
  MINERAL_BLOCKS,
} from '../game/content'
import type { SimulationEvent } from '../game/events'
import type { MineableBlockType, Position } from '../game/types'
import { darkenHex, mixRgb, parseHexColor, rgbToHex } from './colorMath'
import { popupDisplayColor } from './fxPopupArt'

/** Group Z coordinate: above terrain (0), cracks (0.4), buildings (0.55) and dwarves (1). */
export const FX_Z = 1.2

/** Maximum concurrent pooled particles rendered in the single InstancedMesh. */
export const MAX_PARTICLES = 384

/** Maximum concurrent moving freight packet pulses. */
export const MAX_FREIGHT_PULSES = 8

/** Maximum concurrent floating micro-popups. */
export const MAX_POPUPS = 16

/** Max delta-time per render frame (seconds) so tab switches do not jump physics. */
export const MAX_FRAME_DELTA = 0.1

/** Per-batch caps so 4x speed never floods the FX pools. */
export const MAX_DIG_HITS_PER_BATCH = 6
export const MAX_BUILD_HITS_PER_BATCH = 4
export const MAX_LANDINGS_PER_BATCH = 4

const FREIGHT_TRAIL_INTERVAL = 0.055

const SPARK_COLORS = ['#ffd178', '#fff1b5', '#e8a846'] as const
const BUILD_SPARK_COLORS = ['#f1e7c8', '#e3b96f', '#c9884a'] as const
const DUST_COLORS = ['#d6ceb4', '#a8a28f', '#e2dac2'] as const
const SMOKE_COLORS = ['#c4c0b6', '#9a968e', '#e4dfd3'] as const
const SHIMMER_COLORS = ['#fff7d6', '#ffd178'] as const

export type ParticleKind =
  | 'spark'
  | 'chip'
  | 'dust'
  | 'shimmer'
  | 'crate'
  | 'gear'

export type FxPoint = {
  x: number
  y: number
}

export type FxParticle = {
  active: boolean
  kind: ParticleKind
  x: number
  y: number
  zOffset: number
  vx: number
  vy: number
  gravity: number
  drag: number
  size: number
  rotation: number
  spin: number
  age: number
  life: number
  color: string
}

export type FxFreightPulse = {
  active: boolean
  waypoints: FxPoint[]
  cumulativeLengths: number[]
  totalLength: number
  position: FxPoint
  age: number
  duration: number
  trailAccum: number
  count: number
}

export type FxPopup = {
  active: boolean
  text: string
  color: string
  x: number
  y: number
  vy: number
  age: number
  life: number
  priority: boolean
  serial: number
}

export type FxState = {
  particles: FxParticle[]
  particleCursor: number
  activeParticleCount: number
  freightPulses: FxFreightPulse[]
  freightCursor: number
  activeFreightCount: number
  popups: FxPopup[]
  popupCursor: number
  activePopupCount: number
  rngState: number
  serial: number
}

function emptyParticle(): FxParticle {
  return {
    active: false,
    kind: 'spark',
    x: 0,
    y: 0,
    zOffset: 0,
    vx: 0,
    vy: 0,
    gravity: 0,
    drag: 0,
    size: 0.1,
    rotation: 0,
    spin: 0,
    age: 0,
    life: 1,
    color: '#ffffff',
  }
}

function emptyFreightPulse(): FxFreightPulse {
  return {
    active: false,
    waypoints: [],
    cumulativeLengths: [],
    totalLength: 0,
    position: { x: 0, y: 0 },
    age: 0,
    duration: 1,
    trailAccum: 0,
    count: 0,
  }
}

function emptyPopup(): FxPopup {
  return {
    active: false,
    text: '',
    color: '#ffffff',
    x: 0,
    y: 0,
    vy: 0.8,
    age: 0,
    life: 0.9,
    priority: false,
    serial: 0,
  }
}

function normalizeSeed(seed: number): number {
  const mixed = (seed | 0) ^ 0x9e3779b9
  return mixed === 0 ? 0x13579bdf : mixed >>> 0
}

/** Deterministic xorshift32 PRNG in `[0, 1)`. */
function nextRandom(fx: FxState): number {
  let x = fx.rngState >>> 0
  x ^= x << 13
  x ^= x >>> 17
  x ^= x << 5
  fx.rngState = x >>> 0
  return fx.rngState / 0x100000000
}

function randomRange(fx: FxState, min: number, max: number): number {
  return min + (max - min) * nextRandom(fx)
}

function pickRandom<T>(fx: FxState, items: readonly T[]): T {
  const index = Math.min(
    items.length - 1,
    Math.floor(nextRandom(fx) * items.length),
  )
  return items[index]
}

function highlightHex(hex: string, amount: number): string {
  return rgbToHex(mixRgb(parseHexColor(hex), [255, 255, 255], amount))
}

/** Allocates a bounded, reusable FX simulation pool. */
export function createFxState(seed = 1): FxState {
  return {
    particles: Array.from({ length: MAX_PARTICLES }, emptyParticle),
    particleCursor: 0,
    activeParticleCount: 0,
    freightPulses: Array.from(
      { length: MAX_FREIGHT_PULSES },
      emptyFreightPulse,
    ),
    freightCursor: 0,
    activeFreightCount: 0,
    popups: Array.from({ length: MAX_POPUPS }, emptyPopup),
    popupCursor: 0,
    activePopupCount: 0,
    rngState: normalizeSeed(seed),
    serial: 0,
  }
}

/** Clears all active particles, pulses, and popups (e.g. on world reset). */
export function resetFx(fx: FxState, seed = 1): void {
  for (let i = 0; i < fx.particles.length; i += 1) {
    fx.particles[i].active = false
  }
  fx.particleCursor = 0
  fx.activeParticleCount = 0

  for (let i = 0; i < fx.freightPulses.length; i += 1) {
    const pulse = fx.freightPulses[i]
    pulse.active = false
    pulse.waypoints = []
    pulse.cumulativeLengths = []
  }
  fx.freightCursor = 0
  fx.activeFreightCount = 0

  for (let i = 0; i < fx.popups.length; i += 1) {
    fx.popups[i].active = false
  }
  fx.popupCursor = 0
  fx.activePopupCount = 0

  fx.rngState = normalizeSeed(seed)
  fx.serial = 0
}

/** True while any particle, freight pulse, or popup needs animation frames. */
export function hasActiveFx(fx: Readonly<FxState>): boolean {
  return (
    fx.activeParticleCount > 0 ||
    fx.activeFreightCount > 0 ||
    fx.activePopupCount > 0
  )
}

/** Computes a particle's instantaneous world scale from its normalized age. */
export function particleScaleAt(particle: Readonly<FxParticle>): number {
  if (!particle.active || particle.life <= 0) return 0
  const t = Math.max(0, Math.min(1, particle.age / particle.life))
  switch (particle.kind) {
    case 'spark':
      return particle.size * (1 - t)
    case 'chip':
      return t < 0.65 ? particle.size : particle.size * (1 - (t - 0.65) / 0.35)
    case 'dust': {
      const puff =
        t < 0.25 ? 0.85 + 0.3 * (t / 0.25) : 1.15 * (1 - (t - 0.25) / 0.75)
      return Math.max(0, particle.size * puff)
    }
    case 'shimmer': {
      const twinkle = 0.6 + 0.4 * Math.abs(Math.cos(particle.age * 24))
      return particle.size * (1 - t) * twinkle
    }
    case 'crate':
    case 'gear':
      return t < 0.7 ? particle.size : particle.size * (1 - (t - 0.7) / 0.3)
  }
}

/** Computes floating micro-popup opacity (opaque until 70% life, then fades). */
export function popupOpacityAt(popup: Readonly<FxPopup>): number {
  if (!popup.active || popup.life <= 0) return 0
  const t = Math.max(0, Math.min(1, popup.age / popup.life))
  if (t <= 0.7) return 1
  return Math.max(0, 1 - (t - 0.7) / 0.3)
}

/** Formats a floating micro-popup label such as `+1 RELIC` or `+3 IRON`. */
export function formatBlockPopupLabel(
  block: MineableBlockType,
  count: number,
): string {
  const safeCount = Math.max(1, Math.round(count))
  return `+${safeCount} ${BLOCK_LABELS[block].toUpperCase()}`
}

/**
 * Converts grid positions (`from`, `path`, `to`) into deduplicated cell-center
 * world coordinates for smooth freight packet travel.
 */
export function buildFreightWaypoints(
  from: Position,
  path: readonly Position[],
  to: Position,
): FxPoint[] {
  const raw: Position[] = [from, ...path, to]
  const waypoints: FxPoint[] = []
  for (let i = 0; i < raw.length; i += 1) {
    const cx = raw[i].x + 0.5
    const cy = raw[i].y + 0.5
    const prev = waypoints[waypoints.length - 1]
    if (!prev || prev.x !== cx || prev.y !== cy) {
      waypoints.push({ x: cx, y: cy })
    }
  }
  return waypoints
}

function buildCumulativeLengths(waypoints: readonly FxPoint[]): {
  cumulativeLengths: number[]
  totalLength: number
} {
  const cumulativeLengths: number[] = [0]
  let total = 0
  for (let i = 1; i < waypoints.length; i += 1) {
    total += Math.hypot(
      waypoints[i].x - waypoints[i - 1].x,
      waypoints[i].y - waypoints[i - 1].y,
    )
    cumulativeLengths.push(total)
  }
  return { cumulativeLengths, totalLength: total }
}

/**
 * Samples a polyline by arc length at normalized `progress` in `[0, 1]`.
 */
export function freightPathPosition(
  waypoints: readonly FxPoint[],
  progress: number,
  cumulativeLengths?: readonly number[],
  totalLength?: number,
): FxPoint {
  if (waypoints.length === 0) return { x: 0, y: 0 }
  if (waypoints.length === 1) return { x: waypoints[0].x, y: waypoints[0].y }

  const lengths =
    cumulativeLengths && cumulativeLengths.length === waypoints.length
      ? cumulativeLengths
      : buildCumulativeLengths(waypoints).cumulativeLengths
  const total = totalLength ?? lengths[lengths.length - 1]
  if (!(total > 0)) {
    return { x: waypoints[0].x, y: waypoints[0].y }
  }

  const clamped = Math.max(0, Math.min(1, progress))
  if (clamped === 0) return { x: waypoints[0].x, y: waypoints[0].y }
  if (clamped === 1) {
    const last = waypoints[waypoints.length - 1]
    return { x: last.x, y: last.y }
  }

  const targetDist = clamped * total
  for (let i = 1; i < lengths.length; i += 1) {
    const segEnd = lengths[i]
    if (targetDist <= segEnd || i === lengths.length - 1) {
      const segStart = lengths[i - 1]
      const segLen = segEnd - segStart
      const localT = segLen > 0 ? (targetDist - segStart) / segLen : 0
      const a = waypoints[i - 1]
      const b = waypoints[i]
      return {
        x: a.x + (b.x - a.x) * localT,
        y: a.y + (b.y - a.y) * localT,
      }
    }
  }

  const last = waypoints[waypoints.length - 1]
  return { x: last.x, y: last.y }
}

function acquireParticleSlot(fx: FxState): FxParticle {
  const pool = fx.particles
  const capacity = pool.length
  if (fx.activeParticleCount < capacity) {
    for (let offset = 0; offset < capacity; offset += 1) {
      const index = (fx.particleCursor + offset) % capacity
      if (!pool[index].active) {
        fx.particleCursor = (index + 1) % capacity
        fx.activeParticleCount += 1
        return pool[index]
      }
    }
  }

  // Pool is full: overwrite the particle closest to expiration so fresh FX survive.
  let bestIndex = fx.particleCursor
  let smallestRemaining = Number.POSITIVE_INFINITY
  for (let i = 0; i < capacity; i += 1) {
    const p = pool[i]
    const remaining = p.life - p.age
    if (remaining < smallestRemaining) {
      smallestRemaining = remaining
      bestIndex = i
    }
  }
  fx.particleCursor = (bestIndex + 1) % capacity
  return pool[bestIndex]
}

function spawnParticle(
  fx: FxState,
  params: Omit<FxParticle, 'active' | 'age'>,
): void {
  const slot = acquireParticleSlot(fx)
  slot.active = true
  slot.kind = params.kind
  slot.x = params.x
  slot.y = params.y
  slot.zOffset = params.zOffset
  slot.vx = params.vx
  slot.vy = params.vy
  slot.gravity = params.gravity
  slot.drag = params.drag
  slot.size = params.size
  slot.rotation = params.rotation
  slot.spin = params.spin
  slot.age = 0
  slot.life = params.life
  slot.color = params.color
}

function acquireFreightSlot(fx: FxState): FxFreightPulse {
  const pool = fx.freightPulses
  const capacity = pool.length
  if (fx.activeFreightCount < capacity) {
    for (let offset = 0; offset < capacity; offset += 1) {
      const index = (fx.freightCursor + offset) % capacity
      if (!pool[index].active) {
        fx.freightCursor = (index + 1) % capacity
        fx.activeFreightCount += 1
        return pool[index]
      }
    }
  }

  let bestIndex = fx.freightCursor
  let smallestRemaining = Number.POSITIVE_INFINITY
  for (let i = 0; i < capacity; i += 1) {
    const remaining = pool[i].duration - pool[i].age
    if (remaining < smallestRemaining) {
      smallestRemaining = remaining
      bestIndex = i
    }
  }
  fx.freightCursor = (bestIndex + 1) % capacity
  return pool[bestIndex]
}

function spawnPopup(
  fx: FxState,
  text: string,
  color: string,
  x: number,
  y: number,
  priority: boolean,
): void {
  const pool = fx.popups
  const capacity = pool.length

  // Offset upward if another active popup recently spawned near the same spot.
  let nearby = 0
  for (let i = 0; i < capacity; i += 1) {
    const existing = pool[i]
    if (!existing.active) continue
    if (
      Math.abs(existing.x - x) < 1.6 &&
      Math.abs(existing.y - y) < 0.9 &&
      existing.age < 0.45
    ) {
      nearby += 1
    }
  }
  const offsetY = Math.min(1.5, nearby * 0.5)
  const offsetX = nearby > 0 ? (nearby % 2 === 1 ? 1 : -1) * 0.25 : 0

  let target: FxPopup | undefined
  if (fx.activePopupCount < capacity) {
    for (let offset = 0; offset < capacity; offset += 1) {
      const index = (fx.popupCursor + offset) % capacity
      if (!pool[index].active) {
        fx.popupCursor = (index + 1) % capacity
        fx.activePopupCount += 1
        target = pool[index]
        break
      }
    }
  } else {
    let oldestIndex = -1
    let oldestSerial = Number.POSITIVE_INFINITY
    for (let i = 0; i < capacity; i += 1) {
      const candidate = pool[i]
      if (priority || !candidate.priority) {
        if (candidate.serial < oldestSerial) {
          oldestSerial = candidate.serial
          oldestIndex = i
        }
      }
    }
    if (oldestIndex === -1) return
    target = pool[oldestIndex]
    fx.popupCursor = (oldestIndex + 1) % capacity
  }

  if (!target) return
  fx.serial += 1
  target.active = true
  target.text = text
  target.color = color
  target.x = x + offsetX
  target.y = y + offsetY
  target.vy = priority ? 0.95 : 0.78
  target.age = 0
  target.life = priority ? 1.15 : 0.85
  target.priority = priority
  target.serial = fx.serial
}

function spawnDigHit(
  fx: FxState,
  x: number,
  y: number,
  block: MineableBlockType,
): void {
  const cx = x + 0.5
  const cy = y + 0.5
  for (let i = 0; i < 4; i += 1) {
    const angle = randomRange(fx, 0, Math.PI * 2)
    const speed = randomRange(fx, 1.8, 3.8)
    spawnParticle(fx, {
      kind: 'spark',
      x: cx + randomRange(fx, -0.15, 0.15),
      y: cy + randomRange(fx, -0.15, 0.15),
      zOffset: 0.03,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed + 0.9,
      gravity: -5.5,
      drag: 2.2,
      size: randomRange(fx, 0.09, 0.14),
      rotation: 0,
      spin: 0,
      life: randomRange(fx, 0.2, 0.32),
      color: pickRandom(fx, SPARK_COLORS),
    })
  }

  const baseColor = BLOCK_COLORS[block]
  const chipCount = nextRandom(fx) < 0.5 ? 1 : 2
  for (let i = 0; i < chipCount; i += 1) {
    spawnParticle(fx, {
      kind: 'chip',
      x: cx + randomRange(fx, -0.12, 0.12),
      y: cy + randomRange(fx, -0.12, 0.12),
      zOffset: 0.02,
      vx: randomRange(fx, -1.6, 1.6),
      vy: randomRange(fx, 1.2, 2.4),
      gravity: -9.5,
      drag: 0.4,
      size: randomRange(fx, 0.11, 0.15),
      rotation: randomRange(fx, 0, Math.PI),
      spin: randomRange(fx, -6, 6),
      life: randomRange(fx, 0.3, 0.45),
      color: i === 0 ? baseColor : darkenHex(baseColor, 0.8),
    })
  }
}

function spawnBlockMined(
  fx: FxState,
  x: number,
  y: number,
  block: MineableBlockType,
  isMineral: boolean,
  reducedDetail: boolean,
): void {
  const cx = x + 0.5
  const cy = y + 0.5
  const baseColor = BLOCK_COLORS[block]
  const darkColor = darkenHex(baseColor, 0.76)
  const lightColor = highlightHex(baseColor, 0.22)
  const chipCount = reducedDetail ? 4 : 7

  for (let i = 0; i < chipCount; i += 1) {
    const color = i % 3 === 0 ? lightColor : i % 2 === 0 ? baseColor : darkColor
    spawnParticle(fx, {
      kind: 'chip',
      x: cx + randomRange(fx, -0.25, 0.25),
      y: cy + randomRange(fx, -0.25, 0.25),
      zOffset: 0.02,
      vx: randomRange(fx, -2.5, 2.5),
      vy: randomRange(fx, 1.4, 3.6),
      gravity: -10.5,
      drag: 0.4,
      size: randomRange(fx, 0.12, 0.2),
      rotation: randomRange(fx, 0, Math.PI * 2),
      spin: randomRange(fx, -8, 8),
      life: randomRange(fx, 0.38, 0.6),
      color,
    })
  }

  if (isMineral) {
    const mineralBright = highlightHex(baseColor, 0.45)
    for (let i = 0; i < 6; i += 1) {
      const angle = (Math.PI * 2 * i) / 6 + randomRange(fx, -0.25, 0.25)
      const speed = randomRange(fx, 1.1, 2.3)
      spawnParticle(fx, {
        kind: 'shimmer',
        x: cx + Math.cos(angle) * 0.15,
        y: cy + Math.sin(angle) * 0.15,
        zOffset: 0.05,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 0.6,
        gravity: -1.2,
        drag: 2.5,
        size: randomRange(fx, 0.14, 0.21),
        rotation: Math.PI / 4,
        spin: 3,
        life: randomRange(fx, 0.5, 0.78),
        color: i % 2 === 0 ? mineralBright : pickRandom(fx, SHIMMER_COLORS),
      })
    }

    spawnPopup(
      fx,
      formatBlockPopupLabel(block, 1),
      popupDisplayColor(block),
      cx,
      cy + 0.45,
      true,
    )
  }
}

function spawnBuildHit(
  fx: FxState,
  x: number,
  y: number,
  width: number,
  height: number,
  accentColor: string,
): void {
  const cx = x + width / 2
  const cy = y + height / 2
  for (let i = 0; i < 4; i += 1) {
    const angle = randomRange(fx, 0.15, Math.PI - 0.15)
    const speed = randomRange(fx, 1.5, 3.0)
    spawnParticle(fx, {
      kind: 'spark',
      x: cx + randomRange(fx, -width * 0.25, width * 0.25),
      y: cy + randomRange(fx, -height * 0.2, height * 0.2),
      zOffset: 0.03,
      vx: Math.cos(angle) * speed * (nextRandom(fx) < 0.5 ? 1 : -1),
      vy: Math.sin(angle) * speed,
      gravity: -6.5,
      drag: 1.5,
      size: randomRange(fx, 0.09, 0.14),
      rotation: 0,
      spin: 0,
      life: randomRange(fx, 0.22, 0.36),
      color: i === 0 ? accentColor : pickRandom(fx, BUILD_SPARK_COLORS),
    })
  }
}

function spawnBuildingCompleted(
  fx: FxState,
  x: number,
  y: number,
  width: number,
  height: number,
  accentColor: string,
): void {
  const cx = x + width / 2
  const cy = y + height / 2
  const ringCount = Math.min(14, 8 + width * 2)

  for (let i = 0; i < ringCount; i += 1) {
    const angle = (Math.PI * 2 * i) / ringCount + randomRange(fx, -0.15, 0.15)
    const rx = Math.cos(angle)
    const ry = Math.sin(angle)
    spawnParticle(fx, {
      kind: 'dust',
      x: cx + rx * (width * 0.42),
      y: cy + ry * (height * 0.42),
      zOffset: 0.02,
      vx: rx * randomRange(fx, 1.4, 2.5),
      vy: ry * randomRange(fx, 1.0, 2.1) + 0.35,
      gravity: -1.4,
      drag: 2.6,
      size: randomRange(fx, 0.16, 0.25),
      rotation: 0,
      spin: 0,
      life: randomRange(fx, 0.45, 0.72),
      color: pickRandom(fx, DUST_COLORS),
    })
  }

  for (let i = 0; i < 6; i += 1) {
    spawnParticle(fx, {
      kind: 'shimmer',
      x: cx + randomRange(fx, -width * 0.4, width * 0.4),
      y: y + height * 0.6 + randomRange(fx, 0, height * 0.35),
      zOffset: 0.05,
      vx: randomRange(fx, -0.6, 0.6),
      vy: randomRange(fx, 1.2, 2.4),
      gravity: -1.2,
      drag: 1.8,
      size: randomRange(fx, 0.13, 0.19),
      rotation: Math.PI / 4,
      spin: 4,
      life: randomRange(fx, 0.5, 0.8),
      color: i % 2 === 0 ? accentColor : '#ffd178',
    })
  }
}

function spawnDwarfLanded(
  fx: FxState,
  x: number,
  y: number,
  fallDistance: number,
): void {
  const cx = x + 0.5
  const cy = y + 0.08
  const count = Math.min(7, 3 + Math.max(1, fallDistance))
  for (let i = 0; i < count; i += 1) {
    const dir = i % 2 === 0 ? -1 : 1
    spawnParticle(fx, {
      kind: 'dust',
      x: cx + dir * randomRange(fx, 0.05, 0.2),
      y: cy + randomRange(fx, 0, 0.08),
      zOffset: 0.02,
      vx: dir * randomRange(fx, 0.9, 2.2),
      vy: randomRange(fx, 0.4, 1.2),
      gravity: -2.6,
      drag: 3.4,
      size: randomRange(fx, 0.12, 0.19),
      rotation: 0,
      spin: 0,
      life: randomRange(fx, 0.28, 0.45),
      color: pickRandom(fx, DUST_COLORS),
    })
  }
}

function spawnShipmentDispatched(fx: FxState, x: number, y: number): void {
  const def = BUILDING_DEFINITIONS.stockpile
  const cx = x + def.width / 2
  const cy = y + def.height * 0.75

  // Rising crate body + gold trim moving upward together.
  spawnParticle(fx, {
    kind: 'crate',
    x: cx,
    y: cy,
    zOffset: 0.04,
    vx: 0,
    vy: 2.35,
    gravity: 0,
    drag: 0.7,
    size: 0.36,
    rotation: 0,
    spin: 0,
    life: 0.85,
    color: '#d3a668',
  })
  spawnParticle(fx, {
    kind: 'crate',
    x: cx,
    y: cy,
    zOffset: 0.05,
    vx: 0,
    vy: 2.35,
    gravity: 0,
    drag: 0.7,
    size: 0.18,
    rotation: 0,
    spin: 0,
    life: 0.85,
    color: '#eec94d',
  })

  for (let i = 0; i < 8; i += 1) {
    const angle = (Math.PI * 2 * i) / 8
    spawnParticle(fx, {
      kind: 'shimmer',
      x: cx + Math.cos(angle) * 0.25,
      y: cy + Math.sin(angle) * 0.2,
      zOffset: 0.06,
      vx: Math.cos(angle) * 1.9,
      vy: Math.sin(angle) * 1.2 + 1.4,
      gravity: 0,
      drag: 2.1,
      size: 0.15,
      rotation: Math.PI / 4,
      spin: 3,
      life: 0.65,
      color: i % 2 === 0 ? '#ffd178' : '#fff1b5',
    })
  }
}

function spawnFreightTransferred(
  fx: FxState,
  from: Position,
  path: readonly Position[],
  to: Position,
  count: number,
): void {
  const waypoints = buildFreightWaypoints(from, path, to)
  if (waypoints.length === 0) return
  const { cumulativeLengths, totalLength } = buildCumulativeLengths(waypoints)
  const duration = Math.max(0.45, Math.min(1.4, totalLength * 0.035 + 0.3))
  const slot = acquireFreightSlot(fx)
  slot.active = true
  slot.waypoints = waypoints
  slot.cumulativeLengths = cumulativeLengths
  slot.totalLength = totalLength
  slot.position = { x: waypoints[0].x, y: waypoints[0].y }
  slot.age = 0
  slot.duration = duration
  slot.trailAccum = 0
  slot.count = count
}

function spawnWorkshopProduced(fx: FxState, x: number, y: number): void {
  const def = BUILDING_DEFINITIONS.outpost
  const cx = x + def.width / 2
  const roofY = y + def.height * 0.92

  // Rising warm chimney smoke puffs.
  for (let i = 0; i < 5; i += 1) {
    spawnParticle(fx, {
      kind: 'dust',
      x: cx + randomRange(fx, -0.22, 0.22),
      y: roofY + randomRange(fx, 0, 0.15),
      zOffset: 0.03,
      vx: randomRange(fx, -0.35, 0.45),
      vy: randomRange(fx, 1.1, 1.9),
      gravity: 0.35,
      drag: 1.4,
      size: randomRange(fx, 0.16, 0.24),
      rotation: 0,
      spin: 0,
      life: randomRange(fx, 0.55, 0.85),
      color: i === 0 ? '#ffd178' : pickRandom(fx, SMOKE_COLORS),
    })
  }

  // Spinning warm gear/forge sparks.
  for (let i = 0; i < 3; i += 1) {
    const dir = i === 0 ? -1 : i === 1 ? 1 : 0
    spawnParticle(fx, {
      kind: 'gear',
      x: cx + dir * 0.25,
      y: y + def.height * 0.6,
      zOffset: 0.05,
      vx: dir * 0.75,
      vy: randomRange(fx, 1.2, 1.8),
      gravity: -2.0,
      drag: 1.6,
      size: 0.16,
      rotation: randomRange(fx, 0, Math.PI),
      spin: dir >= 0 ? 9 : -9,
      life: 0.55,
      color: i === 2 ? '#fff1b5' : '#e8a846',
    })
  }
}

function spawnBlockDeposited(
  fx: FxState,
  x: number,
  y: number,
  block: MineableBlockType,
  count: number,
): void {
  const cx = x + 0.5
  const cy = y + 0.6
  const isMineral = MINERAL_BLOCKS.has(block)
  const label = formatBlockPopupLabel(block, count)
  spawnPopup(fx, label, popupDisplayColor(block), cx, cy + 0.35, isMineral)

  const color = popupDisplayColor(block)
  for (let i = 0; i < 3; i += 1) {
    spawnParticle(fx, {
      kind: isMineral ? 'shimmer' : 'spark',
      x: cx + randomRange(fx, -0.2, 0.2),
      y: cy,
      zOffset: 0.04,
      vx: randomRange(fx, -0.9, 0.9),
      vy: randomRange(fx, 0.9, 1.8),
      gravity: -2.4,
      drag: 1.8,
      size: 0.12,
      rotation: Math.PI / 4,
      spin: 2,
      life: 0.35,
      color,
    })
  }
}

/**
 * Ingests a tick batch of `SimulationEvent`s into the pooled FX state.
 * Deduplicates repeated hits at the same location within a 4x batch and caps
 * noisy hit bursts so rapid simulation speed stays smooth.
 */
export function spawnFxFromEvents(
  fx: FxState,
  events: readonly SimulationEvent[],
): void {
  if (events.length === 0) return

  let minedCount = 0
  for (let i = 0; i < events.length; i += 1) {
    if (events[i].type === 'block-mined') minedCount += 1
  }
  const reducedMinedDetail = minedCount > 4

  const seenDigCells = new Set<string>()
  const seenBuildIds = new Set<string>()
  let digHitsSpawned = 0
  let buildHitsSpawned = 0
  let landingsSpawned = 0

  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    switch (event.type) {
      case 'dig-hit': {
        if (digHitsSpawned >= MAX_DIG_HITS_PER_BATCH) break
        const key = `${event.position.x},${event.position.y}`
        if (seenDigCells.has(key)) break
        seenDigCells.add(key)
        digHitsSpawned += 1
        spawnDigHit(fx, event.position.x, event.position.y, event.block)
        break
      }
      case 'block-mined':
        spawnBlockMined(
          fx,
          event.position.x,
          event.position.y,
          event.block,
          event.isMineral,
          reducedMinedDetail,
        )
        break
      case 'build-hit': {
        if (buildHitsSpawned >= MAX_BUILD_HITS_PER_BATCH) break
        if (seenBuildIds.has(event.buildingId)) break
        seenBuildIds.add(event.buildingId)
        buildHitsSpawned += 1
        const def = BUILDING_DEFINITIONS[event.buildingType]
        spawnBuildHit(
          fx,
          event.position.x,
          event.position.y,
          def.width,
          def.height,
          BUILDING_COLORS[event.buildingType],
        )
        break
      }
      case 'building-completed':
        spawnBuildingCompleted(
          fx,
          event.position.x,
          event.position.y,
          event.width,
          event.height,
          BUILDING_COLORS[event.buildingType],
        )
        break
      case 'dwarf-landed':
        if (landingsSpawned >= MAX_LANDINGS_PER_BATCH) break
        landingsSpawned += 1
        spawnDwarfLanded(
          fx,
          event.position.x,
          event.position.y,
          event.fallDistance,
        )
        break
      case 'shipment-dispatched':
        spawnShipmentDispatched(fx, event.position.x, event.position.y)
        break
      case 'freight-transferred':
        spawnFreightTransferred(
          fx,
          event.from,
          event.path,
          event.to,
          event.count,
        )
        break
      case 'workshop-produced':
        spawnWorkshopProduced(fx, event.position.x, event.position.y)
        break
      case 'block-deposited':
        spawnBlockDeposited(
          fx,
          event.position.x,
          event.position.y,
          event.block,
          event.count,
        )
        break
    }
  }
}

/**
 * Advances all active particles, freight pulses, and micro-popups by `dt`
 * seconds, deactivating expired slots in place.
 */
export function stepFx(fx: FxState, dt: number): void {
  if (!(dt > 0)) return

  let activeParticles = 0
  for (let i = 0; i < fx.particles.length; i += 1) {
    const p = fx.particles[i]
    if (!p.active) continue
    p.age += dt
    if (p.age >= p.life) {
      p.active = false
      continue
    }
    const damping = p.drag > 0 ? Math.exp(-p.drag * dt) : 1
    p.vx *= damping
    p.vy = (p.vy + p.gravity * dt) * damping
    p.x += p.vx * dt
    p.y += p.vy * dt
    p.rotation += p.spin * dt
    activeParticles += 1
  }
  fx.activeParticleCount = activeParticles

  let activeFreight = 0
  for (let i = 0; i < fx.freightPulses.length; i += 1) {
    const pulse = fx.freightPulses[i]
    if (!pulse.active) continue
    pulse.age += dt
    if (pulse.age >= pulse.duration) {
      pulse.active = false
      continue
    }
    const progress = pulse.duration > 0 ? pulse.age / pulse.duration : 1
    pulse.position = freightPathPosition(
      pulse.waypoints,
      progress,
      pulse.cumulativeLengths,
      pulse.totalLength,
    )
    pulse.trailAccum += dt
    if (pulse.trailAccum >= FREIGHT_TRAIL_INTERVAL) {
      pulse.trailAccum %= FREIGHT_TRAIL_INTERVAL
      spawnParticle(fx, {
        kind: 'spark',
        x: pulse.position.x + randomRange(fx, -0.06, 0.06),
        y: pulse.position.y + randomRange(fx, -0.06, 0.06),
        zOffset: 0.03,
        vx: randomRange(fx, -0.3, 0.3),
        vy: randomRange(fx, 0.2, 0.6),
        gravity: 0,
        drag: 2.0,
        size: 0.1,
        rotation: 0,
        spin: 0,
        life: 0.28,
        color: '#ffd178',
      })
    }
    activeFreight += 1
  }
  fx.activeFreightCount = activeFreight

  let activePopups = 0
  for (let i = 0; i < fx.popups.length; i += 1) {
    const popup = fx.popups[i]
    if (!popup.active) continue
    popup.age += dt
    if (popup.age >= popup.life) {
      popup.active = false
      continue
    }
    popup.y += popup.vy * dt
    popup.vy *= Math.exp(-1.5 * dt)
    activePopups += 1
  }
  fx.activePopupCount = activePopups
}
