import { describe, expect, it } from 'vitest'
import { stepSimulation } from './engine'
import { createInitialSimulation } from './state'
import type { SimulationState } from './types'

function stepAndTrackBlocked(
  initial: SimulationState,
  ticks: number,
): { state: SimulationState; longestBlockedStreak: number } {
  let state = initial
  let blockedStreak = 0
  let longestBlockedStreak = 0
  for (let tick = 0; tick < ticks; tick += 1) {
    state = stepSimulation(state)
    blockedStreak = state.safety.phase === 'blocked' ? blockedStreak + 1 : 0
    longestBlockedStreak = Math.max(longestBlockedStreak, blockedStreak)
  }
  return { state, longestBlockedStreak }
}

// These floors catch major throughput regressions while allowing balance tuning.
describe('excavation pacing', () => {
  it('clears at least 170 blocks in the first 1,000 ticks on seed a1', () => {
    const state = stepSimulation(createInitialSimulation('a1'), 1000)

    expect(state.totalCleared).toBeGreaterThanOrEqual(170)
  })

  it('keeps the b2 frontier productive after the opening 1,000 ticks', () => {
    const opening = stepSimulation(createInitialSimulation('b2'), 1000)
    expect(opening.totalCleared).toBeGreaterThanOrEqual(195)

    const { state, longestBlockedStreak } = stepAndTrackBlocked(opening, 2000)

    expect(state.totalCleared - opening.totalCleared).toBeGreaterThanOrEqual(
      120,
    )
    expect(longestBlockedStreak).toBeLessThan(200)
  }, 90_000)

  it('keeps the combined logistics stack active and unblocked on seed a1', () => {
    const initial = createInitialSimulation('a1')
    const configured: SimulationState = {
      ...initial,
      constructionPolicy: 'expand',
      shipments: { mode: 'surplus', shipped: 0 },
      freight: { enabled: true, moved: 0 },
      workshop: { enabled: true, produced: 0 },
      secondCrew: true,
    }

    const { state, longestBlockedStreak } = stepAndTrackBlocked(
      configured,
      3000,
    )

    expect(state.totalCleared).toBeGreaterThanOrEqual(500)
    expect(state.shipments?.shipped ?? 0).toBeGreaterThan(0)
    expect(state.freight?.moved ?? 0).toBeGreaterThan(0)
    expect(state.workshop?.produced ?? 0).toBeGreaterThan(0)
    expect(longestBlockedStreak).toBeLessThan(100)
    expect(state.safety.phase).not.toBe('blocked')
  }, 90_000)
})
