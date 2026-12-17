import type { SoundCue } from './soundPlanner'
import { clampSoundVolume, DEFAULT_SOUND_VOLUME } from './soundPreferences'

const MASTER_GAIN_CEILING = 0.45
const NOISE_BUFFER_DURATION_SEC = 0.25
const MIN_EXPONENTIAL_VALUE = 0.0001

export type AudioContextFactory = () => AudioContext

function resolveAudioContextConstructor(): (new () => AudioContext) | null {
  try {
    if (typeof window === 'undefined') return null
    const win = window as Window & {
      AudioContext?: new () => AudioContext
      webkitAudioContext?: new () => AudioContext
    }
    return win.AudioContext ?? win.webkitAudioContext ?? null
  } catch {
    return null
  }
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer | null {
  try {
    const sampleRate = Math.max(8000, ctx.sampleRate || 44100)
    const length = Math.max(
      1,
      Math.floor(sampleRate * NOISE_BUFFER_DURATION_SEC),
    )
    const buffer = ctx.createBuffer(1, length, sampleRate)
    const data = buffer.getChannelData(0)
    // Subtle pink-ish smoothing so bursts feel earthy rather than harsh white static.
    let last = 0
    for (let index = 0; index < length; index += 1) {
      const white = Math.random() * 2 - 1
      last = last * 0.45 + white * 0.55
      data[index] = last
    }
    return buffer
  } catch {
    return null
  }
}

type ToneOptions = {
  type: OscillatorType
  freqStart: number
  freqEnd?: number
  startTime: number
  duration: number
  peakGain: number
  attackSec?: number
  filterType?: BiquadFilterType
  filterFreq?: number
  q?: number
}

function scheduleTone(
  ctx: AudioContext,
  destination: AudioNode,
  options: ToneOptions,
): void {
  const osc = ctx.createOscillator()
  const gainNode = ctx.createGain()
  const attackSec = options.attackSec ?? 0.004
  const endTime = options.startTime + Math.max(0.02, options.duration)
  const peak = Math.max(MIN_EXPONENTIAL_VALUE, options.peakGain)

  osc.type = options.type
  osc.frequency.setValueAtTime(
    Math.max(20, options.freqStart),
    options.startTime,
  )
  if (options.freqEnd !== undefined && options.freqEnd !== options.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, options.freqEnd),
      endTime,
    )
  }

  gainNode.gain.setValueAtTime(MIN_EXPONENTIAL_VALUE, options.startTime)
  gainNode.gain.linearRampToValueAtTime(peak, options.startTime + attackSec)
  gainNode.gain.exponentialRampToValueAtTime(MIN_EXPONENTIAL_VALUE, endTime)

  if (options.filterType && options.filterFreq) {
    const filter = ctx.createBiquadFilter()
    filter.type = options.filterType
    filter.frequency.setValueAtTime(options.filterFreq, options.startTime)
    if (options.q !== undefined) {
      filter.Q.setValueAtTime(options.q, options.startTime)
    }
    osc.connect(filter)
    filter.connect(gainNode)
  } else {
    osc.connect(gainNode)
  }

  gainNode.connect(destination)
  osc.start(options.startTime)
  osc.stop(endTime + 0.01)
}

type NoiseOptions = {
  startTime: number
  duration: number
  peakGain: number
  filterType: BiquadFilterType
  freqStart: number
  freqEnd?: number
  q?: number
}

function scheduleNoiseBurst(
  ctx: AudioContext,
  destination: AudioNode,
  noiseBuffer: AudioBuffer | null,
  options: NoiseOptions,
): void {
  if (!noiseBuffer) return
  const source = ctx.createBufferSource()
  source.buffer = noiseBuffer

  const filter = ctx.createBiquadFilter()
  filter.type = options.filterType
  const endTime = options.startTime + Math.max(0.015, options.duration)
  filter.frequency.setValueAtTime(
    Math.max(40, options.freqStart),
    options.startTime,
  )
  if (options.freqEnd !== undefined && options.freqEnd !== options.freqStart) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(40, options.freqEnd),
      endTime,
    )
  }
  if (options.q !== undefined) {
    filter.Q.setValueAtTime(options.q, options.startTime)
  }

  const gainNode = ctx.createGain()
  const peak = Math.max(MIN_EXPONENTIAL_VALUE, options.peakGain)
  gainNode.gain.setValueAtTime(MIN_EXPONENTIAL_VALUE, options.startTime)
  gainNode.gain.linearRampToValueAtTime(peak, options.startTime + 0.004)
  gainNode.gain.exponentialRampToValueAtTime(MIN_EXPONENTIAL_VALUE, endTime)

  source.connect(filter)
  filter.connect(gainNode)
  gainNode.connect(destination)

  source.start(options.startTime)
  source.stop(endTime + 0.01)
}

