import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MINEABLE_BLOCKS, MINERAL_BLOCKS } from '../game/content'
import type { SimulationEvent } from '../game/events'
import type { MineableBlockType } from '../game/types'
import { createSoundEngine } from './soundEngine'
import {
  DIG_MATERIAL_PROFILES,
  getCategoryCooldownMs,
  INITIAL_SOUND_PLANNER_STATE,
  planSoundCues,
} from './soundPlanner'
import {
  createSoundStore,
  DEFAULT_SOUND_ENABLED,
  DEFAULT_SOUND_VOLUME,
  loadSoundPreferences,
  SOUND_STORAGE_KEY,
} from './soundPreferences'

function makeDigHit(
  block: MineableBlockType,
  tick = 1,
  x = 10,
  y = 20,
): SimulationEvent {
  return {
    type: 'dig-hit',
    tick,
    dwarfId: 'dwarf-1',
    position: { x, y },
    block,
    progress: 1,
    duration: 3,
  }
}

function createMockAudioContext(initialState: AudioContextState = 'running') {
  const createdNodes = {
    oscillators: 0,
    bufferSources: 0,
    filters: 0,
    gains: 0,
    compressors: 0,
  }

  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  })

  const mockCtx = {
    state: initialState as AudioContextState,
    currentTime: 10,
    sampleRate: 44100,
    destination: {},
    resume: vi.fn(async () => {
      await Promise.resolve()
      mockCtx.state = 'running'
    }),
    close: vi.fn(async () => {
      mockCtx.state = 'closed'
    }),
    createGain: vi.fn(() => {
      createdNodes.gains += 1
      return {
        gain: makeParam(1),
        connect: vi.fn(),
      }
    }),
    createDynamicsCompressor: vi.fn(() => {
      createdNodes.compressors += 1
      return {
        threshold: makeParam(-14),
        knee: makeParam(12),
        ratio: makeParam(4),
        attack: makeParam(0.003),
        release: makeParam(0.12),
        connect: vi.fn(),
      }
    }),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => {
      createdNodes.bufferSources += 1
      return {
        buffer: null,
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }
    }),
    createBiquadFilter: vi.fn(() => {
      createdNodes.filters += 1
      return {
        type: 'lowpass',
        frequency: makeParam(400),
        Q: makeParam(1),
        connect: vi.fn(),
      }
    }),
    createOscillator: vi.fn(() => {
      createdNodes.oscillators += 1
      return {
        type: 'sine',
        frequency: makeParam(440),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      }
    }),
  }

  return {
    mockCtx: mockCtx as unknown as AudioContext,
    raw: mockCtx,
    createdNodes,
  }
}

