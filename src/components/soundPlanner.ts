import type { SimulationSpeed } from '../game/state'
import type {
  BuildingType,
  MineableBlockType,
  SimulationEvent,
} from '../game/types'

export type SoundCategory =
  | 'dig-hit'
  | 'block-mined'
  | 'build-hit'
  | 'building-completed'
  | 'dwarf-landed'
  | 'shipment-dispatched'
  | 'freight-transferred'
  | 'workshop-produced'

export type DigMaterialTimbre = 'soft' | 'hard' | 'precious'

export type SoundCue =
  | {
      category: 'dig-hit'
      timbre: DigMaterialTimbre
      block: MineableBlockType
      frequencyHz: number
      brightness: number
      gain: number
      delaySec: number
    }
  | {
      category: 'block-mined'
      block: MineableBlockType
      isMineral: boolean
      crumbleFreqHz: number
      chimeFrequencyHz: number | null
      chimeBrightness: number
      gain: number
      delaySec: number
    }
  | {
      category: 'build-hit'
      buildingType: BuildingType
      frequencyHz: number
      gain: number
      delaySec: number
    }
  | {
      category: 'building-completed'
      buildingType: BuildingType
      rootFrequencyHz: number
      intervalFrequencyHz: number
      gain: number
      delaySec: number
    }
  | {
      category: 'dwarf-landed'
      fallDistance: number
      frequencyHz: number
      gain: number
      delaySec: number
    }
  | {
      category: 'shipment-dispatched'
      count: number
      frequencyHz: number
      gain: number
      delaySec: number
    }
  | {
      category: 'freight-transferred'
      count: number
      frequencyHz: number
      gain: number
      delaySec: number
    }
  | {
      category: 'workshop-produced'
      outputCount: number
      frequencyHz: number
      gain: number
      delaySec: number
    }

export type SoundPlannerState = {
  lastTriggeredAt: Partial<Record<SoundCategory, number>>
  recentCueTimes: readonly number[]
}

export const INITIAL_SOUND_PLANNER_STATE: SoundPlannerState = {
  lastTriggeredAt: {},
  recentCueTimes: [],
}

type DigMaterialProfile = {
  timbre: DigMaterialTimbre
  frequencyHz: number
  brightness: number
  priority: number
}

export const DIG_MATERIAL_PROFILES: Record<
  MineableBlockType,
  DigMaterialProfile
> = {
  loam: { timbre: 'soft', frequencyHz: 155, brightness: 0.2, priority: 1 },
  dirt: { timbre: 'soft', frequencyHz: 165, brightness: 0.22, priority: 1 },
  clay: { timbre: 'soft', frequencyHz: 175, brightness: 0.24, priority: 1 },
  grass: { timbre: 'soft', frequencyHz: 185, brightness: 0.28, priority: 1 },
  'packed-soil': {
    timbre: 'soft',
    frequencyHz: 195,
    brightness: 0.26,
    priority: 1,
  },
  sand: { timbre: 'soft', frequencyHz: 215, brightness: 0.34, priority: 1 },
  mushroom: { timbre: 'soft', frequencyHz: 225, brightness: 0.32, priority: 1 },
  snow: { timbre: 'soft', frequencyHz: 240, brightness: 0.38, priority: 1 },
  sandstone: { timbre: 'hard', frequencyHz: 610, brightness: 0.5, priority: 2 },
  'red-stone': {
    timbre: 'hard',
    frequencyHz: 645,
    brightness: 0.52,
    priority: 2,
  },
  stone: { timbre: 'hard', frequencyHz: 680, brightness: 0.55, priority: 2 },
  coal: { timbre: 'hard', frequencyHz: 740, brightness: 0.6, priority: 3 },
  iron: { timbre: 'hard', frequencyHz: 880, brightness: 0.72, priority: 4 },
  ice: { timbre: 'hard', frequencyHz: 960, brightness: 0.74, priority: 2 },
  crystal: {
    timbre: 'precious',
    frequencyHz: 1320,
    brightness: 0.88,
    priority: 5,
  },
  relic: {
    timbre: 'precious',
    frequencyHz: 1560,
    brightness: 1.0,
    priority: 6,
  },
}

type MineralChimeProfile = {
  frequencyHz: number
  brightness: number
  priority: number
}

export const MINERAL_CHIME_PROFILES: Partial<
  Record<MineableBlockType, MineralChimeProfile>
> = {
  coal: { frequencyHz: 587.33, brightness: 0.45, priority: 2 },
  iron: { frequencyHz: 783.99, brightness: 0.65, priority: 3 },
  crystal: { frequencyHz: 1174.66, brightness: 0.85, priority: 4 },
  relic: { frequencyHz: 1567.98, brightness: 1.0, priority: 5 },
}

