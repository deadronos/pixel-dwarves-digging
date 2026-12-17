import { describe, expect, it } from 'vitest'
import {
  createThroughputTracker,
  formatThroughputRate,
  getThroughputSummary,
  sampleThroughput,
  THROUGHPUT_BUCKET_COUNT,
  THROUGHPUT_BUCKET_TICKS,
  type ThroughputSample,
} from './throughputTracker'

function makeSample(
  overrides: Partial<ThroughputSample> = {},
): ThroughputSample {
  return {
    runNumber: 1,
    seed: 'seed-1',
    tick: 0,
    totalCleared: 0,
    stone: 10,
    activeDwarves: 2,
    totalDwarves: 4,
    ...overrides,
  }
}

describe('throughputTracker', () => {
  it('initializes at tick 0 without division-by-zero and reports live dwarf activity', () => {
    const tracker = createThroughputTracker(
      makeSample({ tick: 0, activeDwarves: 3, totalDwarves: 4 }),
    )
    const summary = getThroughputSummary(tracker)

    expect(summary.blocksPerMin).toBe(0)
    expect(summary.stonePerMin).toBe(0)
    expect(summary.activePercent).toBe(75)
    expect(summary.idlePercent).toBe(25)
    expect(summary.sampleTicks).toBe(0)
    expect(summary.sparklinePoints).toEqual([])
  })

  it('handles zero dwarves gracefully', () => {
    const tracker = createThroughputTracker(
      makeSample({ activeDwarves: 0, totalDwarves: 0 }),
    )
    const summary = getThroughputSummary(tracker)

    expect(summary.activePercent).toBe(0)
    expect(summary.idlePercent).toBe(0)
  })

  it('computes blocksPerMin, positive and negative stonePerMin, and weighted activity', () => {
    let tracker = createThroughputTracker(
      makeSample({ tick: 0, totalCleared: 0, stone: 20, activeDwarves: 4 }),
    )

    // 30 ticks (3 s at 1×): 3 blocks cleared -> 60 blocks/min; +5 stone -> +100 stone/min; 100% active
    tracker = sampleThroughput(
      tracker,
      makeSample({ tick: 30, totalCleared: 3, stone: 25, activeDwarves: 4 }),
    )
    // Next 30 ticks: 1 block cleared -> 20 blocks/min; -7 stone -> -140 stone/min; 50% active
    tracker = sampleThroughput(
      tracker,
      makeSample({ tick: 60, totalCleared: 4, stone: 18, activeDwarves: 2 }),
    )

    const summary = getThroughputSummary(tracker)
    // Total over 60 ticks (6 s): 4 blocks -> 40/min; -2 stone -> -20/min; avg active = (100 + 50) / 2 = 75%
    expect(summary.sampleTicks).toBe(60)
    expect(summary.blocksPerMin).toBeCloseTo(40, 5)
    expect(summary.stonePerMin).toBeCloseTo(-20, 5)
    expect(summary.activePercent).toBe(75)
    expect(summary.idlePercent).toBe(25)
    expect(summary.bucketRates).toEqual([60, 20])
    expect(summary.peakBlocksPerMin).toBe(60)
    expect(summary.sparklinePoints[0]).toBeCloseTo(1, 5)
    expect(summary.sparklinePoints[1]).toBeCloseTo(1 / 3, 5)
  })

  it('splits multi-tick jumps across bucket boundaries proportionally', () => {
    let tracker = createThroughputTracker(
      makeSample({ tick: 28, totalCleared: 0, stone: 10 }),
    )
    // 4× speed step from tick 28 to 32 (2 ticks in bucket 0, 2 ticks in bucket 1)
    tracker = sampleThroughput(
      tracker,
      makeSample({ tick: 32, totalCleared: 4, stone: 14 }),
    )

    expect(tracker.buckets).toHaveLength(2)
    expect(tracker.buckets[0]).toMatchObject({
      bucketIndex: 0,
      ticksSpan: 2,
      clearedDelta: 2,
      stoneDelta: 2,
    })
    expect(tracker.buckets[1]).toMatchObject({
      bucketIndex: 1,
      ticksSpan: 2,
      clearedDelta: 2,
      stoneDelta: 2,
    })
  })

  it('rolls the bounded ring buffer after 600 ticks and drops stale buckets', () => {
    let tracker = createThroughputTracker(
      makeSample({ tick: 0, totalCleared: 0, stone: 0 }),
    )
    let cleared = 0
    let stone = 0

    // First 20 buckets (ticks 0..600): high output (6 blocks/bucket = 120/min)
    for (let i = 1; i <= THROUGHPUT_BUCKET_COUNT; i += 1) {
      cleared += 6
      stone += 6
      tracker = sampleThroughput(
        tracker,
        makeSample({
          tick: i * THROUGHPUT_BUCKET_TICKS,
          totalCleared: cleared,
          stone,
        }),
      )
    }

    expect(tracker.buckets).toHaveLength(THROUGHPUT_BUCKET_COUNT)
    expect(getThroughputSummary(tracker).blocksPerMin).toBeCloseTo(120, 5)

    // Advance another 20 buckets with lower output (1 block/bucket = 20/min)
    for (
      let i = THROUGHPUT_BUCKET_COUNT + 1;
      i <= THROUGHPUT_BUCKET_COUNT * 2;
      i += 1
    ) {
      cleared += 1
      stone -= 1
      tracker = sampleThroughput(
        tracker,
        makeSample({
          tick: i * THROUGHPUT_BUCKET_TICKS,
          totalCleared: cleared,
          stone,
        }),
      )
    }

    const summary = getThroughputSummary(tracker)
    expect(tracker.buckets).toHaveLength(THROUGHPUT_BUCKET_COUNT)
    expect(summary.sampleTicks).toBe(
      THROUGHPUT_BUCKET_COUNT * THROUGHPUT_BUCKET_TICKS,
    )
    expect(summary.blocksPerMin).toBeCloseTo(20, 5)
    expect(summary.stonePerMin).toBeCloseTo(-20, 5)
    expect(summary.sparklinePoints).toHaveLength(THROUGHPUT_BUCKET_COUNT)
    expect(summary.peakBlocksPerMin).toBeCloseTo(20, 5)
    expect(summary.runPeakBlocksPerMin).toBeCloseTo(120, 5)
  })

  it('caps large tick jumps to the bounded ring buffer size', () => {
    let tracker = createThroughputTracker(makeSample({ tick: 0 }))
    tracker = sampleThroughput(
      tracker,
      makeSample({ tick: 10_000, totalCleared: 500, stone: 100 }),
    )

    expect(tracker.buckets).toHaveLength(THROUGHPUT_BUCKET_COUNT)
    const summary = getThroughputSummary(tracker)
    expect(summary.sampleTicks).toBeGreaterThanOrEqual(
      (THROUGHPUT_BUCKET_COUNT - 1) * THROUGHPUT_BUCKET_TICKS,
    )
    expect(summary.sampleTicks).toBeLessThanOrEqual(
      THROUGHPUT_BUCKET_COUNT * THROUGHPUT_BUCKET_TICKS,
    )
    expect(summary.blocksPerMin).toBeCloseTo(30, 5)
  })

  it('normalizes all-zero rates to 0 without NaN', () => {
    let tracker = createThroughputTracker(makeSample({ tick: 0 }))
    tracker = sampleThroughput(tracker, makeSample({ tick: 30 }))
    tracker = sampleThroughput(tracker, makeSample({ tick: 60 }))

    const summary = getThroughputSummary(tracker)
    expect(summary.peakBlocksPerMin).toBe(0)
    expect(summary.sparklinePoints).toEqual([0, 0])
  })

  it('resets cleanly on newRun/prestige, seed change, tick regression, or cleared regression', () => {
    let tracker = createThroughputTracker(
      makeSample({ runNumber: 1, seed: 'alpha', tick: 0, totalCleared: 0 }),
    )
    tracker = sampleThroughput(
      tracker,
      makeSample({ runNumber: 1, seed: 'alpha', tick: 60, totalCleared: 10 }),
    )
    expect(tracker.buckets.length).toBeGreaterThan(0)

    // Run increment (newRun / prestige)
    const nextRun = sampleThroughput(
      tracker,
      makeSample({ runNumber: 2, seed: 'beta', tick: 0, totalCleared: 0 }),
    )
    expect(nextRun.buckets).toEqual([])
    expect(nextRun.lastTick).toBe(0)
    expect(getThroughputSummary(nextRun).runPeakBlocksPerMin).toBe(0)

    // Seed change at same runNumber (resetProgress / import)
    const newSeed = sampleThroughput(
      tracker,
      makeSample({ runNumber: 1, seed: 'gamma', tick: 120, totalCleared: 5 }),
    )
    expect(newSeed.buckets).toEqual([])
    expect(newSeed.seed).toBe('gamma')

    // Tick regression (save import)
    const regressedTick = sampleThroughput(
      tracker,
      makeSample({ runNumber: 1, seed: 'alpha', tick: 20, totalCleared: 3 }),
    )
    expect(regressedTick.buckets).toEqual([])
    expect(regressedTick.lastTick).toBe(20)

    // Cleared regression
    const regressedCleared = sampleThroughput(
      tracker,
      makeSample({ runNumber: 1, seed: 'alpha', tick: 90, totalCleared: 2 }),
    )
    expect(regressedCleared.buckets).toEqual([])
  })

  it('returns the same reference on identical duplicate tick and does not fabricate rates', () => {
    const tracker = createThroughputTracker(
      makeSample({ tick: 10, activeDwarves: 1 }),
    )
    const same = sampleThroughput(
      tracker,
      makeSample({ tick: 10, activeDwarves: 1 }),
    )
    expect(same).toBe(tracker)

    const updatedDwarves = sampleThroughput(
      tracker,
      makeSample({ tick: 10, activeDwarves: 3 }),
    )
    expect(updatedDwarves.buckets).toEqual([])
    expect(getThroughputSummary(updatedDwarves).activePercent).toBe(75)
  })

  it('formats throughput rates cleanly including signed negative stone flow and near-zero', () => {
    expect(formatThroughputRate(0)).toBe('0/min')
    expect(formatThroughputRate(-0)).toBe('0/min')
    expect(formatThroughputRate(-0.01, true)).toBe('0/min')
    expect(formatThroughputRate(12.34)).toBe('12.3/min')
    expect(formatThroughputRate(12.34, true)).toBe('+12.3/min')
    expect(formatThroughputRate(-7.5, true)).toBe('-7.5/min')
    expect(formatThroughputRate(142.8, true)).toBe('+143/min')
  })
})