describe('soundPlanner', () => {
  it('assigns distinct soft, hard, and precious profiles to every mineable block', () => {
    for (const block of MINEABLE_BLOCKS) {
      expect(DIG_MATERIAL_PROFILES[block]).toBeDefined()
    }

    const { cues: dirtCues } = planSoundCues([makeDigHit('dirt')], 1, 1000)
    const { cues: stoneCues } = planSoundCues([makeDigHit('stone')], 1, 1000)
    const { cues: crystalCues } = planSoundCues(
      [makeDigHit('crystal')],
      1,
      1000,
    )
    const { cues: relicCues } = planSoundCues([makeDigHit('relic')], 1, 1000)

    expect(dirtCues[0]).toMatchObject({ category: 'dig-hit', timbre: 'soft' })
    expect(stoneCues[0]).toMatchObject({ category: 'dig-hit', timbre: 'hard' })
    expect(crystalCues[0]).toMatchObject({
      category: 'dig-hit',
      timbre: 'precious',
    })
    expect(relicCues[0]).toMatchObject({
      category: 'dig-hit',
      timbre: 'precious',
    })

    if (
      dirtCues[0].category === 'dig-hit' &&
      stoneCues[0].category === 'dig-hit' &&
      crystalCues[0].category === 'dig-hit' &&
      relicCues[0].category === 'dig-hit'
    ) {
      expect(dirtCues[0].frequencyHz).toBeLessThan(stoneCues[0].frequencyHz)
      expect(stoneCues[0].frequencyHz).toBeLessThan(crystalCues[0].frequencyHz)
      expect(crystalCues[0].frequencyHz).toBeLessThan(relicCues[0].frequencyHz)
    }
  })

  it('adds gentle harmonic chimes for mined minerals with relic brightest', () => {
    const commonMined: SimulationEvent = {
      type: 'block-mined',
      tick: 2,
      dwarfId: 'dwarf-1',
      position: { x: 5, y: 12 },
      block: 'dirt',
      isMineral: false,
    }
    const coalMined: SimulationEvent = {
      ...commonMined,
      block: 'coal',
      isMineral: true,
    }
    const relicMined: SimulationEvent = {
      ...commonMined,
      block: 'relic',
      isMineral: true,
    }

    const commonCue = planSoundCues([commonMined], 1, 1000).cues[0]
    const coalCue = planSoundCues([coalMined], 1, 1000).cues[0]
    const relicCue = planSoundCues([relicMined], 1, 1000).cues[0]

    expect(commonCue).toMatchObject({
      category: 'block-mined',
      isMineral: false,
      chimeFrequencyHz: null,
    })
    expect(coalCue).toMatchObject({
      category: 'block-mined',
      isMineral: true,
    })
    expect(relicCue).toMatchObject({
      category: 'block-mined',
      isMineral: true,
      chimeBrightness: 1,
    })

    if (
      coalCue.category === 'block-mined' &&
      relicCue.category === 'block-mined'
    ) {
      expect(coalCue.chimeFrequencyHz).not.toBeNull()
      expect(relicCue.chimeFrequencyHz).toBeGreaterThan(
        coalCue.chimeFrequencyHz ?? 0,
      )
      expect(relicCue.chimeBrightness).toBeGreaterThan(coalCue.chimeBrightness)
    }

    for (const block of MINERAL_BLOCKS) {
      const cue = planSoundCues(
        [
          {
            ...commonMined,
            block: block as SimulationEvent extends { type: 'block-mined' }
              ? never
              : 'coal',
            isMineral: true,
          },
        ],
        1,
        1000,
      ).cues[0]
      expect(cue?.category).toBe('block-mined')
    }
  })

  it('maps build, landing, and logistics events while ignoring block-deposited', () => {
    const events: SimulationEvent[] = [
      {
        type: 'block-deposited',
        tick: 1,
        dwarfId: 'd1',
        position: { x: 1, y: 1 },
        buildingId: 'b1',
        block: 'stone',
        count: 2,
      },
      {
        type: 'build-hit',
        tick: 1,
        dwarfId: 'd1',
        position: { x: 2, y: 1 },
        buildingId: 'b2',
        buildingType: 'ladder',
      },
      {
        type: 'building-completed',
        tick: 1,
        buildingId: 'b2',
        buildingType: 'outpost',
        position: { x: 2, y: 1 },
        width: 2,
        height: 2,
      },
      {
        type: 'dwarf-landed',
        tick: 1,
        dwarfId: 'd2',
        position: { x: 3, y: 1 },
        fallDistance: 4,
      },
    ]

    const { cues } = planSoundCues(events, 1, 1000)
    expect(cues.map((cue) => cue.category)).toEqual([
      'building-completed',
      'build-hit',
      'dwarf-landed',
    ])
    expect(cues[0]).toMatchObject({
      category: 'building-completed',
      rootFrequencyHz: 440,
      intervalFrequencyHz: 660,
    })

    const logistics = planSoundCues(
      [
        {
          type: 'shipment-dispatched',
          tick: 2,
          position: { x: 0, y: 0 },
          count: 5,
          buildingId: 's1',
        },
        {
          type: 'freight-transferred',
          tick: 2,
          from: { x: 0, y: 0 },
          to: { x: 4, y: 0 },
          path: [],
          count: 3,
        },
        {
          type: 'workshop-produced',
          tick: 2,
          position: { x: 2, y: 0 },
          buildingId: 'o1',
          input: 'dirt',
          inputCount: 2,
          outputCount: 1,
        },
      ],
      1,
      2000,
    ).cues
    expect(logistics.map((cue) => cue.category)).toEqual([
      'workshop-produced',
      'shipment-dispatched',
      'freight-transferred',
    ])
  })

  it('prefers higher-priority material within the same category batch', () => {
    const { cues } = planSoundCues(
      [makeDigHit('dirt', 1), makeDigHit('crystal', 1), makeDigHit('stone', 1)],
      1,
      1000,
    )
    expect(cues).toHaveLength(1)
    expect(cues[0]).toMatchObject({
      category: 'dig-hit',
      block: 'crystal',
      timbre: 'precious',
    })
  })

  it('rate-limits by speed and softens gain at 2x and 4x', () => {
    expect(getCategoryCooldownMs('dig-hit', 1)).toBeLessThan(
      getCategoryCooldownMs('dig-hit', 2),
    )
    expect(getCategoryCooldownMs('dig-hit', 2)).toBeLessThan(
      getCategoryCooldownMs('dig-hit', 4),
    )

    // At 1x, 100ms ticks pass every dig-hit (80ms cooldown).
    let state1 = INITIAL_SOUND_PLANNER_STATE
    let count1 = 0
    for (let step = 0; step < 5; step += 1) {
      const result = planSoundCues(
        [makeDigHit('stone', step)],
        1,
        step * 100,
        state1,
      )
      count1 += result.cues.length
      state1 = result.nextState
    }
    expect(count1).toBe(5)

    // At 4x, 100ms ticks trigger fewer dig-hit cues because cooldown is longer.
    let state4 = INITIAL_SOUND_PLANNER_STATE
    let count4 = 0
    for (let step = 0; step < 5; step += 1) {
      const result = planSoundCues(
        [makeDigHit('stone', step)],
        4,
        step * 100,
        state4,
      )
      count4 += result.cues.length
      state4 = result.nextState
    }
    expect(count4).toBeLessThan(count1)
    expect(count4).toBe(3)

    const gain1 =
      planSoundCues([makeDigHit('stone')], 1, 1000).cues[0]?.gain ?? 0
    const gain2 =
      planSoundCues([makeDigHit('stone')], 2, 1000).cues[0]?.gain ?? 0
    const gain4 =
      planSoundCues([makeDigHit('stone')], 4, 1000).cues[0]?.gain ?? 0
    expect(gain1).toBeGreaterThan(gain2)
    expect(gain2).toBeGreaterThan(gain4)
  })

  it('caps per-batch and sliding-window polyphony without dropping priority cues', () => {
    const burst: SimulationEvent[] = [
      makeDigHit('stone', 1),
      {
        type: 'build-hit',
        tick: 1,
        dwarfId: 'd2',
        position: { x: 1, y: 1 },
        buildingId: 'b1',
        buildingType: 'ladder',
      },
      {
        type: 'building-completed',
        tick: 1,
        buildingId: 'b1',
        buildingType: 'depot',
        position: { x: 1, y: 1 },
        width: 1,
        height: 1,
      },
      {
        type: 'block-mined',
        tick: 1,
        dwarfId: 'd3',
        position: { x: 5, y: 5 },
        block: 'crystal',
        isMineral: true,
      },
    ]

    // At 4x, batch cap is 2 and window polyphony cap is 3.
    const first = planSoundCues(burst, 4, 1000, INITIAL_SOUND_PLANNER_STATE)
    expect(first.cues.map((c) => c.category)).toEqual([
      'building-completed',
      'block-mined',
    ])

    // 50ms later, only 1 voice remains in the 180ms window for 4x speed;
    // dig-hit wasn't triggered on the first batch so its cooldown wasn't consumed.
    const second = planSoundCues(
      [makeDigHit('stone', 2), { ...burst[1], tick: 2 }],
      4,
      1050,
      first.nextState,
    )
    expect(second.cues).toHaveLength(1)

    // Immediate third call at 1100ms hits the 3-voice window limit at 4x.
    const third = planSoundCues(
      [
        {
          type: 'workshop-produced',
          tick: 3,
          position: { x: 0, y: 0 },
          buildingId: 'o1',
          input: 'dirt',
          inputCount: 2,
          outputCount: 1,
        },
      ],
      4,
      1100,
      second.nextState,
    )
    expect(third.cues).toHaveLength(0)

    // Once the 180ms window expires (1000 -> 1190), voices can fire again.
    const fourth = planSoundCues(
      [
        {
          type: 'workshop-produced',
          tick: 4,
          position: { x: 0, y: 0 },
          buildingId: 'o1',
          input: 'dirt',
          inputCount: 2,
          outputCount: 1,
        },
      ],
      4,
      1190,
      third.nextState,
    )
    expect(fourth.cues).toHaveLength(1)
  })
})

