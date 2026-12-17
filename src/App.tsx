import { lazy, Suspense, useEffect, useState } from 'react'
import ControlBar from './components/ControlBar'
import Hud from './components/Hud'
import Inspector from './components/Inspector'
import { resolveKeyboardShortcut } from './components/keyboardShortcuts'
import SoundController from './components/SoundController'
import type { CameraCommand, DwarfCycleCommand } from './components/WorldCanvas'
import { useGameStore } from './game/state'
import type { Position } from './game/types'

const WorldCanvas = lazy(() => import('./components/WorldCanvas'))

/**
 * Owns the per-tick subscriptions (world, dwarves) so only the canvas subtree
 * re-renders on a tick, not the whole App shell.
 */
function WorldStage({
  onTemporaryPauseChange,
  recoveryFocus,
  cameraCommand,
  dwarfCycleCommand,
}: {
  onTemporaryPauseChange: (paused: boolean) => void
  recoveryFocus: Position | null
  cameraCommand: CameraCommand | null
  dwarfCycleCommand: DwarfCycleCommand | null
}) {
  const world = useGameStore((state) => state.simulation.world)
  const dwarves = useGameStore((state) => state.simulation.dwarves)
  const constructionOrders = useGameStore(
    (state) => state.simulation.constructionOrders,
  )
  const upgrades = useGameStore((state) => state.simulation.upgrades)
  const freight = useGameStore((state) => state.simulation.freight)
  const accessRequests = useGameStore(
    (state) => state.simulation.accessRequests,
  )
  const lastEvents = useGameStore((state) => state.lastEvents)
  const speed = useGameStore((state) => state.speed)
  const paused = useGameStore((state) => state.paused)
  const dynamicCameraEnabled = useGameStore(
    (state) => state.dynamicCameraEnabled,
  )
  return (
    <WorldCanvas
      world={world}
      dwarves={dwarves}
      constructionOrders={constructionOrders}
      upgrades={upgrades}
      freight={freight}
      accessRequests={accessRequests}
      lastEvents={lastEvents}
      speed={speed}
      paused={paused}
      dynamicCameraEnabled={dynamicCameraEnabled}
      onTemporaryPauseChange={onTemporaryPauseChange}
      recoveryFocus={recoveryFocus}
      cameraCommand={cameraCommand}
      dwarfCycleCommand={dwarfCycleCommand}
    />
  )
}

export default function App() {
  const startSimulation = useGameStore((state) => state.startSimulation)
  const stopSimulation = useGameStore((state) => state.stopSimulation)
  const [dynamicCameraPaused, setDynamicCameraPaused] = useState(false)
  const [recoveryFocus, setRecoveryFocus] = useState<Position | null>(null)
  const [cameraCommand, setCameraCommand] = useState<CameraCommand | null>(null)
  const [dwarfCycleCommand, setDwarfCycleCommand] =
    useState<DwarfCycleCommand | null>(null)

  useEffect(() => {
    startSimulation()
    return stopSimulation
  }, [startSimulation, stopSimulation])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const action = resolveKeyboardShortcut(event)
      if (!action) return

      switch (action.kind) {
        case 'toggle-pause': {
          event.preventDefault()
          const { paused, setPaused } = useGameStore.getState()
          setPaused(!paused)
          break
        }
        case 'set-speed':
          useGameStore.getState().setSpeed(action.speed)
          break
        case 'camera':
          setCameraCommand((prev) => ({
            id: (prev?.id ?? 0) + 1,
            kind: action.cameraKind,
          }))
          break
        case 'cycle-dwarf':
          setDwarfCycleCommand((prev) => ({
            id: (prev?.id ?? 0) + 1,
            direction: action.direction,
          }))
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  return (
    <main className="app-shell">
      <SoundController />
      <Hud
        dynamicCameraPaused={dynamicCameraPaused}
        onLocateRecovery={(position) => setRecoveryFocus({ ...position })}
      />
      <div className="main-layout">
        <section className="world-stage" aria-label="Terrain workspace">
          <Suspense
            fallback={
              <div
                className="world-canvas"
                role="img"
                aria-label="Loading terrain simulation"
              >
                loading terrain…
              </div>
            }
          >
            <WorldStage
              onTemporaryPauseChange={setDynamicCameraPaused}
              recoveryFocus={recoveryFocus}
              cameraCommand={cameraCommand}
              dwarfCycleCommand={dwarfCycleCommand}
            />
          </Suspense>
        </section>
        <Inspector />
      </div>
      <ControlBar />
    </main>
  )
}
