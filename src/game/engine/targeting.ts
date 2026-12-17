import { blockAt } from '../blocks'
import { MINERAL_BLOCKS } from '../content'
import { assessDigSafety, isBootstrapProtectedTarget } from '../logistics'
import {
  findReachableExposedSolids,
  getTopologyKey,
  type ReachableExposedSolid,
} from '../pathfinding'
import type {
  AccessRequest,
  DwarfState,
  Position,
  SimulationState,
  World,
} from '../types'
import { type BlockType, indexFor } from '../types'
import { chooseSecondCrewTarget } from './secondCrew'

export type TargetCandidate = ReachableExposedSolid & {
  score: number
  stand: Position
}

export type TargetPlanningSnapshot = {
  reachableCandidates: TargetCandidate[]
  rankedWorkCandidates: TargetCandidate[]
}

export type TargetPlanningContext = {
  getSnapshot: (
    state: SimulationState,
    dwarf: DwarfState,
  ) => TargetPlanningSnapshot
}

const DIG_CONTINUITY_RADIUS = 4

const reachableWorkCache = new WeakMap<
  object,
  Map<string, ReachableExposedSolid[]>
>()

export function distance(first: Position, second: Position): number {
  return Math.abs(first.x - second.x) + Math.abs(first.y - second.y)
}

function digContinuityBonus(
  dwarf: Pick<DwarfState, 'lastRole' | 'lastWorkPosition'> | undefined,
  target: Position,
): number {
  if (dwarf?.lastRole !== 'dig' || !dwarf.lastWorkPosition) return 0
  const offset = distance(target, dwarf.lastWorkPosition)
  if (offset > DIG_CONTINUITY_RADIUS) return 0
  return offset <= 2 ? 2 : 1
}

export function taskKey(position: Position): string {
  return `${position.x}:${position.y}`
}

export function reachableTargets(
  world: World,
  from: Position,
): ReachableExposedSolid[] {
  const topologyKey = getTopologyKey(world)
  let byPosition = reachableWorkCache.get(topologyKey)
  if (!byPosition) {
    byPosition = new Map()
    reachableWorkCache.set(topologyKey, byPosition)
  }

  const key = taskKey(from)
  const cached = byPosition.get(key)
  if (cached) return cached

  const result = findReachableExposedSolids(world, from)
  byPosition.set(key, result)
  return result
}

export function scoreTarget(
  state: SimulationState,
  target: Position,
  pathLength: number,
  dwarf?: Pick<DwarfState, 'lastRole' | 'lastWorkPosition'>,
): number {
  const block = blockAt(state.world, target.y * state.world.width + target.x)
  const mineralBonus = MINERAL_BLOCKS.has(block) ? 50 : 0
  const preferredBonus =
    block in state.policy.materialPriority &&
    state.policy.materialPriority[
      block as keyof typeof state.policy.materialPriority
    ]
      ? 35
      : 0
  const depthBonus = state.world.height - target.y
  const baseScore =
    state.policy.workPreference === 'nearest'
      ? 100 - pathLength
      : state.policy.workPreference === 'deepest-first'
        ? depthBonus - pathLength
        : mineralBonus + preferredBonus - pathLength

  return (
    baseScore +
    mineralBonus +
    preferredBonus +
    digContinuityBonus(dwarf, target)
  )
}

function compareCandidates(
  first: TargetCandidate,
  second: TargetCandidate,
  origin: Position,
): number {
  return (
    second.score - first.score ||
    distance(first.target, origin) - distance(second.target, origin)
  )
}

export function createTargetPlanningContext(
  state: SimulationState,
): TargetPlanningContext {
  const snapshots = new Map<string, TargetPlanningSnapshot>()
  let plannedTopology = getTopologyKey(state.world)
  let plannedPolicy = state.policy

  return {
    getSnapshot(currentState, dwarf) {
      const currentTopology = getTopologyKey(currentState.world)
      if (
        currentTopology !== plannedTopology ||
        currentState.policy !== plannedPolicy
      ) {
        snapshots.clear()
        plannedTopology = currentTopology
        plannedPolicy = currentState.policy
      }

      const continuityKey =
        dwarf.lastRole === 'dig' && dwarf.lastWorkPosition
          ? `:${dwarf.lastRole}:${taskKey(dwarf.lastWorkPosition)}`
          : ''
      const key = `${dwarf.id}:${taskKey(dwarf.position)}${continuityKey}`
      const cached = snapshots.get(key)
      if (cached) return cached

      const reachableCandidates = reachableTargets(
        currentState.world,
        dwarf.position,
      ).map(({ target, path }) => ({
        target,
        path,
        stand: path.at(-1) ?? dwarf.position,
        score: scoreTarget(currentState, target, path.length, dwarf),
      }))
      const snapshot = {
        reachableCandidates,
        rankedWorkCandidates: reachableCandidates
          .slice()
          .sort((first, second) =>
            compareCandidates(first, second, dwarf.position),
          ),
      }
      snapshots.set(key, snapshot)
      return snapshot
    },
  }
}

