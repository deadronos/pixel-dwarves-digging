import { describe, expect, it } from 'vitest'
import { blockToId } from './blocks'
import { STARTER_DWARVES } from './content'
import {
  applyOfflineCatchup,
  getUpgradeCost,
  isUpgradeMaxed,
  OFFLINE_MAX_CATCHUP_TICKS,
  OFFLINE_MIN_ELAPSED_MS,
  prestigeReward,
  purchaseUpgrade,
  startPrestige,
  UPGRADE_BASE_COSTS,
  UPGRADE_MAX_LEVELS,
} from './progression'
import { getDiscoveredRelics, getNamedRelic } from './relics'
import { createInitialSimulation } from './state'
import { EMPTY_INVENTORY, type SimulationState } from './types'

function makeState(): SimulationState {
  return {
    world: {
      width: 4,
      height: 3,
      cells: new Uint8Array(12).fill(blockToId('air')),
      seed: 'test-seed',
      runNumber: 2,
      surfaceHeights: [1, 1, 1, 1],
      biomes: ['meadow', 'meadow', 'meadow', 'meadow'],
      start: { x: 1, y: 1 },
      stockpile: { x: 1, y: 1 },
      buildings: [],
    },
    dwarves: [],
    inventory: { ...EMPTY_INVENTORY },
    policy: {
      workPreference: 'nearest',
      haulingPreference: 'nearest-stockpile',
      materialPriority: {
        coal: false,
        iron: false,
        crystal: false,
        relic: false,
      },
    },
    constructionOrders: [],
    constructionPolicy: 'balanced',
    accessRequests: [],
    worldRevision: 0,
    safety: { phase: 'operational', emergencyStone: 0 },
    tick: 500,
    totalCleared: 120,
    completed: true,
    discoveredRelics: 1,
    prestigeCurrency: 14,
    upgrades: {
      toolPower: 2,
      moveSpeed: 1,
      satchel: 0,
      extraBunks: 1,
      prospecting: 0,
    },
  }
}

describe('startPrestige', () => {
  it('awards a full-clear prestige and preserves permanent upgrades', () => {
    const result = startPrestige(makeState(), 'full-clear')

    expect(result.prestigeCurrency).toBeGreaterThan(14)
    expect(result.upgrades).toEqual(makeState().upgrades)
    expect(result.world.runNumber).toBe(3)
    expect(result.completed).toBe(false)
    expect(result.totalCleared).toBe(0)
    expect(result.dwarves.length).toBe(STARTER_DWARVES + 1)
    expect(result.accessRequests).toEqual([])
    expect(result.worldRevision).toBe(0)
  })

  it('allows a relic discovery to grant an early-prestige reward', () => {
    const state = makeState()
    const result = startPrestige(
      {
        ...state,
        completed: false,
        discoveredRelics: 1,
        shipments: { mode: 'surplus', shipped: 42 },
      },
      'relic',
    )

    expect(result.prestigeCurrency).toBeGreaterThan(state.prestigeCurrency)
    expect(result.world.runNumber).toBe(3)
    expect(result.shipments).toEqual({ mode: 'surplus', shipped: 0 })
  })

  it('scales relic reset reward with relics and progress while staying below full clear', () => {
    const base = { ...makeState(), totalCleared: 800 }
    const oneRelic = prestigeReward({ ...base, discoveredRelics: 1 }, 'relic')
    const threeRelics = prestigeReward(
      { ...base, discoveredRelics: 3 },
      'relic',
    )
    const deeper = prestigeReward(
      { ...base, totalCleared: 2400, discoveredRelics: 3 },
      'relic',
    )

    expect(oneRelic).toBe(17)
    expect(threeRelics).toBe(27)
    expect(deeper).toBe(31)

    const filledOut = { ...makeState(), totalCleared: 8531 }
    for (const discoveredRelics of [0, 1, 20, 100, 1500]) {
      const state = { ...filledOut, discoveredRelics }
      expect(prestigeReward(state, 'relic')).toBeLessThan(
        prestigeReward(state, 'full-clear'),
      )
    }
  })
})

