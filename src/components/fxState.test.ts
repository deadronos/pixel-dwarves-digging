import { describe, expect, it, vi } from 'vitest'
import { BLOCK_COLORS } from '../game/content'
import type { SimulationEvent } from '../game/events'
import { popupDisplayColor, renderPopupPixels } from './fxPopupArt'
import { createPopupTextureCache } from './fxPopupTexture'
import {
  buildFreightWaypoints,
  createFxState,
  formatBlockPopupLabel,
  freightPathPosition,
  hasActiveFx,
  MAX_DIG_HITS_PER_BATCH,
  MAX_FREIGHT_PULSES,
  MAX_PARTICLES,
  MAX_POPUPS,
  particleScaleAt,
  popupOpacityAt,
  resetFx,
  spawnFxFromEvents,
  stepFx,
} from './fxState'

describe('fxState simulation and pooling', () => {
  it('starts inactive with pre-allocated bounded pools', () => {
    const fx = createFxState()
    expect(hasActiveFx(fx)).toBe(false)
    expect(fx.particles).toHaveLength(MAX_PARTICLES)
    expect(fx.freightPulses).toHaveLength(MAX_FREIGHT_PULSES)
    expect(fx.popups).toHaveLength(MAX_POPUPS)
    expect(fx.activeParticleCount).toBe(0)
    expect(fx.activeFreightCount).toBe(0)
    expect(fx.activePopupCount).toBe(0)
  })

  it('spawns golden pickaxe sparks and block chips on dig-hit', () => {
    const fx = createFxState(42)
    spawnFxFromEvents(fx, [
      {
        type: 'dig-hit',
        tick: 1,
        dwarfId: 'dwarf-1',
        position: { x: 10, y: 20 },
        block: 'stone',
        progress: 2,
        duration: 7,
      },
    ])

    expect(hasActiveFx(fx)).toBe(true)
    const active = fx.particles.filter((p) => p.active)
    const sparks = active.filter((p) => p.kind === 'spark')
    const chips = active.filter((p) => p.kind === 'chip')
    expect(sparks.length).toBeGreaterThanOrEqual(4)
    expect(chips.length).toBeGreaterThanOrEqual(1)
    expect(chips.length).toBeLessThanOrEqual(2)
    expect(chips[0].color).toBe(BLOCK_COLORS.stone)
    expect(fx.activePopupCount).toBe(0)
  })

  it('spawns crumble chips on common block-mined without popup', () => {
    const fx = createFxState(7)
    spawnFxFromEvents(fx, [
      {
        type: 'block-mined',
        tick: 2,
        dwarfId: 'dwarf-1',
        position: { x: 5, y: 8 },
        block: 'dirt',
        isMineral: false,
      },
    ])

    const active = fx.particles.filter((p) => p.active)
    expect(active.length).toBeGreaterThanOrEqual(6)
    expect(active.every((p) => p.kind === 'chip' && p.gravity < 0)).toBe(true)
    expect(fx.activePopupCount).toBe(0)
  })

  it('spawns shimmer burst and floating popup on mineral block-mined', () => {
    const fx = createFxState(11)
    spawnFxFromEvents(fx, [
      {
        type: 'block-mined',
        tick: 3,
        dwarfId: 'dwarf-2',
        position: { x: 12, y: 14 },
        block: 'relic',
        isMineral: true,
      },
    ])

    const active = fx.particles.filter((p) => p.active)
    expect(active.some((p) => p.kind === 'chip')).toBe(true)
    expect(active.some((p) => p.kind === 'shimmer')).toBe(true)
    expect(fx.activePopupCount).toBe(1)
    const popup = fx.popups.find((p) => p.active)
    expect(popup?.text).toBe('+1 RELIC')
    expect(popup?.priority).toBe(true)
    expect(popup?.color).toBe(BLOCK_COLORS.relic)
  })

  it('spawns warm sparks on build-hit and expanding celebration puff on building-completed', () => {
    const fx = createFxState(3)
    spawnFxFromEvents(fx, [
      {
        type: 'build-hit',
        tick: 4,
        dwarfId: 'dwarf-1',
        position: { x: 20, y: 30 },
        buildingId: 'b-1',
        buildingType: 'depot',
      },
    ])
    expect(fx.activeParticleCount).toBeGreaterThan(0)

    resetFx(fx)
    spawnFxFromEvents(fx, [
      {
        type: 'building-completed',
        tick: 5,
        buildingId: 'b-1',
        buildingType: 'outpost',
        position: { x: 20, y: 30 },
        width: 2,
        height: 2,
      },
    ])

    const active = fx.particles.filter((p) => p.active)
    expect(active.some((p) => p.kind === 'dust')).toBe(true)
    expect(active.some((p) => p.kind === 'shimmer')).toBe(true)
  })

  it('spawns ground dust puffs on dwarf-landed', () => {
    const fx = createFxState(5)
    spawnFxFromEvents(fx, [
      {
        type: 'dwarf-landed',
        tick: 6,
        dwarfId: 'dwarf-3',
        position: { x: 15, y: 12 },
        fallDistance: 3,
      },
    ])

    const active = fx.particles.filter((p) => p.active)
    expect(active.length).toBeGreaterThanOrEqual(4)
    expect(active.every((p) => p.kind === 'dust')).toBe(true)
    expect(active[0].y).toBeGreaterThanOrEqual(12.05)
    expect(active[0].y).toBeLessThanOrEqual(12.25)
  })

  it('spawns rising crate and gold shimmer on shipment-dispatched', () => {
    const fx = createFxState(9)
    spawnFxFromEvents(fx, [
      {
        type: 'shipment-dispatched',
        tick: 7,
        position: { x: 40, y: 50 },
        count: 10,
        buildingId: 'stockpile-1',
      },
    ])

    const active = fx.particles.filter((p) => p.active)
    const crates = active.filter((p) => p.kind === 'crate')
    expect(crates).toHaveLength(2)
    expect(crates[0].vy).toBeGreaterThan(0)
    expect(active.some((p) => p.kind === 'shimmer')).toBe(true)
  })

  it('spawns moving freight pulse with trail sparks along event.path', () => {
    const fx = createFxState(13)
    spawnFxFromEvents(fx, [
      {
        type: 'freight-transferred',
        tick: 8,
        from: { x: 10, y: 20 },
        to: { x: 14, y: 20 },
        path: [
          { x: 10, y: 20 },
          { x: 12, y: 20 },
          { x: 14, y: 20 },
        ],
        count: 6,
      },
    ])

    expect(fx.activeFreightCount).toBe(1)
    const pulse = fx.freightPulses.find((p) => p.active)
    expect(pulse?.position).toEqual({ x: 10.5, y: 20.5 })

    // Step halfway through pulse duration and verify movement + trail sparks.
    const halfLife = (pulse?.duration ?? 0.5) * 0.5
    stepFx(fx, halfLife)
    expect(pulse?.active).toBe(true)
    expect(pulse?.position.x).toBeGreaterThan(10.5)
    expect(pulse?.position.x).toBeLessThan(14.5)
    expect(fx.activeParticleCount).toBeGreaterThan(0)
  })

  it('spawns chimney smoke and warm gear sparks on workshop-produced', () => {
    const fx = createFxState(15)
    spawnFxFromEvents(fx, [
      {
        type: 'workshop-produced',
        tick: 9,
        position: { x: 30, y: 40 },
        buildingId: 'outpost-1',
        input: 'dirt',
        inputCount: 3,
        outputCount: 1,
      },
    ])

    const active = fx.particles.filter((p) => p.active)
    expect(active.some((p) => p.kind === 'dust' && p.vy > 0)).toBe(true)
    expect(active.some((p) => p.kind === 'gear' && p.spin !== 0)).toBe(true)
  })

  it('spawns floating micro-popups on block-deposited and staggers overlapping ones', () => {
    const fx = createFxState(17)
    spawnFxFromEvents(fx, [
      {
        type: 'block-deposited',
        tick: 10,
        dwarfId: 'dwarf-1',
        position: { x: 50, y: 60 },
        buildingId: 'stockpile-1',
        block: 'iron',
        count: 3,
      },
      {
        type: 'block-deposited',
        tick: 10,
        dwarfId: 'dwarf-2',
        position: { x: 50, y: 60 },
        buildingId: 'stockpile-1',
        block: 'stone',
        count: 4,
      },
    ])

    expect(fx.activePopupCount).toBe(2)
    const popups = fx.popups.filter((p) => p.active)
    expect(popups.map((p) => p.text)).toEqual(['+3 IRON', '+4 STONE'])
    expect(popups[0].priority).toBe(true)
    expect(popups[1].priority).toBe(false)
    expect(popups[1].y).toBeGreaterThan(popups[0].y)
  })

  it('expires all active FX cleanly and drops hasActiveFx to false', () => {
    const fx = createFxState(21)
    spawnFxFromEvents(fx, [
      {
        type: 'dig-hit',
        tick: 1,
        dwarfId: 'd1',
        position: { x: 2, y: 2 },
        block: 'stone',
        progress: 1,
        duration: 5,
      },
      {
        type: 'block-mined',
        tick: 1,
        dwarfId: 'd1',
        position: { x: 3, y: 2 },
        block: 'crystal',
        isMineral: true,
      },
      {
        type: 'freight-transferred',
        tick: 1,
        from: { x: 1, y: 1 },
        to: { x: 5, y: 1 },
        path: [
          { x: 1, y: 1 },
          { x: 5, y: 1 },
        ],
        count: 5,
      },
    ])

    expect(hasActiveFx(fx)).toBe(true)
    // Zero and negative steps should be no-ops.
    stepFx(fx, 0)
    stepFx(fx, -0.5)
    expect(hasActiveFx(fx)).toBe(true)

    // Step incrementally in 50ms slices up to 2.5s so freight trails also spawn and expire.
    for (let i = 0; i < 50; i += 1) {
      stepFx(fx, 0.05)
    }

    expect(hasActiveFx(fx)).toBe(false)
    expect(fx.activeParticleCount).toBe(0)
    expect(fx.activeFreightCount).toBe(0)
    expect(fx.activePopupCount).toBe(0)
  })

  it('caps particle, freight, and popup pools and preserves priority popups', () => {
    const fx = createFxState(99)
    const events: SimulationEvent[] = []

    for (let i = 0; i < 200; i += 1) {
      events.push({
        type: 'block-mined',
        tick: 1,
        dwarfId: 'd1',
        position: { x: i % 40, y: Math.floor(i / 40) },
        block: 'stone',
        isMineral: false,
      })
    }
    for (let i = 0; i < 20; i += 1) {
      events.push({
        type: 'freight-transferred',
        tick: 1,
        from: { x: 1, y: 1 },
        to: { x: 10, y: 1 },
        path: [
          { x: 1, y: 1 },
          { x: 10, y: 1 },
        ],
        count: 4,
      })
    }
    // Fill popup pool with priority mineral popup first, then spam common deposits.
    events.push({
      type: 'block-mined',
      tick: 1,
      dwarfId: 'd1',
      position: { x: 5, y: 5 },
      block: 'relic',
      isMineral: true,
    })
    for (let i = 0; i < 30; i += 1) {
      events.push({
        type: 'block-deposited',
        tick: 1,
        dwarfId: 'd2',
        position: { x: i * 3, y: 20 },
        buildingId: 's1',
        block: 'stone',
        count: 2,
      })
    }

    spawnFxFromEvents(fx, events)

    expect(fx.activeParticleCount).toBe(MAX_PARTICLES)
    expect(fx.particles).toHaveLength(MAX_PARTICLES)
    expect(fx.activeFreightCount).toBe(MAX_FREIGHT_PULSES)
    expect(fx.activePopupCount).toBe(MAX_POPUPS)
    expect(fx.popups.some((p) => p.active && p.text === '+1 RELIC')).toBe(true)
  })

  it('deduplicates and throttles 4x-speed hit bursts within a single batch', () => {
    const fx = createFxState(31)
    const batch: SimulationEvent[] = []
    // Four identical dig-hits at the same cell (e.g. 4x speed ticks) plus many extra cells.
    for (let i = 0; i < 4; i += 1) {
      batch.push({
        type: 'dig-hit',
        tick: i + 1,
        dwarfId: 'd1',
        position: { x: 4, y: 4 },
        block: 'stone',
        progress: i + 1,
        duration: 7,
      })
    }
    for (let i = 0; i < 20; i += 1) {
      batch.push({
        type: 'dig-hit',
        tick: 1,
        dwarfId: `d-${i}`,
        position: { x: 10 + i, y: 4 },
        block: 'stone',
        progress: 1,
        duration: 7,
      })
    }

    spawnFxFromEvents(fx, batch)
    // At most MAX_DIG_HITS_PER_BATCH bursts (each burst is at most 6 particles).
    expect(fx.activeParticleCount).toBeLessThanOrEqual(
      MAX_DIG_HITS_PER_BATCH * 6,
    )
  })

  it('resets all active FX on world reset', () => {
    const fx = createFxState(1)
    spawnFxFromEvents(fx, [
      {
        type: 'block-mined',
        tick: 1,
        dwarfId: 'd1',
        position: { x: 8, y: 8 },
        block: 'iron',
        isMineral: true,
      },
      {
        type: 'freight-transferred',
        tick: 1,
        from: { x: 1, y: 1 },
        to: { x: 6, y: 1 },
        path: [
          { x: 1, y: 1 },
          { x: 6, y: 1 },
        ],
        count: 3,
      },
    ])
    expect(hasActiveFx(fx)).toBe(true)

    resetFx(fx, 999)
    expect(hasActiveFx(fx)).toBe(false)
    expect(fx.activeParticleCount).toBe(0)
    expect(fx.activeFreightCount).toBe(0)
    expect(fx.activePopupCount).toBe(0)
    expect(fx.particles.every((p) => !p.active)).toBe(true)
    expect(fx.freightPulses.every((p) => !p.active)).toBe(true)
    expect(fx.popups.every((p) => !p.active)).toBe(true)
  })

  it('interpolates freight path smoothly by arc length across uneven segments', () => {
    const waypoints = buildFreightWaypoints(
      { x: 0, y: 0 },
      [
        { x: 0, y: 0 },
        { x: 2, y: 0 },
        { x: 2, y: 6 },
      ],
      { x: 2, y: 6 },
    )
    // Segment 1 length = 2, segment 2 length = 6, total = 8.
    expect(waypoints).toEqual([
      { x: 0.5, y: 0.5 },
      { x: 2.5, y: 0.5 },
      { x: 2.5, y: 6.5 },
    ])

    expect(freightPathPosition(waypoints, 0)).toEqual({ x: 0.5, y: 0.5 })
    expect(freightPathPosition(waypoints, 1)).toEqual({ x: 2.5, y: 6.5 })
    // At progress 0.25 (distance 2 of 8), reaches the corner exactly.
    expect(freightPathPosition(waypoints, 0.25)).toEqual({ x: 2.5, y: 0.5 })
    // At progress 0.5 (distance 4 of 8), 2 units up segment 2.
    expect(freightPathPosition(waypoints, 0.5)).toEqual({ x: 2.5, y: 2.5 })
    // Clamps out-of-range progress and handles degenerate paths.
    expect(freightPathPosition(waypoints, -1)).toEqual({ x: 0.5, y: 0.5 })
    expect(freightPathPosition(waypoints, 2)).toEqual({ x: 2.5, y: 6.5 })
    expect(freightPathPosition([{ x: 3, y: 4 }], 0.5)).toEqual({ x: 3, y: 4 })
    expect(freightPathPosition([], 0.5)).toEqual({ x: 0, y: 0 })
  })

  it('computes particle scale and popup opacity curves across lifetimes', () => {
    const fx = createFxState(5)
    spawnFxFromEvents(fx, [
      {
        type: 'block-mined',
        tick: 1,
        dwarfId: 'd1',
        position: { x: 4, y: 4 },
        block: 'relic',
        isMineral: true,
      },
    ])
    const particle = fx.particles.find((p) => p.active)
    const popup = fx.popups.find((p) => p.active)
    expect(particle).toBeDefined()
    expect(popup).toBeDefined()
    if (!particle || !popup) return

    expect(particleScaleAt(particle)).toBeGreaterThan(0)
    expect(popupOpacityAt(popup)).toBe(1)

    stepFx(fx, popup.life * 0.85)
    expect(popupOpacityAt(popup)).toBeCloseTo(0.5, 2)
    expect(formatBlockPopupLabel('iron', 3)).toBe('+3 IRON')
  })
})

