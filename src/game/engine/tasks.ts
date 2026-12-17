import { canCompleteConstruction, returnMaterialToStorage } from '../buildings'
import { clearCell } from '../generation'
import { canMoveBetween, findAdjacentConstructionPaths } from '../pathfinding'
import type {
  ConstructionOrder,
  DwarfState,
  Inventory,
  Position,
  SimulationState,
  TaskState,
  World,
} from '../types'
import { type AdvanceResult, recoveryTask } from './recovery'
import { distance } from './targeting'

export function idleTask(): TaskState {
  return { kind: 'idle', path: [], progress: 0 }
}

export type BuildOrder = {
  orderId: string
  reason: ConstructionOrder['reason']
  path: Position[]
  stand: Position
  material: keyof Inventory
}

export const BUILD_CONTINUITY_RADIUS = 4
export const BUILD_CONTINUITY_BONUS = 4

export function constructionOrderRank(
  reason: ConstructionOrder['reason'],
): number {
  return reason === 'access'
    ? 0
    : reason === 'capacity' || reason === 'storage-upgrade'
      ? 1
      : 2
}

export function buildEffectiveDistance(
  dwarf: Pick<DwarfState, 'lastRole' | 'lastWorkPosition'>,
  buildingPosition: Position,
  baseDistance: number,
): number {
  if (dwarf.lastRole !== 'build' || dwarf.lastWorkPosition === undefined) {
    return baseDistance
  }
  const offset = distance(buildingPosition, dwarf.lastWorkPosition)
  if (offset > BUILD_CONTINUITY_RADIUS) return baseDistance
  const bonus = offset <= 2 ? BUILD_CONTINUITY_BONUS : 2
  return Math.max(0, baseDistance - bonus)
}

export function chooseBuildOrder(
  state: SimulationState,
  dwarf: DwarfState,
  onlyOrderId?: string,
): BuildOrder | null {
  const activeClaims = (orderId: string, material: keyof Inventory) =>
    state.dwarves.filter(
      (candidate) =>
        candidate.task.kind === 'build' &&
        candidate.task.constructionOrderId === orderId &&
        candidate.carrying === material,
    ).length

  const candidates = state.constructionOrders
    .filter((order) => {
      if (onlyOrderId !== undefined && order.id !== onlyOrderId) return false
      const building = state.world.buildings.find(
        ({ id }) => id === order.buildingId,
      )
      if (
        !building ||
        (building.construction === 'completed' &&
          order.reason !== 'storage-upgrade')
      ) {
        return false
      }
      if (
        state.constructionPolicy === 'conserve' &&
        order.reason !== 'access'
      ) {
        return false
      }
      const hasAvailableMaterial = Object.keys(order.required).some(
        (material) => {
          const key = material as keyof Inventory
          const required = order.required[key] ?? 0
          const delivered = order.delivered[key] ?? 0
          const reserved = order.reserved[key] ?? 0
          return (
            delivered < required && reserved - activeClaims(order.id, key) > 0
          )
        },
      )
      return (
        hasAvailableMaterial &&
        (order.reason === 'policy' ||
          canCompleteConstruction(
            state.world,
            building.id,
            order.reason === 'storage-upgrade',
          ))
      )
    })
    .flatMap((order) => {
      const material = (
        Object.keys(order.required) as Array<keyof Inventory>
      ).find((key) => {
        const required = order.required[key] ?? 0
        const delivered = order.delivered[key] ?? 0
        const reserved = order.reserved[key] ?? 0
        return (
          delivered < required && reserved - activeClaims(order.id, key) > 0
        )
      })
      if (!material) return []
      const building = state.world.buildings.find(
        ({ id }) => id === order.buildingId,
      )
      if (!building) return []
      const route = findAdjacentConstructionPaths(
        state.world,
        dwarf.position,
        building.position,
      )[0]
      return route
        ? [
            {
              orderId: order.id,
              reason: order.reason,
              material,
              effectivePathLength: buildEffectiveDistance(
                dwarf,
                building.position,
                route.path.length,
              ),
              ...route,
            },
          ]
        : []
    })
    .sort(
      (first, second) =>
        constructionOrderRank(first.reason) -
          constructionOrderRank(second.reason) ||
        first.effectivePathLength - second.effectivePathLength ||
        first.path.length - second.path.length,
    )

  if (!candidates[0]) return null
  const { effectivePathLength: _effectivePathLength, ...selected } =
    candidates[0]
  return selected
}

export { clearCell }

export function unchanged(dwarf: DwarfState, world: World): AdvanceResult {
  return { dwarf, world, minedBlock: null }
}

export function samePosition(first: Position, second: Position): boolean {
  return first.x === second.x && first.y === second.y
}

export function validPath(
  world: World,
  from: Position,
  path: Position[],
  steps: number,
): boolean {
  let current = from
  for (const next of path.slice(0, steps)) {
    if (!canMoveBetween(world, current, next)) return false
    current = next
  }
  return true
}

export function releaseBuildReservation(
  orders: ConstructionOrder[],
  dwarf: DwarfState,
): ConstructionOrder[] {
  const material = dwarf.carrying
  const orderId = dwarf.task.constructionOrderId
  if (dwarf.task.kind !== 'build' || !orderId || !material) return orders

  return orders.map((order) =>
    order.id === orderId
      ? {
          ...order,
          reserved: {
            ...order.reserved,
            [material]: Math.max(0, (order.reserved[material] ?? 0) - 1),
          },
        }
      : order,
  )
}

export function invalidateTask(
  state: SimulationState,
  dwarf: DwarfState,
): AdvanceResult {
  const buildMaterial =
    dwarf.task.kind === 'build' && dwarf.task.constructionOrderId
      ? dwarf.carrying
      : null
  const returnedMaterial = buildMaterial
    ? returnMaterialToStorage(state.world, buildMaterial)
    : { world: state.world, stored: false }
  const inventory =
    buildMaterial && returnedMaterial.stored
      ? {
          ...state.inventory,
          [buildMaterial]: state.inventory[buildMaterial] + 1,
        }
      : undefined
  const constructionOrders = buildMaterial
    ? releaseBuildReservation(state.constructionOrders, dwarf)
    : undefined
  return {
    dwarf: {
      ...dwarf,
      carrying:
        buildMaterial && returnedMaterial.stored ? null : dwarf.carrying,
      task:
        buildMaterial && returnedMaterial.stored
          ? { kind: 'idle', path: [], progress: 0 }
          : recoveryTask(dwarf, dwarf.carrying ? 'storage-route' : 'stranded'),
    },
    world: returnedMaterial.world,
    minedBlock: null,
    inventory,
    constructionOrders,
  }
}
