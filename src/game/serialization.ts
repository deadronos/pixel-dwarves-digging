import { CellDataError, encodeCells } from './blocks'
import { migrateV1State, normalizeV3State } from './serialization/migrations'
import { isRecord } from './serialization/validation'
import type { SerializedSave, SimulationState } from './types'

/**
 * Schema 8 adds optional `savedAt` timestamp on the save envelope for capped
 * offline catch-up. Schema 7 adds optional freight, workshop and crew
 * directives. 6 adds surface shipments. 5 stores `world.cells` as base64 block
 * IDs instead of cell objects.
 */
export const SAVE_VERSION = 8

export type SaveParseResult =
  | { state: SimulationState; recoveredAccessOrders?: number }
  | { error: string }

export type SaveParseMetadataResult =
  | { state: SimulationState; recoveredAccessOrders?: number; savedAt?: number }
  | { error: string }

export function serializeState(
  state: SimulationState,
  savedAt?: number,
): string {
  const { events: _events, ...persistedState } = state
  const validSavedAt =
    typeof savedAt === 'number' && Number.isFinite(savedAt) && savedAt >= 0
      ? savedAt
      : undefined
  const save: SerializedSave = {
    schemaVersion: SAVE_VERSION,
    ...(validSavedAt !== undefined ? { savedAt: validSavedAt } : {}),
    state: {
      ...persistedState,
      world: {
        ...persistedState.world,
        cells: encodeCells(persistedState.world.cells),
      },
    },
  }
  return JSON.stringify(save)
}

function tryNormalize(
  run: () => ReturnType<typeof normalizeV3State>,
): ReturnType<typeof normalizeV3State> | { error: string } {
  try {
    return run()
  } catch (error) {
    if (error instanceof CellDataError) return { error: error.message }
    throw error
  }
}

function resolveSavedAt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined
}

export function parseSaveWithMetadata(
  payload: string,
): SaveParseMetadataResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(payload)
  } catch {
    return { error: 'Save file is not valid JSON.' }
  }

  if (!isRecord(parsed) || typeof parsed.schemaVersion !== 'number') {
    return { error: 'Save version is not supported.' }
  }

  const savedAt = resolveSavedAt(parsed.savedAt)

  if (parsed.schemaVersion === 1) {
    const normalized = tryNormalize(() =>
      normalizeV3State(migrateV1State(parsed.state), true, 1),
    )
    if (normalized && 'error' in normalized) return normalized
    return normalized
      ? {
          state: normalized.state,
          ...(normalized.recoveredAccessOrders > 0
            ? { recoveredAccessOrders: normalized.recoveredAccessOrders }
            : {}),
          ...(savedAt !== undefined ? { savedAt } : {}),
        }
      : { error: 'Save file is missing required simulation data.' }
  }

  if (
    parsed.schemaVersion !== 2 &&
    parsed.schemaVersion !== 3 &&
    parsed.schemaVersion !== 4 &&
    parsed.schemaVersion !== 5 &&
    parsed.schemaVersion !== 6 &&
    parsed.schemaVersion !== 7 &&
    parsed.schemaVersion !== SAVE_VERSION
  ) {
    return { error: 'Save version is not supported.' }
  }

  const schemaVersion = parsed.schemaVersion
  const normalized = tryNormalize(() =>
    normalizeV3State(parsed.state, schemaVersion === 2, schemaVersion),
  )
  if (normalized && 'error' in normalized) return normalized
  if (!normalized) {
    return { error: 'Save file is missing required simulation data.' }
  }

  return {
    state: normalized.state,
    ...(normalized.recoveredAccessOrders > 0
      ? { recoveredAccessOrders: normalized.recoveredAccessOrders }
      : {}),
    ...(savedAt !== undefined ? { savedAt } : {}),
  }
}

export function parseSave(payload: string): SaveParseResult {
  const result = parseSaveWithMetadata(payload)
  if ('error' in result) return result
  const { savedAt: _savedAt, ...saveResult } = result
  return saveResult
}