function synthesizeCue(
  ctx: AudioContext,
  destination: AudioNode,
  noiseBuffer: AudioBuffer | null,
  cue: SoundCue,
  baseTime: number,
): void {
  const startTime = baseTime + Math.max(0, cue.delaySec)

  switch (cue.category) {
    case 'dig-hit': {
      if (cue.timbre === 'soft') {
        scheduleTone(ctx, destination, {
          type: 'sine',
          freqStart: cue.frequencyHz,
          freqEnd: cue.frequencyHz * 0.54,
          startTime,
          duration: 0.075,
          peakGain: cue.gain,
        })
        scheduleNoiseBurst(ctx, destination, noiseBuffer, {
          startTime,
          duration: 0.045,
          peakGain: cue.gain * 0.45,
          filterType: 'lowpass',
          freqStart: 480 + cue.brightness * 350,
          freqEnd: 180,
        })
      } else if (cue.timbre === 'hard') {
        scheduleTone(ctx, destination, {
          type: 'triangle',
          freqStart: cue.frequencyHz,
          freqEnd: cue.frequencyHz * 0.84,
          startTime,
          duration: 0.08,
          peakGain: cue.gain * 0.85,
          filterType: 'bandpass',
          filterFreq: cue.frequencyHz * 1.15,
          q: 2.2,
        })
        scheduleNoiseBurst(ctx, destination, noiseBuffer, {
          startTime,
          duration: 0.025,
          peakGain: cue.gain * 0.4,
          filterType: 'bandpass',
          freqStart: Math.min(4800, cue.frequencyHz * 2.1),
          q: 3,
        })
      } else {
        scheduleTone(ctx, destination, {
          type: 'sine',
          freqStart: cue.frequencyHz,
          freqEnd: cue.frequencyHz * 0.99,
          startTime,
          duration: 0.16,
          peakGain: cue.gain * 0.78,
        })
        scheduleTone(ctx, destination, {
          type: 'sine',
          freqStart: cue.frequencyHz * 1.5,
          startTime: startTime + 0.008,
          duration: 0.14,
          peakGain: cue.gain * 0.3,
        })
      }
      return
    }

    case 'block-mined': {
      scheduleNoiseBurst(ctx, destination, noiseBuffer, {
        startTime,
        duration: 0.125,
        peakGain: cue.gain * 0.75,
        filterType: 'lowpass',
        freqStart: cue.crumbleFreqHz,
        freqEnd: Math.max(90, cue.crumbleFreqHz * 0.42),
      })
      scheduleTone(ctx, destination, {
        type: 'sine',
        freqStart: 105,
        freqEnd: 52,
        startTime,
        duration: 0.09,
        peakGain: cue.gain * 0.65,
      })

      if (cue.chimeFrequencyHz !== null) {
        const isRelic = cue.block === 'relic'
        const chimeDuration = isRelic ? 0.32 : 0.22
        scheduleTone(ctx, destination, {
          type: 'sine',
          freqStart: cue.chimeFrequencyHz,
          startTime: startTime + 0.015,
          duration: chimeDuration,
          peakGain: cue.gain * (0.52 + cue.chimeBrightness * 0.25),
        })
        scheduleTone(ctx, destination, {
          type: 'sine',
          freqStart: cue.chimeFrequencyHz * (isRelic ? 1.5 : 2),
          startTime: startTime + (isRelic ? 0.045 : 0.03),
          duration: chimeDuration * 0.85,
          peakGain: cue.gain * (isRelic ? 0.38 : 0.22),
        })
      }
      return
    }

    case 'build-hit': {
      scheduleTone(ctx, destination, {
        type: 'triangle',
        freqStart: cue.frequencyHz,
        freqEnd: cue.frequencyHz * 0.6,
        startTime,
        duration: 0.065,
        peakGain: cue.gain,
        filterType: 'lowpass',
        filterFreq: 950,
      })
      scheduleNoiseBurst(ctx, destination, noiseBuffer, {
        startTime,
        duration: 0.025,
        peakGain: cue.gain * 0.4,
        filterType: 'bandpass',
        freqStart: 780,
        q: 2.5,
      })
      return
    }

    case 'building-completed': {
      scheduleTone(ctx, destination, {
        type: 'triangle',
        freqStart: cue.rootFrequencyHz,
        startTime,
        duration: 0.22,
        peakGain: cue.gain * 0.8,
        attackSec: 0.008,
        filterType: 'lowpass',
        filterFreq: 1800,
      })
      scheduleTone(ctx, destination, {
        type: 'sine',
        freqStart: cue.intervalFrequencyHz,
        startTime: startTime + 0.065,
        duration: 0.26,
        peakGain: cue.gain * 0.72,
        attackSec: 0.008,
      })
      return
    }

    case 'dwarf-landed': {
      scheduleTone(ctx, destination, {
        type: 'sine',
        freqStart: cue.frequencyHz,
        freqEnd: 46,
        startTime,
        duration: 0.095,
        peakGain: cue.gain,
      })
      scheduleNoiseBurst(ctx, destination, noiseBuffer, {
        startTime,
        duration: 0.04,
        peakGain: cue.gain * 0.35,
        filterType: 'lowpass',
        freqStart: 280,
        freqEnd: 110,
      })
      return
    }

    case 'shipment-dispatched': {
      scheduleTone(ctx, destination, {
        type: 'triangle',
        freqStart: cue.frequencyHz,
        startTime,
        duration: 0.11,
        peakGain: cue.gain * 0.72,
        filterType: 'lowpass',
        filterFreq: 1500,
      })
      scheduleTone(ctx, destination, {
        type: 'sine',
        freqStart: cue.frequencyHz * 1.25,
        startTime: startTime + 0.055,
        duration: 0.14,
        peakGain: cue.gain * 0.65,
      })
      return
    }

    case 'freight-transferred': {
      scheduleNoiseBurst(ctx, destination, noiseBuffer, {
        startTime,
        duration: 0.025,
        peakGain: cue.gain * 0.45,
        filterType: 'bandpass',
        freqStart: 620,
        q: 2.2,
      })
      scheduleTone(ctx, destination, {
        type: 'sine',
        freqStart: cue.frequencyHz,
        startTime: startTime + 0.02,
        duration: 0.11,
        peakGain: cue.gain * 0.58,
      })
      return
    }

    case 'workshop-produced': {
      scheduleTone(ctx, destination, {
        type: 'sine',
        freqStart: cue.frequencyHz,
        startTime,
        duration: 0.14,
        peakGain: cue.gain * 0.72,
      })
      scheduleTone(ctx, destination, {
        type: 'sine',
        freqStart: cue.frequencyHz * 1.5,
        startTime: startTime + 0.045,
        duration: 0.16,
        peakGain: cue.gain * 0.45,
      })
      return
    }
  }
}

