import { describe, expect, it } from 'vitest'
import { blockToId } from '../blocks'
import { addMaterialToStorage, removeFromStorage } from '../buildings/storage'
import { clearCell } from '../generation'
import { appendPlannedConstruction } from '../logistics/expansionPlanning'
import { createInitialSimulation } from '../state'
import type { SimulationState } from '../types'
import {
  chooseTarget,
  createTargetPlanningContext,
  getTargetPlanningSnapshot,
  rankedWorkCandidates,
  reachableTargets,
  taskKey,
} from './targeting'

describe('targeting helpers', () => {
  it('shares one enriched and ranked snapshot across target consumers', () => {
    const state = createInitialSimulation('targeting-context-reuse')
    const dwarf = state.dwarves[0]
    const context = createTargetPlanningContext(state)

    const first = getTargetPlanningSnapshot(context, state, dwarf)
    const second = getTargetPlanningSnapshot(context, state, dwarf)

    expect(second).toBe(first)
    expect(second.reachableCandidates).toBe(first.reachableCandidates)
    expect(second.rankedWorkCandidates).toBe(first.rankedWorkCandidates)
    expect(second.rankedWorkCandidates).toEqual(
      expect.arrayContaining(second.reachableCandidates),
    )
    expect(
      second.rankedWorkCandidates.every(
        (candidate, index) =>
          index === 0 ||
          second.rankedWorkCandidates[index - 1].score >= candidate.score,
      ),
    ).toBe(true)
  })

  it('invalidates the shared snapshot when topology changes during a tick', () => {
    const state = createInitialSimulation('targeting-context-invalidation')
    const dwarf = state.dwarves[0]
    const context = createTargetPlanningContext(state)
    const initial = getTargetPlanningSnapshot(context, state, dwarf)
    const target = initial.reachableCandidates[0]?.target
    if (!target) throw new Error('targeting fixture has no exposed work')

    const nextState = { ...state, world: clearCell(state.world, target) }
    const next = getTargetPlanningSnapshot(context, nextState, dwarf)

    expect(next).not.toBe(initial)
    expect(
      next.reachableCandidates.some(
        (candidate) => taskKey(candidate.target) === taskKey(target),
      ),
    ).toBe(false)
  })

  it('preserves the shared snapshot when planned construction keeps the topology', () => {
    const state = createInitialSimulation('targeting-context-planned-building')
    const dwarf = state.dwarves[0]
    const context = createTargetPlanningContext(state)
    const initial = getTargetPlanningSnapshot(context, state, dwarf)

    const plannedState = appendPlannedConstruction(
      state,
      'outpost',
      state.world.start,
    )
    const planned = getTargetPlanningSnapshot(context, plannedState, dwarf)

    expect(plannedState.world).not.toBe(state.world)
    expect(plannedState.world.topologyKey).toBe(state.world.topologyKey)
    expect(planned).toBe(initial)
  })

  it('ranks reachable work once while excluding reserved targets', () => {
    const state = createInitialSimulation('targeting-helper')
    state.safety.phase = 'operational'
    const dwarf = state.dwarves[0]
    const reachable = reachableTargets(state.world, dwarf.position)
    const reservedTarget = reachable[0]?.target
    if (!reservedTarget)
      throw new Error('targeting fixture has no exposed work')

    state.dwarves[1] = {
      ...state.dwarves[1],
      task: {
        kind: 'dig',
        target: reservedTarget,
        path: [],
        progress: 0,
      },
    }

    const candidates = rankedWorkCandidates(state, dwarf)

    expect(
      candidates.some(
        ({ target }) => taskKey(target) === taskKey(reservedTarget),
      ),
    ).toBe(false)
    expect(
      candidates.every(
        (candidate, index) =>
          index === 0 || candidates[index - 1].score >= candidate.score,
      ),
    ).toBe(true)
  })

  it('reuses reachable targets cache across storage additions and removals', () => {
    const state = createInitialSimulation('targeting-cache-reuse')
    state.safety.phase = 'operational'
    const dwarf = state.dwarves[0]
    const initial = reachableTargets(state.world, dwarf.position)

    const updatedWorld = addMaterialToStorage(
      state.world,
      'stockpile-1',
      'stone',
    )
    if (!updatedWorld) throw new Error('Failed to add material')
    expect(updatedWorld).not.toBe(state.world)

    const afterAdd = reachableTargets(updatedWorld, dwarf.position)
    expect(afterAdd).toBe(initial)

    const afterRemoveWorld = removeFromStorage(updatedWorld, 'stone', 1)
    expect(afterRemoveWorld).not.toBe(updatedWorld)

    const afterRemove = reachableTargets(afterRemoveWorld, dwarf.position)
    expect(afterRemove).toBe(initial)
  })

  it('invalidates reachable targets cache when terrain is altered with clearCell', () => {
    const state = createInitialSimulation('targeting-cache-invalidation')
    state.safety.phase = 'operational'
    const dwarf = state.dwarves[0]
    const initial = reachableTargets(state.world, dwarf.position)
    const target = initial[0]?.target
    if (!target) throw new Error('targeting fixture has no exposed work')

    const clearedWorld = clearCell(state.world, target)
    expect(clearedWorld).not.toBe(state.world)

    const afterDig = reachableTargets(clearedWorld, dwarf.position)
    expect(afterDig).not.toBe(initial)
  })

  it('gives a recent miner a mild locality bonus near its last work position without overriding ores', () => {
    const base = createInitialSimulation('targeting-dig-continuity')
    const width = 15
    const height = 3
    const stockpilePos = { x: 7, y: 1 }
    const makeWorld = (leftBlock: 'dirt' | 'iron') => {
      const cells = Array.from({ length: width * height }, (_, index) => {
        const x = index % width
        const y = Math.floor(index / width)
        if (y === 0) return blockToId('bedrock')
        if (y === 2 && x === 2) return blockToId(leftBlock)
        if (y === 2 && x === 12) return blockToId('dirt')
        return blockToId('air')
      })
      return {
        ...base.world,
        width,
        height,
        topologyKey: {},
        cells: Uint8Array.from(cells),
        surfaceHeights: Array(width).fill(1),
        biomes: Array(width).fill('meadow'),
        start: stockpilePos,
        stockpile: stockpilePos,
        buildings: [
          {
            ...base.world.buildings[0],
            position: stockpilePos,
            width: 1,
            height: 1,
          },
        ],
      }
    }

    const state: SimulationState = {
      ...base,
      safety: { ...base.safety, phase: 'operational' },
      policy: {
        ...base.policy,
        workPreference: 'nearest',
        materialPriority: { ...base.policy.materialPriority, iron: true },
      },
      world: makeWorld('dirt'),
      dwarves: [
        {
          ...base.dwarves[0],
          position: stockpilePos,
          lastRole: 'dig',
          lastWorkPosition: { x: 11, y: 2 },
        },
      ],
    }

    // Both faces are equidistant (5 walking cells); continuity keeps the miner on the right face.
    expect(chooseTarget(state, state.dwarves[0])?.target).toEqual({
      x: 12,
      y: 2,
    })

    // A prioritized mineral on the opposite face still wins over the mild continuity bonus.
    const oreState: SimulationState = {
      ...state,
      world: makeWorld('iron'),
    }
    expect(chooseTarget(oreState, oreState.dwarves[0])?.target).toEqual({
      x: 2,
      y: 2,
    })
  })
})