const BASE_COOLDOWN_MS: Record<SoundCategory, number> = {
  'dig-hit': 80,
  'block-mined': 90,
  'build-hit': 90,
  'building-completed': 160,
  'dwarf-landed': 130,
  'shipment-dispatched': 220,
  'freight-transferred': 220,
  'workshop-produced': 190,
}

const SPEED_COOLDOWN_SCALE: Record<SimulationSpeed, number> = {
  1: 1,
  2: 1.38,
  4: 1.88,
}

const SPEED_GAIN_SCALE: Record<SimulationSpeed, number> = {
  1: 1,
  2: 0.75,
  4: 0.55,
}

const MAX_CUES_PER_BATCH: Record<SimulationSpeed, number> = {
  1: 3,
  2: 2,
  4: 2,
}

export const POLYPHONY_WINDOW_MS = 180

const MAX_VOICES_IN_WINDOW: Record<SimulationSpeed, number> = {
  1: 6,
  2: 4,
  4: 3,
}

const BUILDING_PRIORITY: Record<BuildingType, number> = {
  stockpile: 5,
  outpost: 4,
  depot: 3,
  bridge: 2,
  ladder: 1,
}

const BUILDING_CHORD_ROOT: Record<BuildingType, number> = {
  stockpile: 392,
  outpost: 440,
  depot: 493.88,
  bridge: 523.25,
  ladder: 587.33,
}

const BUILD_HIT_PITCH: Record<BuildingType, number> = {
  stockpile: 240,
  outpost: 260,
  depot: 280,
  bridge: 300,
  ladder: 330,
}

function deterministicPitchJitter(x: number, y: number, tick: number): number {
  const hash = Math.abs((x * 7 + y * 13 + tick * 3) % 7) - 3
  return 1 + hash * 0.015
}

type Candidate = {
  category: SoundCategory
  priority: number
  rankWithinCategory: number
  buildCue: (gainScale: number, delaySec: number) => SoundCue
}

function eventToCandidate(event: SimulationEvent): Candidate | null {
  switch (event.type) {
    case 'dig-hit': {
      const profile = DIG_MATERIAL_PROFILES[event.block]
      const jitter = deterministicPitchJitter(
        event.position.x,
        event.position.y,
        event.tick,
      )
      return {
        category: 'dig-hit',
        priority: profile.timbre === 'precious' ? 5 : 2,
        rankWithinCategory:
          profile.priority * 10 + event.progress / Math.max(1, event.duration),
        buildCue: (gainScale, delaySec) => ({
          category: 'dig-hit',
          timbre: profile.timbre,
          block: event.block,
          frequencyHz: Math.round(profile.frequencyHz * jitter * 10) / 10,
          brightness: profile.brightness,
          gain:
            (profile.timbre === 'soft'
              ? 0.24
              : profile.timbre === 'precious'
                ? 0.22
                : 0.2) * gainScale,
          delaySec,
        }),
      }
    }

    case 'block-mined': {
      const chime = MINERAL_CHIME_PROFILES[event.block]
      const isMineral = event.isMineral || chime !== undefined
      const profile = DIG_MATERIAL_PROFILES[event.block]
      const crumbleFreqHz =
        profile.timbre === 'soft' ? 280 : profile.timbre === 'hard' ? 420 : 520
      return {
        category: 'block-mined',
        priority: isMineral ? 7 : 4,
        rankWithinCategory: chime ? chime.priority * 10 : profile.priority,
        buildCue: (gainScale, delaySec) => ({
          category: 'block-mined',
          block: event.block,
          isMineral,
          crumbleFreqHz,
          chimeFrequencyHz: chime ? chime.frequencyHz : isMineral ? 880 : null,
          chimeBrightness: chime ? chime.brightness : isMineral ? 0.65 : 0,
          gain: (isMineral ? 0.28 : 0.22) * gainScale,
          delaySec,
        }),
      }
    }

    case 'build-hit': {
      const baseHz = BUILD_HIT_PITCH[event.buildingType]
      const jitter = deterministicPitchJitter(
        event.position.x,
        event.position.y,
        event.tick,
      )
      return {
        category: 'build-hit',
        priority: 2,
        rankWithinCategory: BUILDING_PRIORITY[event.buildingType],
        buildCue: (gainScale, delaySec) => ({
          category: 'build-hit',
          buildingType: event.buildingType,
          frequencyHz: Math.round(baseHz * jitter * 10) / 10,
          gain: 0.21 * gainScale,
          delaySec,
        }),
      }
    }

    case 'building-completed': {
      const rootHz = BUILDING_CHORD_ROOT[event.buildingType]
      return {
        category: 'building-completed',
        priority: 8,
        rankWithinCategory: BUILDING_PRIORITY[event.buildingType],
        buildCue: (gainScale, delaySec) => ({
          category: 'building-completed',
          buildingType: event.buildingType,
          rootFrequencyHz: rootHz,
          intervalFrequencyHz: Math.round(rootHz * 1.5 * 100) / 100,
          gain: 0.26 * gainScale,
          delaySec,
        }),
      }
    }

    case 'dwarf-landed': {
      const clampedFall = Math.max(1, Math.min(8, event.fallDistance))
      return {
        category: 'dwarf-landed',
        priority: 1,
        rankWithinCategory: clampedFall,
        buildCue: (gainScale, delaySec) => ({
          category: 'dwarf-landed',
          fallDistance: event.fallDistance,
          frequencyHz: 115 + clampedFall * 6,
          gain: (0.16 + clampedFall * 0.015) * gainScale,
          delaySec,
        }),
      }
    }

    case 'shipment-dispatched': {
      return {
        category: 'shipment-dispatched',
        priority: 5,
        rankWithinCategory: event.count,
        buildCue: (gainScale, delaySec) => ({
          category: 'shipment-dispatched',
          count: event.count,
          frequencyHz: 523.25,
          gain: 0.18 * gainScale,
          delaySec,
        }),
      }
    }

    case 'freight-transferred': {
      return {
        category: 'freight-transferred',
        priority: 3,
        rankWithinCategory: event.count,
        buildCue: (gainScale, delaySec) => ({
          category: 'freight-transferred',
          count: event.count,
          frequencyHz: 392,
          gain: 0.15 * gainScale,
          delaySec,
        }),
      }
    }

    case 'workshop-produced': {
      return {
        category: 'workshop-produced',
        priority: 6,
        rankWithinCategory: event.outputCount,
        buildCue: (gainScale, delaySec) => ({
          category: 'workshop-produced',
          outputCount: event.outputCount,
          frequencyHz: 659.25,
          gain: 0.19 * gainScale,
          delaySec,
        }),
      }
    }

    case 'block-deposited':
      return null
  }
}

