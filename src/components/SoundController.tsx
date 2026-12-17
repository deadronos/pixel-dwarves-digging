import { useEffect, useRef } from 'react'
import { useGameStore } from '../game/state'
import { type SoundEngine, sharedSoundEngine } from './soundEngine'
import {
  INITIAL_SOUND_PLANNER_STATE,
  planSoundCues,
  type SoundPlannerState,
} from './soundPlanner'
import { useSoundStore } from './soundPreferences'

type SoundControllerProps = {
  engine?: SoundEngine
}

export default function SoundController({
  engine = sharedSoundEngine,
}: SoundControllerProps) {
  const soundEnabled = useSoundStore((state) => state.soundEnabled)
  const soundVolume = useSoundStore((state) => state.soundVolume)
  const plannerStateRef = useRef<SoundPlannerState>(INITIAL_SOUND_PLANNER_STATE)

  useEffect(() => {
    engine.setVolume(soundVolume)
  }, [engine, soundVolume])

  useEffect(() => {
    if (!soundEnabled) {
      plannerStateRef.current = INITIAL_SOUND_PLANNER_STATE
      return
    }

    engine.unlock()
    if (engine.isRunning() || typeof window === 'undefined') {
      return
    }

    const handleFirstGesture = () => {
      engine.unlock()
      if (engine.isRunning()) {
        window.removeEventListener('pointerdown', handleFirstGesture, true)
        window.removeEventListener('keydown', handleFirstGesture, true)
      }
    }

    window.addEventListener('pointerdown', handleFirstGesture, {
      capture: true,
      passive: true,
    })
    window.addEventListener('keydown', handleFirstGesture, {
      capture: true,
      passive: true,
    })

    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture, true)
      window.removeEventListener('keydown', handleFirstGesture, true)
    }
  }, [engine, soundEnabled])

  useEffect(() => {
    return useGameStore.subscribe((state, prevState) => {
      if (state.lastEvents === prevState.lastEvents) return
      if (state.paused || state.lastEvents.length === 0) return

      const { soundEnabled: enabled, soundVolume: volume } =
        useSoundStore.getState()
      if (!enabled || volume <= 0 || !engine.isRunning()) return

      const nowMs =
        typeof performance !== 'undefined' &&
        typeof performance.now === 'function'
          ? performance.now()
          : Date.now()

      const { cues, nextState } = planSoundCues(
        state.lastEvents,
        state.speed,
        nowMs,
        plannerStateRef.current,
      )
      plannerStateRef.current = nextState
      if (cues.length > 0) {
        engine.playCues(cues)
      }
    })
  }, [engine])

  useEffect(() => {
    return () => {
      engine.dispose()
    }
  }, [engine])

  return null
}
