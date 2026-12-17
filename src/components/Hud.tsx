import { useId, useState } from 'react'
import {
  BLOCK_COLORS,
  BLOCK_LABELS,
  MINEABLE_BLOCKS,
  MINERAL_BLOCKS,
} from '../game/content'
import { type RecoveryWait, selectHudViewModel } from '../game/selectors'
import { SIMULATION_TICK_MS, useGameStore } from '../game/state'
import type { Inventory, MineableBlockType, Position } from '../game/types'
import SettingsModal from './SettingsModal'
import { sharedSoundEngine } from './soundEngine'
import { useSoundStore } from './soundPreferences'

// Pin Stone first so primary construction supply never shifts as spoils appear.
const MATERIALS: readonly MineableBlockType[] = [
  'stone',
  ...MINEABLE_BLOCKS.filter(
    (block) => !MINERAL_BLOCKS.has(block) && block !== 'stone',
  ),
]
const MINERALS = MINEABLE_BLOCKS.filter((block) => MINERAL_BLOCKS.has(block))
const RECOVERY_WAIT_LABEL: Record<RecoveryWait, string> = {
  stranded: 'Waiting for a safe way out',
  'storage-route': 'Waiting for reachable storage',
  recovery: 'Waiting for recovery',
}

function InventoryGroup({
  id,
  label,
  blocks,
  inventory,
  className,
}: {
  id?: string
  label: string
  blocks: readonly MineableBlockType[]
  inventory: Inventory
  className: string
}) {
  return (
    <ul id={id} className={`inventory-list ${className}`} aria-label={label}>
      {blocks.map((block) => (
        <li
          className={
            inventory[block] === 0
              ? 'inventory-item is-empty'
              : 'inventory-item'
          }
          key={block}
          title={`${BLOCK_LABELS[block]}: ${inventory[block].toLocaleString()}`}
        >
          <span
            className="material-swatch"
            style={{ backgroundColor: BLOCK_COLORS[block] }}
          />
          <span className="inventory-name">{BLOCK_LABELS[block]}</span>
          <strong>{inventory[block].toLocaleString()}</strong>
        </li>
      ))}
    </ul>
  )
}

function AudioGlyph({ enabled }: { enabled: boolean }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path d="M2.5 6H5.5L9 3V13L5.5 10H2.5V6Z" fill="currentColor" />
      {enabled ? (
        <>
          <path
            d="M11 5.5C11.9 6.3 12.4 7.1 12.4 8C12.4 8.9 11.9 9.7 11 10.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="square"
          />
          <path
            d="M12.8 3.8C14.1 5 14.8 6.4 14.8 8C14.8 9.6 14.1 11 12.8 12.2"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="square"
          />
        </>
      ) : (
        <path
          d="M11 5.5L14.5 10.5M14.5 5.5L11 10.5"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="square"
        />
      )}
    </svg>
  )
}

type HudProps = {
  dynamicCameraPaused?: boolean
  onLocateRecovery?: (position: Position) => void
}

