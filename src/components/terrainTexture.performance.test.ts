import { describe, expect, it } from 'vitest'
import { clearCell, generateWorld } from '../game/generation'
import { fillTerrainTexels, terrainBufferLength } from './terrainTexture'

// Deliberately coarse so slower CI hardware does not make this benchmark
// flaky: the real cost is under a millisecond per incremental refill, and a
// refill only happens when the cells change (one per mining tick, not per
// frame).
const REFILL_BUDGET_MS = 500
const REFILLS = 20

describe('terrain texture refill performance', () => {
  it('refills incremental mining ticks well inside a tick', () => {
    let world = generateWorld('terrain-texture-perf', 1, 0)
    const out = new Uint8Array(terrainBufferLength(world.width, world.height))

    // Warm up so the first fill does not pay for JIT compilation.
    fillTerrainTexels(world, out)

    const started = performance.now()
    for (let index = 0; index < REFILLS; index += 1) {
      // Mine a cell each tick (alternating surface and underground columns).
      const x = 10 + index * 2
      const y =
        index % 4 === 0
          ? world.surfaceHeights[x]
          : Math.max(1, world.surfaceHeights[x] - 6)
      world = clearCell(world, { x, y })
      const stats = fillTerrainTexels(world, out)
      expect(stats.mode).toBe('incremental')
    }
    const elapsed = performance.now() - started

    console.info(
      JSON.stringify({
        benchmark: 'terrain-texture-incremental-refill',
        refills: REFILLS,
        elapsedMs: Number(elapsed.toFixed(2)),
        avgMsPerRefill: Number((elapsed / REFILLS).toFixed(4)),
      }),
    )

    expect(elapsed).toBeLessThan(REFILL_BUDGET_MS)
    expect(out.length).toBe(terrainBufferLength(world.width, world.height))
  })

  it('keeps full-world refills inside the refill budget', () => {
    const world = generateWorld('terrain-texture-perf-full', 1, 0)
    const out = new Uint8Array(terrainBufferLength(world.width, world.height))

    fillTerrainTexels(world, out, { forceFull: true })

    const started = performance.now()
    for (let index = 0; index < REFILLS; index += 1) {
      fillTerrainTexels(world, out, { forceFull: true })
    }
    const elapsed = performance.now() - started

    console.info(
      JSON.stringify({
        benchmark: 'terrain-texture-full-refill',
        refills: REFILLS,
        elapsedMs: Number(elapsed.toFixed(2)),
        avgMsPerRefill: Number((elapsed / REFILLS).toFixed(4)),
      }),
    )

    expect(elapsed).toBeLessThan(REFILL_BUDGET_MS)
  })
})