describe('scaling upgrade costs and level caps', () => {
  it('scales upgrade costs smoothly per level', () => {
    expect(getUpgradeCost('extraBunks', 0)).toBe(UPGRADE_BASE_COSTS.extraBunks)
    expect(getUpgradeCost('extraBunks', 1)).toBe(60)
    expect(getUpgradeCost('extraBunks', 2)).toBe(80)
    expect(getUpgradeCost('toolPower', 0)).toBe(20)
    expect(getUpgradeCost('toolPower', 3)).toBe(50)
  })

  it('caps extraBunks (#133) and all other upgrades in purchaseUpgrade', () => {
    const maxBunks = UPGRADE_MAX_LEVELS.extraBunks
    expect(maxBunks).toBe(6)

    let state = {
      ...makeState(),
      prestigeCurrency: 10_000,
      upgrades: {
        toolPower: 0,
        moveSpeed: 0,
        satchel: 0,
        extraBunks: 0,
        prospecting: 0,
      },
    }

    for (let step = 0; step < maxBunks; step += 1) {
      const expectedCost = getUpgradeCost('extraBunks', step)
      const before = state.prestigeCurrency
      state = purchaseUpgrade(state, 'extraBunks')
      expect(state.upgrades.extraBunks).toBe(step + 1)
      expect(state.prestigeCurrency).toBe(before - expectedCost)
    }

    expect(isUpgradeMaxed('extraBunks', state.upgrades.extraBunks)).toBe(true)
    const currencyAtCap = state.prestigeCurrency
    const afterCapAttempt = purchaseUpgrade(state, 'extraBunks')
    expect(afterCapAttempt).toBe(state)
    expect(afterCapAttempt.upgrades.extraBunks).toBe(maxBunks)
    expect(afterCapAttempt.prestigeCurrency).toBe(currencyAtCap)

    // Pre-existing saves above cap are also treated as maxed and never charged.
    const overCap = {
      ...state,
      upgrades: { ...state.upgrades, extraBunks: maxBunks + 2 },
    }
    expect(isUpgradeMaxed('extraBunks', overCap.upgrades.extraBunks)).toBe(true)
    expect(purchaseUpgrade(overCap, 'extraBunks')).toBe(overCap)
  })
})

describe('deterministic named relics', () => {
  it('derives identical named relics for the same seed, runNumber, and index', () => {
    const first = getNamedRelic('relic-seed', 2, 0)
    const second = getNamedRelic('relic-seed', 2, 0)
    expect(first).toEqual(second)
    expect(first.name.length).toBeGreaterThan(0)
    expect(first.inscription.length).toBeGreaterThan(0)

    const list = getDiscoveredRelics('relic-seed', 2, 4)
    expect(list).toHaveLength(4)
    expect(new Set(list.map((entry) => entry.name)).size).toBe(4)
    expect(list[0]).toEqual(first)
  })

  it('varies relic sequence across seeds and run numbers and handles large counts', () => {
    const runOne = getDiscoveredRelics('seed-a', 1, 5).map((r) => r.name)
    const runTwo = getDiscoveredRelics('seed-a', 2, 5).map((r) => r.name)
    const otherSeed = getDiscoveredRelics('seed-b', 1, 5).map((r) => r.name)

    expect(runOne).not.toEqual(runTwo)
    expect(runOne).not.toEqual(otherSeed)

    const overflow = getDiscoveredRelics('seed-a', 1, 26)
    expect(overflow).toHaveLength(26)
    expect(new Set(overflow.map((entry) => entry.name)).size).toBe(26)
  })
})

describe('applyOfflineCatchup', () => {
  it('skips catch-up below threshold, on negative clock skew, or when completed', () => {
    const initial = createInitialSimulation('offline-skip-seed')
    expect(applyOfflineCatchup(initial, -10_000)).toEqual({
      state: initial,
      summary: null,
    })
    expect(applyOfflineCatchup(initial, OFFLINE_MIN_ELAPSED_MS - 1)).toEqual({
      state: initial,
      summary: null,
    })
    const completed = { ...initial, completed: true }
    expect(applyOfflineCatchup(completed, 60_000)).toEqual({
      state: completed,
      summary: null,
    })
  })

  it('simulates capped deterministic catch-up ticks and strips transient events', () => {
    const initial = createInitialSimulation('offline-cap-seed')
    const elapsedMs = 24 * 60 * 60 * 1_000
    const result = applyOfflineCatchup(initial, elapsedMs)

    expect(result.summary).toEqual({
      ticksSimulated: OFFLINE_MAX_CATCHUP_TICKS,
      blocksCleared: result.state.totalCleared,
      relicsFound: result.state.discoveredRelics,
      elapsedMs,
    })
    expect(result.state.tick).toBe(OFFLINE_MAX_CATCHUP_TICKS)
    expect(result.state.totalCleared).toBeGreaterThan(0)
    expect(result.state.events).toBeUndefined()

    // Deterministic across repeated runs with identical inputs.
    const shortA = applyOfflineCatchup(initial, 10_000)
    const shortB = applyOfflineCatchup(initial, 10_000)
    expect(shortA.summary).toEqual(shortB.summary)
    expect(shortA.state.totalCleared).toBe(shortB.state.totalCleared)
  })
})