describe('soundEngine', () => {
  it('gracefully no-ops when AudioContext is unavailable', () => {
    const engine = createSoundEngine()
    expect(engine.isSupported()).toBe(false)
    expect(engine.isRunning()).toBe(false)
    expect(engine.unlock()).toBe(false)

    const { cues } = planSoundCues([makeDigHit('stone')], 1, 1000)
    expect(engine.playCues(cues)).toBe(0)
    expect(() => engine.setVolume(0.5)).not.toThrow()
    expect(() => engine.dispose()).not.toThrow()
  })

  it('handles AudioContext creation errors without throwing', () => {
    const engine = createSoundEngine(() => {
      throw new Error('audio blocked')
    })
    expect(engine.unlock()).toBe(false)
    expect(engine.isRunning()).toBe(false)
    expect(
      engine.playCues(planSoundCues([makeDigHit('dirt')], 1, 1000).cues),
    ).toBe(0)
  })

  it('resumes suspended contexts, synthesizes cues when running, and disposes cleanly', async () => {
    const mocks: ReturnType<typeof createMockAudioContext>[] = []
    const engine = createSoundEngine(() => {
      const next = createMockAudioContext('suspended')
      mocks.push(next)
      return next.mockCtx
    })

    expect(engine.isSupported()).toBe(true)
    expect(engine.unlock()).toBe(true)
    const mock = mocks[0]
    expect(mock.raw.resume).toHaveBeenCalledTimes(1)

    // Before resume resolves, suspended context should not queue stale cues.
    const { cues: preResumeCues } = planSoundCues([makeDigHit('dirt')], 1, 500)
    expect(engine.isRunning()).toBe(false)
    expect(engine.playCues(preResumeCues)).toBe(0)

    // Once running, all cue types synthesize cleanly.
    await mock.raw.resume.mock.results[0]?.value
    expect(engine.isRunning()).toBe(true)

    const allEvents: SimulationEvent[] = [
      makeDigHit('dirt', 1),
      makeDigHit('stone', 2),
      makeDigHit('crystal', 3),
      {
        type: 'block-mined',
        tick: 4,
        dwarfId: 'd1',
        position: { x: 1, y: 1 },
        block: 'relic',
        isMineral: true,
      },
      {
        type: 'build-hit',
        tick: 5,
        dwarfId: 'd1',
        position: { x: 2, y: 1 },
        buildingId: 'b1',
        buildingType: 'bridge',
      },
      {
        type: 'building-completed',
        tick: 6,
        buildingId: 'b1',
        buildingType: 'bridge',
        position: { x: 2, y: 1 },
        width: 1,
        height: 1,
      },
      {
        type: 'dwarf-landed',
        tick: 7,
        dwarfId: 'd1',
        position: { x: 3, y: 1 },
        fallDistance: 3,
      },
      {
        type: 'shipment-dispatched',
        tick: 8,
        position: { x: 0, y: 0 },
        count: 4,
        buildingId: 's1',
      },
      {
        type: 'freight-transferred',
        tick: 9,
        from: { x: 0, y: 0 },
        to: { x: 3, y: 0 },
        path: [],
        count: 2,
      },
      {
        type: 'workshop-produced',
        tick: 10,
        position: { x: 2, y: 0 },
        buildingId: 'o1',
        input: 'stone',
        inputCount: 2,
        outputCount: 1,
      },
    ]

    const individualCues = allEvents.flatMap(
      (event, index) => planSoundCues([event], 1, 1000 + index * 500).cues,
    )
    expect(engine.playCues(individualCues)).toBe(individualCues.length)
    expect(mock.createdNodes.oscillators).toBeGreaterThan(0)
    expect(mock.createdNodes.bufferSources).toBeGreaterThan(0)

    // Volume 0 silences playback without throwing.
    engine.setVolume(0)
    expect(engine.playCues(individualCues)).toBe(0)

    // Dispose closes context and allows subsequent re-unlock (e.g. StrictMode remount).
    engine.dispose()
    expect(mock.raw.close).toHaveBeenCalledTimes(1)
    expect(engine.isRunning()).toBe(false)
    expect(engine.unlock()).toBe(true)
    expect(mocks).toHaveLength(2)
  })
})