export function getCategoryCooldownMs(
  category: SoundCategory,
  speed: SimulationSpeed,
): number {
  return Math.round(BASE_COOLDOWN_MS[category] * SPEED_COOLDOWN_SCALE[speed])
}

export function planSoundCues(
  events: readonly SimulationEvent[],
  speed: SimulationSpeed,
  nowMs: number,
  state: SoundPlannerState = INITIAL_SOUND_PLANNER_STATE,
): { cues: SoundCue[]; nextState: SoundPlannerState } {
  const activeWindow = state.recentCueTimes.filter(
    (time) => time <= nowMs && nowMs - time < POLYPHONY_WINDOW_MS,
  )

  if (events.length === 0) {
    return {
      cues: [],
      nextState:
        activeWindow.length === state.recentCueTimes.length
          ? state
          : { ...state, recentCueTimes: activeWindow },
    }
  }

  // Pick the highest-ranked event per category in this tick batch.
  const bestByCategory = new Map<SoundCategory, Candidate>()
  for (const event of events) {
    const candidate = eventToCandidate(event)
    if (!candidate) continue
    const existing = bestByCategory.get(candidate.category)
    if (
      !existing ||
      candidate.rankWithinCategory > existing.rankWithinCategory
    ) {
      bestByCategory.set(candidate.category, candidate)
    }
  }

  if (bestByCategory.size === 0) {
    return {
      cues: [],
      nextState: { ...state, recentCueTimes: activeWindow },
    }
  }

  const ready: Candidate[] = []
  for (const candidate of bestByCategory.values()) {
    const lastAt = state.lastTriggeredAt[candidate.category]
    const cooldownMs = getCategoryCooldownMs(candidate.category, speed)
    if (
      lastAt === undefined ||
      nowMs < lastAt ||
      nowMs - lastAt >= cooldownMs
    ) {
      ready.push(candidate)
    }
  }

  if (ready.length === 0) {
    return {
      cues: [],
      nextState: { ...state, recentCueTimes: activeWindow },
    }
  }

  ready.sort((a, b) => b.priority - a.priority)

  const polyphonyRemaining = Math.max(
    0,
    MAX_VOICES_IN_WINDOW[speed] - activeWindow.length,
  )
  const budget = Math.min(MAX_CUES_PER_BATCH[speed], polyphonyRemaining)
  if (budget === 0) {
    return {
      cues: [],
      nextState: { ...state, recentCueTimes: activeWindow },
    }
  }

  const selected = ready.slice(0, budget)
  const gainScale = SPEED_GAIN_SCALE[speed]
  const nextLastTriggeredAt = { ...state.lastTriggeredAt }
  const nextRecentCueTimes = activeWindow.slice()
  const cues: SoundCue[] = []

  for (let index = 0; index < selected.length; index += 1) {
    const candidate = selected[index]
    const delaySec = index * 0.018
    cues.push(candidate.buildCue(gainScale, delaySec))
    nextLastTriggeredAt[candidate.category] = nowMs
    nextRecentCueTimes.push(nowMs)
  }

  return {
    cues,
    nextState: {
      lastTriggeredAt: nextLastTriggeredAt,
      recentCueTimes: nextRecentCueTimes,
    },
  }
}