export default function Hud({
  dynamicCameraPaused = false,
  onLocateRecovery,
}: HudProps) {
  const paused = useGameStore((state) => state.paused)
  const speed = useGameStore((state) => state.speed)
  const saveStatus = useGameStore((state) => state.saveStatus)
  const offlineSummary = useGameStore((state) => state.offlineSummary)
  const dismissOfflineSummary = useGameStore(
    (state) => state.dismissOfflineSummary,
  )
  const hud = useGameStore(selectHudViewModel)
  const soundEnabled = useSoundStore((state) => state.soundEnabled)
  const setSoundEnabled = useSoundStore((state) => state.setSoundEnabled)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [showAllMaterials, setShowAllMaterials] = useState(false)
  const materialsListId = useId()

  const emptySpoilCount = MATERIALS.filter(
    (block) => block !== 'stone' && hud.inventory[block] === 0,
  ).length
  const visibleMaterials = showAllMaterials
    ? MATERIALS
    : MATERIALS.filter((block) => block === 'stone' || hud.inventory[block] > 0)
  const hasScrollableMaterials = showAllMaterials || visibleMaterials.length > 3

  const handleToggleSound = () => {
    const nextEnabled = !soundEnabled
    if (nextEnabled) {
      sharedSoundEngine.unlock()
    }
    setSoundEnabled(nextEnabled)
  }

  return (
    <header className="hud">
      <div className="topbar hud-brand">
        <div className="hud-title-block">
          <h1>PIXEL DWARVES</h1>
          <p className="eyebrow">
            AUTONOMOUS EXCAVATION / RUN {String(hud.runNumber).padStart(2, '0')}
          </p>
          <p className="run-caption">
            seed <span>{hud.seed}</span> · tick {hud.tick} ·{' '}
            {paused ? 'paused' : `${speed}× live`}
          </p>
        </div>
        <div className="run-status">
          <div className="status-badges">
            <span className="status-chip">{hud.statusChip}</span>
            <span className="save-state">{saveStatus}</span>
          </div>
          <div className="hud-actions">
            <button
              type="button"
              className={`hud-icon-btn audio-toggle-btn${soundEnabled ? ' is-active' : ''}`}
              onClick={handleToggleSound}
              aria-label={soundEnabled ? 'Mute sound' : 'Unmute sound'}
              aria-pressed={soundEnabled}
              title={
                soundEnabled
                  ? 'Sound on (click to mute)'
                  : 'Sound off (click to unmute)'
              }
            >
              <AudioGlyph enabled={soundEnabled} />
            </button>
            <button
              type="button"
              className="gear-btn"
              onClick={() => setIsSettingsOpen(true)}
              aria-label="Open settings"
              title="Settings"
            >
              ⚙
            </button>
          </div>
        </div>
      </div>

      {offlineSummary && (
        <div
          className="offline-summary-banner"
          role="status"
          aria-label="Offline catch-up summary"
        >
          <span>
            <strong>While you were away:</strong> simulated{' '}
            {Math.round(
              (offlineSummary.ticksSimulated * SIMULATION_TICK_MS) / 1000,
            )}
            s · +{offlineSummary.blocksCleared.toLocaleString()} blocks cleared
            {offlineSummary.relicsFound > 0
              ? ` · +${offlineSummary.relicsFound.toLocaleString()} ${
                  offlineSummary.relicsFound === 1 ? 'relic' : 'relics'
                }`
              : ''}
          </span>
          <button
            type="button"
            className="offline-summary-dismiss"
            onClick={dismissOfflineSummary}
            aria-label="Dismiss offline summary"
          >
            ✕
          </button>
        </div>
      )}

      {hud.recoveryWaits.length > 0 && (
        <ul className="recovery-list" aria-label="Dwarves awaiting recovery">
          {hud.recoveryWaits.map(({ id, ordinal, position, reason }) => (
            <li key={id}>
              <button
                type="button"
                className="recovery-location"
                onClick={() => onLocateRecovery?.(position)}
                title="Center on this dwarf"
              >
                <strong>Dwarf {ordinal}</strong> · {RECOVERY_WAIT_LABEL[reason]}
              </button>
            </li>
          ))}
        </ul>
      )}

      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        dynamicCameraPaused={dynamicCameraPaused}
      />

      <section className="inventory-strip" aria-label="Global inventory">
        <div className="inventory-heading">
          <span className="section-kicker">GLOBAL INVENTORY</span>
          <strong>
            {hud.aggregateStored.toLocaleString()} blocks stored / in transit
          </strong>
        </div>
        <div className="inventory-materials-wrap">
          {hasScrollableMaterials && (
            <div className="inventory-scroll-hint" aria-hidden="true">
              <span>MATERIALS ({visibleMaterials.length})</span>
              <span>swipe →</span>
            </div>
          )}
          <InventoryGroup
            id={materialsListId}
            label="Materials"
            blocks={visibleMaterials}
            inventory={hud.inventory}
            className={
              hasScrollableMaterials
                ? 'inventory-materials is-scrollable'
                : 'inventory-materials'
            }
          />
          {emptySpoilCount > 0 && (
            <button
              type="button"
              className="inventory-toggle-btn"
              aria-expanded={showAllMaterials}
              aria-controls={materialsListId}
              aria-label={
                showAllMaterials
                  ? `Hide ${emptySpoilCount} empty materials`
                  : `Show ${emptySpoilCount} empty materials`
              }
              title={
                showAllMaterials
                  ? 'Hide zero-count spoils'
                  : `Show all ${MATERIALS.length} materials`
              }
              onClick={() => setShowAllMaterials((prev) => !prev)}
            >
              {showAllMaterials ? 'Hide empty' : `+${emptySpoilCount} empty`}
            </button>
          )}
        </div>
        <InventoryGroup
          label="Minerals"
          blocks={MINERALS}
          inventory={hud.inventory}
          className="inventory-minerals"
        />
        <div className="inventory-summary">
          <span>remaining</span>
          <strong>{hud.remainingSolids.toLocaleString()}</strong>
        </div>
      </section>
    </header>
  )
}