describe('soundPreferences', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('defaults to muted opt-in state and recovers from invalid stored JSON', () => {
    expect(loadSoundPreferences()).toEqual({
      enabled: DEFAULT_SOUND_ENABLED,
      volume: DEFAULT_SOUND_VOLUME,
    })

    window.localStorage.setItem(SOUND_STORAGE_KEY, '{broken-json')
    expect(loadSoundPreferences()).toEqual({
      enabled: false,
      volume: DEFAULT_SOUND_VOLUME,
    })
  })

  it('persists mute toggle and clamped volume in localStorage', () => {
    const store = createSoundStore()
    expect(store.getState().soundEnabled).toBe(false)
    expect(store.getState().soundVolume).toBe(DEFAULT_SOUND_VOLUME)

    store.getState().toggleSound()
    expect(store.getState().soundEnabled).toBe(true)

    store.getState().setSoundVolume(1.4)
    expect(store.getState().soundVolume).toBe(1)

    store.getState().setSoundVolume(-0.2)
    expect(store.getState().soundVolume).toBe(0)

    store.getState().setSoundVolume(0.45)
    const reloaded = createSoundStore()
    expect(reloaded.getState().soundEnabled).toBe(true)
    expect(reloaded.getState().soundVolume).toBe(0.45)
  })

  it('survives SecurityError or QuotaExceededError on localStorage access', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })

    const store = createSoundStore()
    expect(store.getState().soundEnabled).toBe(false)
    expect(() => store.getState().setSoundEnabled(true)).not.toThrow()
    expect(store.getState().soundEnabled).toBe(true)
    expect(() => store.getState().setSoundVolume(0.8)).not.toThrow()
    expect(store.getState().soundVolume).toBe(0.8)
  })
})
