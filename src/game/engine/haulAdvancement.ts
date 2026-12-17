import { depositCarriedMaterial, selectStorageDestination } from '../logistics'
import { findPath } from '../pathfinding'
import type { DwarfState, SimulationState } from '../types'
import type { AdvanceResult } from './recovery'
import { attemptEmergencyRecovery, recoveryTask } from './recovery'
import { idleTask, invalidateTask, samePosition, unchanged } from './tasks'

export function advanceHaul(
  state: SimulationState,
  dwarf: DwarfState,
): AdvanceResult {
  const task = dwarf.task
  if (task.kind !== 'haul') {
    return unchanged({ ...dwarf, task: idleTask() }, state.world)
  }

  if (!task.target) {
    if (!dwarf.carrying || !task.block) return unchanged(dwarf, state.world)
    const destination = selectStorageDestination(
      state,
      dwarf.carrying,
      dwarf.position,
      dwarf.id,
    )
    const path = destination
      ? findPath(state.world, dwarf.position, destination.position)
      : null
    if (destination && path) {
      return unchanged(
        {
          ...dwarf,
          task: {
            ...task,
            target: destination.position,
            path,
            buildingId: destination.id,
            purpose: 'recovery',
            recoveryReason: 'storage-route',
          },
        },
        state.world,
      )
    }
    return (
      attemptEmergencyRecovery(state, dwarf) ??
      unchanged(
        {
          ...dwarf,
          task: {
            ...task,
            purpose: 'recovery',
            recoveryReason: 'storage-route',
          },
        },
        state.world,
      )
    )
  }

  if (!samePosition(dwarf.position, task.target)) {
    return invalidateTask(state, dwarf)
  }
  if (task.buildingId && task.block) {
    const load = dwarf.carryingCount ?? 1
    let depositedWorld = state.world
    let deposited = 0
    for (let index = 0; index < load; index += 1) {
      const next = depositCarriedMaterial(
        depositedWorld,
        task.buildingId,
        task.block,
      )
      if (!next) break
      depositedWorld = next
      deposited += 1
    }
    if (deposited === 0) {
      return unchanged(
        { ...dwarf, task: recoveryTask(dwarf, 'storage-route') },
        state.world,
      )
    }
    const remaining = load - deposited
    const preserveDigRole = dwarf.lastRole === 'dig'
    const lastRole = preserveDigRole ? ('dig' as const) : ('haul' as const)
    const lastWorkPosition = preserveDigRole
      ? dwarf.lastWorkPosition
      : { x: task.target.x, y: task.target.y }
    return {
      dwarf:
        remaining > 0
          ? {
              ...dwarf,
              carrying: task.block,
              carryingCount: remaining,
              lastRole,
              ...(lastWorkPosition ? { lastWorkPosition } : {}),
              task: idleTask(),
            }
          : {
              ...dwarf,
              carrying: null,
              carryingCount: undefined,
              lastRole,
              ...(lastWorkPosition ? { lastWorkPosition } : {}),
              task: idleTask(),
            },
      world: depositedWorld,
      minedBlock: null,
      depositedBlock: task.block,
      depositedCount: deposited,
      progressed: true,
      events: [
        {
          type: 'block-deposited',
          tick: state.tick,
          dwarfId: dwarf.id,
          position: { x: task.target.x, y: task.target.y },
          buildingId: task.buildingId,
          block: task.block,
          count: deposited,
        },
      ],
    }
  }

  if (!dwarf.carrying) {
    return unchanged({ ...dwarf, task: idleTask() }, state.world)
  }

  return (
    attemptEmergencyRecovery(state, dwarf) ??
    unchanged(
      {
        ...dwarf,
        task: {
          ...task,
          purpose: 'recovery',
          recoveryReason: 'storage-route',
        },
      },
      state.world,
    )
  )
}
