import { create, type StoreApi, type UseBoundStore } from 'zustand'

export const SOUND_STORAGE_KEY = 'pixel-dwarves-digging/audio-v1'
export const DEFAULT_SOUND_ENABLED = false
export const DEFAULT_SOUND_VOLUME = 0.6

export type SoundPreferences = {
  enabled: boolean
  volume: number
}

export type SoundStore = {
  soundEnabled: boolean
  soundVolume: number
  setSoundEnabled: (enabled: boolean) => void
  toggleSound: () => void
  setSoundVolume: (volume: number) => void
}

export function clampSoundVolume(volume: number): number {
  if (!Number.isFinite(volume)) return DEFAULT_SOUND_VOLUME
  return Math.round(Math.min(1, Math.max(0, volume)) * 100) / 100
}

export function loadSoundPreferences(): SoundPreferences {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { enabled: DEFAULT_SOUND_ENABLED, volume: DEFAULT_SOUND_VOLUME }
    }
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY)
    if (!raw) {
      return { enabled: DEFAULT_SOUND_ENABLED, volume: DEFAULT_SOUND_VOLUME }
    }
    const parsed = JSON.parse(raw) as Partial<SoundPreferences> | null
    return {
      enabled:
        typeof parsed?.enabled === 'boolean'
          ? parsed.enabled
          : DEFAULT_SOUND_ENABLED,
      volume:
        typeof parsed?.volume === 'number'
          ? clampSoundVolume(parsed.volume)
          : DEFAULT_SOUND_VOLUME,
    }
  } catch {
    return { enabled: DEFAULT_SOUND_ENABLED, volume: DEFAULT_SOUND_VOLUME }
  }
}

export function saveSoundPreferences(preferences: SoundPreferences): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false
    window.localStorage.setItem(
      SOUND_STORAGE_KEY,
      JSON.stringify({
        enabled: preferences.enabled,
        volume: clampSoundVolume(preferences.volume),
      }),
    )
    return true
  } catch {
    return false
  }
}

export function createSoundStore(): UseBoundStore<StoreApi<SoundStore>> {
  const initial = loadSoundPreferences()

  return create<SoundStore>((set, get) => ({
    soundEnabled: initial.enabled,
    soundVolume: initial.volume,
    setSoundEnabled: (enabled) => {
      const soundVolume = get().soundVolume
      set({ soundEnabled: enabled })
      saveSoundPreferences({ enabled, volume: soundVolume })
    },
    toggleSound: () => {
      const { soundEnabled, soundVolume } = get()
      const nextEnabled = !soundEnabled
      set({ soundEnabled: nextEnabled })
      saveSoundPreferences({ enabled: nextEnabled, volume: soundVolume })
    },
    setSoundVolume: (volume) => {
      const clamped = clampSoundVolume(volume)
      const { soundEnabled } = get()
      set({ soundVolume: clamped })
      saveSoundPreferences({ enabled: soundEnabled, volume: clamped })
    },
  }))
}

export const useSoundStore = createSoundStore()