describe('fxPopupArt and fxPopupTexture', () => {
  it('renders crisp pixel bitmap text with dark outline and lifts dark block colors', () => {
    const pixels = renderPopupPixels('+1 RELIC', BLOCK_COLORS.relic)
    expect(pixels.width).toBeGreaterThan(20)
    expect(pixels.height).toBe(7)
    expect(pixels.data.length).toBe(pixels.width * pixels.height * 4)

    let hasOutline = false
    let hasOpaqueText = false
    for (let i = 0; i < pixels.data.length; i += 4) {
      const a = pixels.data[i + 3]
      if (a === 255) {
        if (
          pixels.data[i] === 11 &&
          pixels.data[i + 1] === 15 &&
          pixels.data[i + 2] === 17
        ) {
          hasOutline = true
        } else {
          hasOpaqueText = true
        }
      }
    }
    expect(hasOutline).toBe(true)
    expect(hasOpaqueText).toBe(true)
    expect(popupDisplayColor('coal')).not.toBe(BLOCK_COLORS.coal)
    expect(popupDisplayColor('relic')).toBe(BLOCK_COLORS.relic)
  })

  it('caches, LRU-evicts, and disposes popup DataTextures cleanly', () => {
    const cache = createPopupTextureCache(2)
    const first = cache.get('+1 RELIC', '#eec94d')
    const firstAgain = cache.get('+1 RELIC', '#eec94d')
    expect(firstAgain).toBe(first)

    const disposeSpy = vi.spyOn(first.texture, 'dispose')
    const second = cache.get('+3 IRON', '#bf623d')
    const secondDisposeSpy = vi.spyOn(second.texture, 'dispose')

    // Adding a 3rd entry evicts the oldest ('+1 RELIC').
    const third = cache.get('+2 COAL', '#8385a3')
    const thirdDisposeSpy = vi.spyOn(third.texture, 'dispose')

    expect(cache.size()).toBe(2)
    expect(disposeSpy).toHaveBeenCalledTimes(1)

    cache.dispose()
    expect(secondDisposeSpy).toHaveBeenCalledTimes(1)
    expect(thirdDisposeSpy).toHaveBeenCalledTimes(1)
    expect(cache.size()).toBe(0)
  })
})
