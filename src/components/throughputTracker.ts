import { SIMULATION_TICK_MS } from '../game/state'

/** Simulation ticks per minute at 1× speed (600 ticks at 100 ms/tick). */
export const TICKS_PER_MINUTE = Math.round(60_000 / SIMULATION_TICK_MS)

/** Each sparkline bucket aggregates 30 ticks (3 s at 1×). */
export const THROUGHPUT_BUCKET_TICKS = 30

/** Bounded ring buffer of 20 buckets = 600 ticks (60 s at 1×). */
export const THROUGHPUT_BUCKET_COUNT = 20

const WINDOW_TICKS = THROUGHPUT_BUCKET_TICKS * THROUGHPUT_BUCKET_COUNT

export type ThroughputSample = {
  runNumber: number
  seed: string
  tick: number
  totalCleared: number
  stone: number
  activeDwarves: number
  totalDwarves: number
}

export type ThroughputBucket = {
  bucketIndex: number
  ticksSpan: number
  clearedDelta: number
  stoneDelta: number
  activeWeightedSum: number
}

export type ThroughputTracker = {
  runNumber: number
  seed: string
  lastTick: number
  lastTotalCleared: number
  lastStone: number
  latestActiveDwarves: number
  latestTotalDwarves: number
  runPeakBlocksPerMin: number
  buckets: readonly ThroughputBucket[]
}

export type ThroughputSummary = {
  blocksPerMin: number
  stonePerMin: number
  activePercent: number
  idlePercent: number
  sampleTicks: number
  peakBlocksPerMin: number
  runPeakBlocksPerMin: number
  sparklinePoints: readonly number[]
  bucketRates: readonly number[]
}

function clampActiveRatio(activeDwarves: number, totalDwarves: number): number {
  if (totalDwarves <= 0) return 0
  return Math.min(1, Math.max(0, activeDwarves / totalDwarves))
}

/**
 * Creates a fresh rolling 60-second throughput tracker anchored at `sample`.
 */
export function createThroughputTracker(
  sample: ThroughputSample,
): ThroughputTracker {
  return {
    runNumber: sample.runNumber,
    seed: sample.seed,
    lastTick: sample.tick,
    lastTotalCleared: sample.totalCleared,
    lastStone: sample.stone,
    latestActiveDwarves: sample.activeDwarves,
    latestTotalDwarves: sample.totalDwarves,
    runPeakBlocksPerMin: 0,
    buckets: [],
  }
}

function shouldResetTracker(
  tracker: ThroughputTracker,
  sample: ThroughputSample,
): boolean {
  return (
    sample.runNumber !== tracker.runNumber ||
    sample.seed !== tracker.seed ||
    sample.tick < tracker.lastTick ||
    sample.totalCleared < tracker.lastTotalCleared
  )
}

/**
 * Records a simulation snapshot into the bounded ring buffer.
 * Resets automatically on run/seed changes or tick/progress regression.
 */
export function sampleThroughput(
  tracker: ThroughputTracker,
  sample: ThroughputSample,
): ThroughputTracker {
  if (shouldResetTracker(tracker, sample)) {
    return createThroughputTracker(sample)
  }

  if (sample.tick === tracker.lastTick) {
    if (
      sample.totalCleared === tracker.lastTotalCleared &&
      sample.stone === tracker.lastStone &&
      sample.activeDwarves === tracker.latestActiveDwarves &&
      sample.totalDwarves === tracker.latestTotalDwarves
    ) {
      return tracker
    }
    return {
      ...tracker,
      lastTotalCleared: sample.totalCleared,
      lastStone: sample.stone,
      latestActiveDwarves: sample.activeDwarves,
      latestTotalDwarves: sample.totalDwarves,
    }
  }

  const dt = sample.tick - tracker.lastTick
  const clearedDelta = sample.totalCleared - tracker.lastTotalCleared
  const stoneDelta = sample.stone - tracker.lastStone
  const activeRatio = clampActiveRatio(
    sample.activeDwarves,
    sample.totalDwarves,
  )

  const jumpedPastWindow = dt > WINDOW_TICKS
  let cursor = jumpedPastWindow ? sample.tick - WINDOW_TICKS : tracker.lastTick
  const nextBuckets: ThroughputBucket[] = jumpedPastWindow
    ? []
    : tracker.buckets.map((bucket) => ({ ...bucket }))

  while (cursor < sample.tick) {
    const bucketIndex = Math.floor(cursor / THROUGHPUT_BUCKET_TICKS)
    const bucketEnd = (bucketIndex + 1) * THROUGHPUT_BUCKET_TICKS
    const segmentEnd = Math.min(sample.tick, bucketEnd)
    const segmentTicks = segmentEnd - cursor
    const share = segmentTicks / dt

    const lastBucket = nextBuckets[nextBuckets.length - 1]
    if (lastBucket && lastBucket.bucketIndex === bucketIndex) {
      lastBucket.ticksSpan += segmentTicks
      lastBucket.clearedDelta += clearedDelta * share
      lastBucket.stoneDelta += stoneDelta * share
      lastBucket.activeWeightedSum += activeRatio * segmentTicks
    } else {
      nextBuckets.push({
        bucketIndex,
        ticksSpan: segmentTicks,
        clearedDelta: clearedDelta * share,
        stoneDelta: stoneDelta * share,
        activeWeightedSum: activeRatio * segmentTicks,
      })
    }

    cursor = segmentEnd
  }

  let runPeakBlocksPerMin = tracker.runPeakBlocksPerMin
  for (const bucket of nextBuckets) {
    if (bucket.ticksSpan >= THROUGHPUT_BUCKET_TICKS) {
      const bucketRate =
        (bucket.clearedDelta / bucket.ticksSpan) * TICKS_PER_MINUTE
      if (bucketRate > runPeakBlocksPerMin) {
        runPeakBlocksPerMin = bucketRate
      }
    }
  }

  const boundedBuckets =
    nextBuckets.length > THROUGHPUT_BUCKET_COUNT
      ? nextBuckets.slice(nextBuckets.length - THROUGHPUT_BUCKET_COUNT)
      : nextBuckets

  return {
    runNumber: sample.runNumber,
    seed: sample.seed,
    lastTick: sample.tick,
    lastTotalCleared: sample.totalCleared,
    lastStone: sample.stone,
    latestActiveDwarves: sample.activeDwarves,
    latestTotalDwarves: sample.totalDwarves,
    runPeakBlocksPerMin,
    buckets: boundedBuckets,
  }
}

