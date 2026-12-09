import { describe, expect, it } from 'vitest'
import { blockToId } from '../blocks'
import { NO_PROGRESS_TICK_LIMIT } from '../content'
import { clearCell } from '../generation'
import { createInitialSimulation } from '../state'
import type { DwarfState, SimulationState } from '../types'
import { planFrontierRecovery } from './frontierRecovery'
import { advanceIdle } from './idleAdvancement'

function makeCrewState(storageX = 7): SimulationState {
  const state = createInitialSimulation('second-crew')
  const position = { x: storageX, y: 1 }
  const width = 12
  const dwarf = state.dwarves[0]
  const miner = (x: number): DwarfState => ({
    ...dwarf,
    id: `miner-${x}`,
    position: { x, y: 1 },
    task: {
      kind: 'dig',
      target: { x, y: 2 },
      path: [],
      progress: 1,
      purpose: 'ordinary',
    },
  })
  return {
    ...state,
    secondCrew: true,
    world: {
      ...state.world,
      width,
      height: 3,
      topologyKey: {},
      cells: Uint8Array.from(
        ['############', '............', '...###.....#'].join(''),
        (cell, index) =>
          blockToId(cell === '.' ? 'air' : index < width ? 'bedrock' : 'dirt'),
      ),
      surfaceHeights: Array(width).fill(1),
      biomes: Array(width).fill('meadow'),
      start: position,
      stockpile: position,
      buildings: [
        {
          ...state.world.buildings[0],
          position,
          width: 1,
          height: 1,
        },
      ],
    },
    policy: { ...state.policy, workPreference: 'nearest' },
    safety: { ...state.safety, phase: 'operational' },
    dwarves: [{ ...dwarf, position: { x: 5, y: 1 } }, miner(3), miner(4)],
  }
}

function assign(state: SimulationState) {
  return advanceIdle(state, state.dwarves[0]).dwarf.task
}

