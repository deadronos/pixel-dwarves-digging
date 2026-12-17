import type {
  BuildingType,
  CommonBuildingMaterial,
  MineableBlockType,
  Position,
} from './types'

export type BlockMinedEvent = {
  type: 'block-mined'
  tick: number
  dwarfId: string
  position: Position
  block: MineableBlockType
  isMineral: boolean
}

export type DigHitEvent = {
  type: 'dig-hit'
  tick: number
  dwarfId: string
  position: Position
  block: MineableBlockType
  progress: number
  duration: number
}

export type BlockDepositedEvent = {
  type: 'block-deposited'
  tick: number
  dwarfId: string
  position: Position
  buildingId: string
  block: MineableBlockType
  count: number
}

export type BuildingCompletedEvent = {
  type: 'building-completed'
  tick: number
  buildingId: string
  buildingType: BuildingType
  position: Position
  width: number
  height: number
}

export type BuildHitEvent = {
  type: 'build-hit'
  tick: number
  dwarfId: string
  position: Position
  buildingId: string
  buildingType: BuildingType
}

export type DwarfLandedEvent = {
  type: 'dwarf-landed'
  tick: number
  dwarfId: string
  position: Position
  fallDistance: number
}

export type ShipmentDispatchedEvent = {
  type: 'shipment-dispatched'
  tick: number
  position: Position
  count: number
  buildingId: string
}

export type FreightTransferredEvent = {
  type: 'freight-transferred'
  tick: number
  from: Position
  to: Position
  path: Position[]
  count: number
}

export type WorkshopProducedEvent = {
  type: 'workshop-produced'
  tick: number
  position: Position
  buildingId: string
  input: CommonBuildingMaterial
  inputCount: number
  outputCount: number
}

/**
 * Transient, non-persisted event emitted during a simulation step for
 * rendering FX and procedural audio consumers.
 */
export type SimulationEvent =
  | BlockMinedEvent
  | DigHitEvent
  | BlockDepositedEvent
  | BuildingCompletedEvent
  | BuildHitEvent
  | DwarfLandedEvent
  | ShipmentDispatchedEvent
  | FreightTransferredEvent
  | WorkshopProducedEvent

export type SimulationEventType = SimulationEvent['type']

export type SimulationEventOf<TType extends SimulationEventType> = Extract<
  SimulationEvent,
  { type: TType }
>

export const EMPTY_EVENTS: readonly SimulationEvent[] = Object.freeze([])