/**
 * Computes rolling per-minute rates, dwarf activity %, and normalized [0..1]
 * sparkline points from the tracker's bounded ring buffer.
 */
export function getThroughputSummary(
  tracker: ThroughputTracker,
): ThroughputSummary {
  let sampleTicks = 0
  let totalClearedDelta = 0
  let totalStoneDelta = 0
  let totalActiveWeighted = 0

  for (const bucket of tracker.buckets) {
    sampleTicks += bucket.ticksSpan
    totalClearedDelta += bucket.clearedDelta
    totalStoneDelta += bucket.stoneDelta
    totalActiveWeighted += bucket.activeWeightedSum
  }

  const blocksPerMin =
    sampleTicks > 0 ? (totalClearedDelta / sampleTicks) * TICKS_PER_MINUTE : 0
  const stonePerMin =
    sampleTicks > 0 ? (totalStoneDelta / sampleTicks) * TICKS_PER_MINUTE : 0

  let activePercent = 0
  let idlePercent = 0
  if (sampleTicks > 0) {
    activePercent = Math.round((totalActiveWeighted / sampleTicks) * 100)
    idlePercent = Math.max(0, 100 - activePercent)
  } else if (tracker.latestTotalDwarves > 0) {
    activePercent = Math.round(
      clampActiveRatio(
        tracker.latestActiveDwarves,
        tracker.latestTotalDwarves,
      ) * 100,
    )
    idlePercent = Math.max(0, 100 - activePercent)
  }

  // Prefer completed buckets once at least one exists so a 1-tick leading
  // bucket cannot create a visual spike; fall back to the live bucket early on.
  const completedBuckets = tracker.buckets.filter(
    (bucket) => bucket.ticksSpan >= THROUGHPUT_BUCKET_TICKS,
  )
  const displayBuckets =
    completedBuckets.length > 0
      ? completedBuckets
      : tracker.buckets.filter((bucket) => bucket.ticksSpan > 0)

  const bucketRates = displayBuckets.map((bucket) =>
    bucket.ticksSpan > 0
      ? (bucket.clearedDelta / bucket.ticksSpan) * TICKS_PER_MINUTE
      : 0,
  )
  const peakBlocksPerMin =
    bucketRates.length > 0 ? Math.max(...bucketRates, 0) : 0
  const runPeakBlocksPerMin =
    tracker.runPeakBlocksPerMin > 0
      ? Math.max(tracker.runPeakBlocksPerMin, peakBlocksPerMin)
      : peakBlocksPerMin
  const sparklinePoints =
    peakBlocksPerMin > 0
      ? bucketRates.map((rate) =>
          Math.min(1, Math.max(0, rate / peakBlocksPerMin)),
        )
      : bucketRates.map(() => 0)

  return {
    blocksPerMin,
    stonePerMin,
    activePercent,
    idlePercent,
    sampleTicks,
    peakBlocksPerMin,
    runPeakBlocksPerMin,
    sparklinePoints,
    bucketRates,
  }
}

/**
 * Formats a per-minute rate cleanly (avoiding "-0/min" and adding "+" for
 * positive signed stone flow).
 */
export function formatThroughputRate(rate: number, signed = false): string {
  const rounded = Math.round(rate * 10) / 10
  if (Math.abs(rounded) < 0.05) {
    return '0/min'
  }
  const absFormatted =
    Math.abs(rounded) >= 100
      ? Math.round(Math.abs(rounded)).toString()
      : Number(Math.abs(rounded).toFixed(1)).toString()

  if (rounded < 0) {
    return `-${absFormatted}/min`
  }
  return signed ? `+${absFormatted}/min` : `${absFormatted}/min`
}