describe('second mining crew', () => {
  it('sends an empty miner to an alternate when two coworkers staff the main face', () => {
    const state = makeCrewState()

    expect(assign({ ...state, secondCrew: false }).target).toEqual({
      x: 5,
      y: 2,
    })
    expect(assign(state)).toMatchObject({
      kind: 'dig',
      target: { x: 11, y: 2 },
      purpose: 'ordinary',
    })
  })

  it('keeps staffing the best local work before two coworkers are assigned', () => {
    const state = makeCrewState()
    expect(
      assign({ ...state, dwarves: state.dwarves.slice(0, 2) }).target,
    ).toEqual({
      x: 5,
      y: 2,
    })
  })

  it('stays on the main face when a reachable alternate has a longer haul', () => {
    const state = makeCrewState(0)
    expect(assign(state).target).toEqual({ x: 5, y: 2 })
  })

  it('stays on the main face when the alternate is already assigned', () => {
    const state = makeCrewState()
    const coworker = state.dwarves[1]
    const claimed: DwarfState = {
      ...coworker,
      id: 'alternate-miner',
      position: { x: 11, y: 1 },
      task: { ...coworker.task, target: { x: 11, y: 2 } },
    }
    expect(
      assign({ ...state, dwarves: [...state.dwarves, claimed] }).target,
    ).toEqual({
      x: 5,
      y: 2,
    })
  })

  it('keeps a loaded satchel on its regular same-material assignment', () => {
    const state = makeCrewState()
    const loaded: DwarfState = { ...state.dwarves[0], carrying: 'dirt' }
    expect(
      assign({
        ...state,
        dwarves: [loaded, ...state.dwarves.slice(1)],
        upgrades: { ...state.upgrades, satchel: 1 },
      }).target,
    ).toEqual({ x: 5, y: 2 })
  })

  it('stays on the main face when an alternate exceeds the approach detour cap', () => {
    const base = createInitialSimulation('second-crew-detour')
    const width = 20
    const dwarf = base.dwarves[0]
    const position = { x: 1, y: 1 }
    const miner = (x: number): DwarfState => ({
      ...dwarf,
      id: `miner-${x}`,
      position: { x, y: 1 },
      task: {
        kind: 'dig',
        target: { x, y: 2 },
        path: [],
        progress: 1,
        purpose: 'ordinary',
      },
    })
    const state: SimulationState = {
      ...base,
      secondCrew: true,
      world: {
        ...base.world,
        width,
        height: 3,
        topologyKey: {},
        cells: Uint8Array.from(
          [
            '####################',
            '....................',
            '...###...........###',
          ].join(''),
          (cell, index) =>
            blockToId(
              cell === '.' ? 'air' : index < width ? 'bedrock' : 'dirt',
            ),
        ),
        surfaceHeights: Array(width).fill(1),
        biomes: Array(width).fill('meadow'),
        start: position,
        stockpile: position,
        buildings: [
          {
            ...base.world.buildings[0],
            position,
            width: 1,
            height: 1,
          },
        ],
      },
      policy: { ...base.policy, workPreference: 'nearest' },
      safety: { ...base.safety, phase: 'operational' },
      dwarves: [{ ...dwarf, position: { x: 5, y: 1 } }, miner(3), miner(4)],
    }

    // Alternate at x=17 is 12+ cells away from x=5; even with a large haul on main,
    // approach detour gating keeps the miner on the main face.
    expect(assign(state).target).toEqual({ x: 5, y: 2 })
  })

  it('skips an alternate that lacks a safe non-ladder storage route', () => {
    const base = createInitialSimulation('second-crew-unsafe-alt')
    const width = 14
    const dwarf = base.dwarves[0]
    const position = { x: 7, y: 1 }
    const miner = (x: number): DwarfState => ({
      ...dwarf,
      id: `miner-${x}`,
      position: { x, y: 1 },
      task: {
        kind: 'dig',
        target: { x, y: 2 },
        path: [],
        progress: 1,
        purpose: 'ordinary',
      },
    })
    // Alternate at x=11,y=1 is air with a drop at x=11,y=0? Use y=0 bedrock, y=1 air,
    // and make x=12,y=2 unreachable from storage by putting a wall at x=10,y=1.
    const state: SimulationState = {
      ...base,
      secondCrew: true,
      world: {
        ...base.world,
        width,
        height: 3,
        topologyKey: {},
        cells: Uint8Array.from(
          ['##############', '..........#...', '...###.....###'].join(''),
          (cell, index) =>
            blockToId(
              cell === '.' ? 'air' : index < width ? 'bedrock' : 'dirt',
            ),
        ),
        surfaceHeights: Array(width).fill(1),
        biomes: Array(width).fill('meadow'),
        start: position,
        stockpile: position,
        buildings: [
          {
            ...base.world.buildings[0],
            position,
            width: 1,
            height: 1,
          },
        ],
      },
      policy: { ...base.policy, workPreference: 'nearest' },
      safety: { ...base.safety, phase: 'operational' },
      dwarves: [{ ...dwarf, position: { x: 5, y: 1 } }, miner(3), miner(4)],
    }

    // x=10,y=1 is blocked by dirt; digging x=10,y=1 has a storage route, but
    // x=11..13,y=2 are unreachable behind it. x=10,y=1 is 5 cells away and safe.
    // If x=10,y=1 is also claimed, miner rejoins main face x=5,y=2.
    const claimedWall: DwarfState = {
      ...miner(10),
      id: 'wall-miner',
      position: { x: 9, y: 1 },
      task: { ...miner(10).task, target: { x: 10, y: 1 } },
    }
    expect(
      assign({ ...state, dwarves: [...state.dwarves, claimedWall] }).target,
    ).toEqual({ x: 5, y: 2 })
  })

  it('rejoins the main crew when the alternate face runs out of work', () => {
    const state = makeCrewState()
    const split = assign(state)
    expect(split.target).toEqual({ x: 11, y: 2 })

    const exhausted: SimulationState = {
      ...state,
      world: clearCell(state.world, { x: 11, y: 2 }),
      dwarves: [
        { ...state.dwarves[0], position: { x: 11, y: 1 } },
        ...state.dwarves.slice(1),
      ],
    }
    expect(assign(exhausted).target).toEqual({ x: 5, y: 2 })
  })

  it('prefers opening an alternate face during proactive recovery when secondCrew is enabled', () => {
    const base = createInitialSimulation('second-crew-proactive')
    const width = 12
    const position = { x: 6, y: 1 }
    const dwarf = base.dwarves[0]
    // Main crew is digging at x=2,y=2; waiting dwarves are at x=6,y=1.
    // A ladder at x=2,y=1 opens x=2,y=2 (near active dig), while a ladder at x=10,y=1
    // opens x=10,y=3 (>4 tiles away from active dig).
    const state: SimulationState = {
      ...base,
      tick: 40,
      secondCrew: true,
      inventory: { ...base.inventory, stone: 20 },
      world: {
        ...base.world,
        width,
        height: 4,
        topologyKey: {},
        cells: Uint8Array.from(
          ['############', '............', '..#.........', '..#.......##'].join(
            '',
          ),
          (cell, index) =>
            blockToId(
              cell === '.' ? 'air' : index < width ? 'bedrock' : 'dirt',
            ),
        ),
        surfaceHeights: Array(width).fill(1),
        biomes: Array(width).fill('meadow'),
        start: position,
        stockpile: position,
        buildings: [
          {
            ...base.world.buildings[0],
            position,
            width: 1,
            height: 1,
          },
        ],
      },
      safety: { ...base.safety, phase: 'operational' },
      dwarves: [
        {
          ...dwarf,
          id: 'waiting-1',
          position: { x: 6, y: 1 },
          noProgressTicks: NO_PROGRESS_TICK_LIMIT,
        },
        {
          ...dwarf,
          id: 'waiting-2',
          position: { x: 6, y: 1 },
          noProgressTicks: NO_PROGRESS_TICK_LIMIT,
        },
        {
          ...dwarf,
          id: 'active-1',
          position: { x: 2, y: 1 },
          task: {
            kind: 'dig',
            target: { x: 2, y: 2 },
            path: [],
            progress: 1,
            purpose: 'ordinary',
          },
        },
      ],
    }

    const planned = planFrontierRecovery(state)
    expect(planned.accessRequests.length).toBe(1)
    expect(planned.accessRequests[0].target.x).toBeGreaterThanOrEqual(10)
  })
})