export type SoundEngine = {
  isSupported: () => boolean
  isRunning: () => boolean
  unlock: () => boolean
  setVolume: (volume: number) => void
  playCues: (cues: readonly SoundCue[]) => number
  dispose: () => void
}

export function createSoundEngine(
  contextFactory?: AudioContextFactory,
): SoundEngine {
  let ctx: AudioContext | null = null
  let masterGain: GainNode | null = null
  let noiseBuffer: AudioBuffer | null = null
  let volume = DEFAULT_SOUND_VOLUME
  let creationFailed = false

  const getFactory = (): AudioContextFactory | null => {
    if (contextFactory) return contextFactory
    const Ctor = resolveAudioContextConstructor()
    return Ctor ? () => new Ctor() : null
  }

  const applyMasterGain = () => {
    if (!ctx || !masterGain || ctx.state === 'closed') return
    const targetGain = clampSoundVolume(volume) * MASTER_GAIN_CEILING
    try {
      if (typeof masterGain.gain.setTargetAtTime === 'function') {
        masterGain.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.015)
      } else {
        masterGain.gain.value = targetGain
      }
    } catch {
      masterGain.gain.value = targetGain
    }
  }

  const ensureContext = (): boolean => {
    if (ctx && ctx.state !== 'closed') return true
    if (creationFailed) return false
    const factory = getFactory()
    if (!factory) return false

    try {
      const nextCtx = factory()
      const nextMasterGain = nextCtx.createGain()
      nextMasterGain.gain.value = clampSoundVolume(volume) * MASTER_GAIN_CEILING

      if (typeof nextCtx.createDynamicsCompressor === 'function') {
        const compressor = nextCtx.createDynamicsCompressor()
        compressor.threshold.value = -14
        compressor.knee.value = 12
        compressor.ratio.value = 4
        compressor.attack.value = 0.003
        compressor.release.value = 0.12
        nextMasterGain.connect(compressor)
        compressor.connect(nextCtx.destination)
      } else {
        nextMasterGain.connect(nextCtx.destination)
      }

      ctx = nextCtx
      masterGain = nextMasterGain
      noiseBuffer = createNoiseBuffer(nextCtx)
      return true
    } catch {
      creationFailed = true
      ctx = null
      masterGain = null
      noiseBuffer = null
      return false
    }
  }

  return {
    isSupported: () => getFactory() !== null,
    isRunning: () => ctx !== null && ctx.state === 'running',
    unlock: () => {
      if (!ensureContext() || !ctx) return false
      applyMasterGain()
      if (ctx.state === 'suspended') {
        try {
          void ctx.resume().catch(() => {})
        } catch {
          return false
        }
      }
      return ctx.state !== 'closed'
    },
    setVolume: (nextVolume) => {
      volume = clampSoundVolume(nextVolume)
      applyMasterGain()
    },
    playCues: (cues) => {
      if (cues.length === 0 || volume <= 0) return 0
      if (!ctx || !masterGain || ctx.state !== 'running') return 0

      const baseTime = ctx.currentTime
      let played = 0
      for (const cue of cues) {
        try {
          synthesizeCue(ctx, masterGain, noiseBuffer, cue, baseTime)
          played += 1
        } catch {
          // Ignore individual Web Audio scheduling glitches so ticks never crash.
        }
      }
      return played
    },
    dispose: () => {
      const current = ctx
      ctx = null
      masterGain = null
      noiseBuffer = null
      creationFailed = false
      if (current && current.state !== 'closed') {
        try {
          void current.close().catch(() => {})
        } catch {
          // Ignore close errors in restricted environments.
        }
      }
    },
  }
}

export const sharedSoundEngine = createSoundEngine()