export function getTargetPlanningSnapshot(
  context: TargetPlanningContext,
  state: SimulationState,
  dwarf: DwarfState,
): TargetPlanningSnapshot {
  return context.getSnapshot(state, dwarf)
}

export function rankedWorkCandidates(
  state: SimulationState,
  dwarf: DwarfState,
  context?: TargetPlanningContext,
): TargetCandidate[] {
  const reserved = new Set(
    state.dwarves
      .filter((candidate) => candidate.id !== dwarf.id && candidate.task.target)
      .map((candidate) =>
        candidate.task.target ? taskKey(candidate.task.target) : '',
      ),
  )

  const snapshot = getTargetPlanningSnapshot(
    context ?? createTargetPlanningContext(state),
    state,
    dwarf,
  )
  return snapshot.rankedWorkCandidates.filter(
    ({ target }) =>
      !reserved.has(taskKey(target)) &&
      !isBootstrapProtectedTarget(state, target),
  )
}

export function chooseTarget(
  state: SimulationState,
  dwarf: DwarfState,
  context?: TargetPlanningContext,
  onlyBlock?: BlockType,
): ReachableExposedSolid | null {
  const ranked = rankedWorkCandidates(state, dwarf, context)
  for (let index = 0; index < ranked.length; index += 1) {
    const candidate = ranked[index]
    if (
      onlyBlock !== undefined &&
      blockAt(
        state.world,
        indexFor(candidate.target.x, candidate.target.y, state.world.width),
      ) !== onlyBlock
    ) {
      continue
    }
    const safety = assessDigSafety(
      state,
      candidate.stand,
      candidate.target,
      dwarf.id,
    )
    if (!safety.safe) continue

    const assignment =
      (state.secondCrew &&
        onlyBlock === undefined &&
        chooseSecondCrewTarget(
          state,
          dwarf,
          candidate,
          safety,
          ranked,
          index + 1,
        )) ||
      candidate
    return { target: assignment.target, path: assignment.path }
  }
  return null
}

export function findUnsafeTarget(
  state: SimulationState,
  dwarf: DwarfState,
  context?: TargetPlanningContext,
):
  | (ReachableExposedSolid & {
      score: number
      stand: Position
      failure: AccessRequest['failure']
    })
  | null {
  for (const candidate of rankedWorkCandidates(state, dwarf, context)) {
    const failure = assessDigSafety(
      state,
      candidate.stand,
      candidate.target,
      dwarf.id,
    ).failure
    if (failure) return { ...candidate, failure }
  }
  return null
}

export function chooseAccessTarget(
  state: SimulationState,
  dwarf: DwarfState,
  context?: TargetPlanningContext,
): (ReachableExposedSolid & { requestId: string }) | null {
  const requests = state.accessRequests
    .filter(
      (request) =>
        request.status === 'open' && request.failure !== 'storage-route',
    )
    .sort((first, second) => second.priority - first.priority)

  for (const request of requests) {
    const candidates = getTargetPlanningSnapshot(
      context ?? createTargetPlanningContext(state),
      state,
      dwarf,
    )
      .reachableCandidates.filter(
        ({ target }) => taskKey(target) !== taskKey(request.target),
      )
      .sort(
        (first, second) =>
          distance(first.target, request.target) -
            distance(second.target, request.target) ||
          first.path.length - second.path.length,
      )

    for (const candidate of candidates) {
      if (
        assessDigSafety(state, candidate.stand, candidate.target, dwarf.id).safe
      ) {
        return {
          target: candidate.target,
          path: candidate.path,
          requestId: request.id,
        }
      }
    }
  }

  return null
}
