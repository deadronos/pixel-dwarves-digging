import { reserveConstructionMaterials } from '../buildings'
import { selectStorageDestination } from '../logistics'
import { findPath } from '../pathfinding'
import { carryCapacity } from '../progression'
import type { DwarfState, Inventory, SimulationState } from '../types'
import { assignBuildTask } from './buildAdvancement'
import type { AdvanceResult } from './recovery'
import { attemptEmergencyRecovery, recoveryTask } from './recovery'
import {
  chooseAccessTarget,
  chooseTarget,
  distance,
  type TargetPlanningContext,
} from './targeting'
import {
  buildEffectiveDistance,
  chooseBuildOrder,
  constructionOrderRank,
  unchanged,
} from './tasks'

function hasPendingIdleBuilder(
  state: SimulationState,
  dwarf: DwarfState,
  orderId: string,
  pathLength: number,
): boolean {
  if (dwarf.lastRole !== 'dig') return false
  const myIndex = state.dwarves.findIndex(({ id }) => id === dwarf.id)
  if (myIndex === -1) return false

  return state.dwarves.slice(myIndex + 1).some((coworker) => {
    if (
      coworker.movement !== 'grounded' ||
      coworker.carrying !== null ||
      coworker.task.kind !== 'idle' ||
      coworker.lastRole !== 'build'
    ) {
      return false
    }
    const coworkerBuild = chooseBuildOrder(state, coworker, orderId)
    return coworkerBuild !== null && coworkerBuild.path.length <= pathLength + 2
  })
}

function assignReservedBuild(
  reservedState: SimulationState,
  dwarf: DwarfState,
  buildOrder: NonNullable<ReturnType<typeof chooseBuildOrder>>,
): AdvanceResult {
  return {
    ...assignBuildTask(reservedState, dwarf, buildOrder),
    inventory: reservedState.inventory,
    constructionOrders: reservedState.constructionOrders,
  }
}

function assignDigOrAccess(
  state: SimulationState,
  dwarf: DwarfState,
  context?: TargetPlanningContext,
): AdvanceResult | null {
  const accessAssignment = chooseAccessTarget(state, dwarf, context)
  if (accessAssignment) {
    return {
      dwarf: {
        ...dwarf,
        task: {
          kind: 'dig',
          target: accessAssignment.target,
          path: accessAssignment.path,
          progress: 0,
          purpose: 'access',
          accessRequestId: accessAssignment.requestId,
        },
      },
      world: state.world,
      minedBlock: null,
    }
  }

  const assignment = chooseTarget(state, dwarf, context)
  return assignment
    ? {
        dwarf: {
          ...dwarf,
          task: {
            kind: 'dig',
            target: assignment.target,
            path: assignment.path,
            progress: 0,
            purpose: 'ordinary',
          },
        },
        world: state.world,
        minedBlock: null,
      }
    : null
}

export function advanceIdle(
  state: SimulationState,
  dwarf: DwarfState,
  context?: TargetPlanningContext,
): AdvanceResult {
  if (dwarf.carrying) {
    const load = dwarf.carryingCount ?? 1
    if (load < carryCapacity(state)) {
      const sameMaterial = chooseTarget(state, dwarf, context, dwarf.carrying)
      if (sameMaterial) {
        return {
          dwarf: {
            ...dwarf,
            task: {
              kind: 'dig',
              target: sameMaterial.target,
              path: sameMaterial.path,
              progress: 0,
              purpose: 'ordinary',
            },
          },
          world: state.world,
          minedBlock: null,
        }
      }
    }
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
            kind: 'haul',
            target: destination.position,
            path,
            progress: 0,
            block: dwarf.carrying,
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
        { ...dwarf, task: recoveryTask(dwarf, 'storage-route') },
        state.world,
      )
    )
  }

  const buildOrder = chooseBuildOrder(state, dwarf)
  if (buildOrder) {
    if (
      !hasPendingIdleBuilder(
        state,
        dwarf,
        buildOrder.orderId,
        buildOrder.path.length,
      )
    ) {
      return assignBuildTask(state, dwarf, buildOrder)
    }
    const digFallback = assignDigOrAccess(state, dwarf, context)
    if (digFallback) return digFallback
    return assignBuildTask(state, dwarf, buildOrder)
  }

  const ordersNeedingMaterials = state.constructionOrders
    .flatMap((order) => {
      const building = state.world.buildings.find(
        ({ id }) => id === order.buildingId,
      )
      const needsMaterial =
        building !== undefined &&
        (building.construction !== 'completed' ||
          order.reason === 'storage-upgrade') &&
        Object.keys(order.required).some((material) => {
          const key = material as keyof Inventory
          const required = order.required[key] ?? 0
          const delivered = order.delivered[key] ?? 0
          const reserved = order.reserved[key] ?? 0
          return delivered < required && reserved < required - delivered
        })
      if (!needsMaterial || !building) return []
      const rawDistance = distance(dwarf.position, building.position)
      return [
        {
          order,
          rawDistance,
          effectiveDistance: buildEffectiveDistance(
            dwarf,
            building.position,
            rawDistance,
          ),
        },
      ]
    })
    .sort(
      (first, second) =>
        constructionOrderRank(first.order.reason) -
          constructionOrderRank(second.order.reason) ||
        first.effectiveDistance - second.effectiveDistance ||
        first.rawDistance - second.rawDistance,
    )

  let deferredBuild:
    | {
        reservedState: SimulationState
        buildOrder: NonNullable<ReturnType<typeof chooseBuildOrder>>
      }
    | undefined

  for (const { order: orderNeedingMaterials } of ordersNeedingMaterials) {
    const reservedState = reserveConstructionMaterials(
      state,
      orderNeedingMaterials.id,
    )
    const reservedBuild = chooseBuildOrder(
      reservedState,
      dwarf,
      orderNeedingMaterials.id,
    )
    if (!reservedBuild) continue
    if (
      hasPendingIdleBuilder(
        reservedState,
        dwarf,
        reservedBuild.orderId,
        reservedBuild.path.length,
      )
    ) {
      deferredBuild ??= { reservedState, buildOrder: reservedBuild }
      continue
    }
    return assignReservedBuild(reservedState, dwarf, reservedBuild)
  }

  const digAssignment = assignDigOrAccess(state, dwarf, context)
  if (digAssignment) return digAssignment

  if (deferredBuild) {
    return assignReservedBuild(
      deferredBuild.reservedState,
      dwarf,
      deferredBuild.buildOrder,
    )
  }

  return unchanged(dwarf, state.world)
}
