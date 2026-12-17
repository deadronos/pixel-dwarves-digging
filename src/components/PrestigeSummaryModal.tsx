import { useEffect, useRef } from 'react'
import { type DiscoveredRelic, getDiscoveredRelics } from '../game/relics'
import { SIMULATION_TICK_MS } from '../game/state'
import type { PrestigeMode } from '../game/types'
import { formatThroughputRate } from './throughputTracker'

const MAX_VISIBLE_RELICS = 6

export function formatElapsedTime(
  tick: number,
  tickMs = SIMULATION_TICK_MS,
): string {
  const totalSeconds = Math.max(0, Math.floor((tick * tickMs) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`
  }
  if (minutes > 0) {
    return `${minutes}m ${String(seconds).padStart(2, '0')}s`
  }
  return `${seconds}s`
}

export type PrestigeSummaryModalProps = {
  isOpen: boolean
  mode: PrestigeMode | null
  runNumber: number
  seed: string
  tick: number
  totalCleared: number
  progressPercent: number
  peakBlocksPerMin: number
  discoveredRelics: number
  relics?: readonly DiscoveredRelic[]
  currentCurrency: number
  reward: number
  onConfirm: () => void
  onCancel: () => void
}

export default function PrestigeSummaryModal({
  isOpen,
  mode,
  runNumber,
  seed,
  tick,
  totalCleared,
  progressPercent,
  peakBlocksPerMin,
  discoveredRelics,
  relics,
  currentCurrency,
  reward,
  onConfirm,
  onCancel,
}: PrestigeSummaryModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (isOpen) {
      previouslyFocusedRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null

      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) {
          dialog.showModal()
        }
      } else {
        dialog.setAttribute('open', '')
      }
      cancelButtonRef.current?.focus()
      return
    }

    if (typeof dialog.close === 'function') {
      if (dialog.open) {
        dialog.close()
      }
    } else {
      dialog.removeAttribute('open')
    }

    const previous = previouslyFocusedRef.current
    previouslyFocusedRef.current = null
    if (previous && document.contains(previous)) {
      previous.focus()
    }
  }, [isOpen])

  const modeLabel = mode === 'full-clear' ? 'Full Clear' : 'Relic Reset'
  const modeSummary =
    mode === 'full-clear'
      ? 'Start the next run with permanent upgrades intact and claim the full excavation reward.'
      : 'Bank an early prestige reward from discovered relics and start a fresh run.'
  const newTotalCurrency = currentCurrency + reward
  const resolvedRelics =
    relics ??
    (discoveredRelics > 0
      ? getDiscoveredRelics(
          seed,
          runNumber,
          Math.min(discoveredRelics, MAX_VISIBLE_RELICS),
        )
      : [])
  const visibleRelics = resolvedRelics.slice(0, MAX_VISIBLE_RELICS)
  const extraRelicCount = Math.max(0, discoveredRelics - visibleRelics.length)

  return (
    <dialog
      ref={dialogRef}
      className="settings-modal prestige-modal"
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onCancel()
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          onCancel()
        }
      }}
      aria-labelledby="prestige-dialog-title"
      aria-describedby="prestige-dialog-description"
    >
      <div className="modal-content">
        <header className="modal-header">
          <h2 id="prestige-dialog-title" className="modal-title">
            PRESTIGE RUN SUMMARY
          </h2>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onCancel}
            aria-label="Close prestige summary"
          >
            ✕
          </button>
        </header>

        <section className="modal-section">
          <p id="prestige-dialog-description" className="setting-description">
            {modeSummary}
          </p>

          <dl className="stat-list prestige-summary-stats">
            <div>
              <dt>reset mode</dt>
              <dd>{modeLabel}</dd>
            </div>
            <div>
              <dt>run &amp; seed</dt>
              <dd>
                RUN {String(runNumber).padStart(2, '0')} ·{' '}
                <code className="prestige-seed-code">{seed}</code>
              </dd>
            </div>
            <div>
              <dt>elapsed time (1×)</dt>
              <dd>{formatElapsedTime(tick)}</dd>
            </div>
            <div>
              <dt>blocks cleared</dt>
              <dd>
                {totalCleared.toLocaleString()} ({progressPercent}%)
              </dd>
            </div>
            <div>
              <dt>peak blocks/min</dt>
              <dd>{formatThroughputRate(peakBlocksPerMin)}</dd>
            </div>
            <div>
              <dt>relics discovered</dt>
              <dd>{discoveredRelics.toLocaleString()}</dd>
            </div>
          </dl>
          {visibleRelics.length > 0 && (
            <div className="prestige-relics-block">
              <span className="section-kicker">RELICS UNEARTHED</span>
              <ul
                className="prestige-relic-list"
                aria-label="Discovered relics"
              >
                {visibleRelics.map((relic) => (
                  <li key={relic.index}>
                    <strong>{relic.name}</strong>
                    <span>{relic.inscription}</span>
                  </li>
                ))}
              </ul>
              {extraRelicCount > 0 && (
                <p className="muted-copy">
                  +{extraRelicCount.toLocaleString()} additional{' '}
                  {extraRelicCount === 1 ? 'relic' : 'relics'} unearthed
                </p>
              )}
            </div>
          )}
        </section>

        <section className="modal-section prestige-reward-section">
          <div className="prestige-reward-box">
            <div>
              <span className="section-kicker">PRESTIGE REWARD</span>
              <strong className="prestige-reward-amount">+{reward} ◈</strong>
            </div>
            <div className="prestige-reward-total">
              <span className="section-kicker">NEW TOTAL</span>
              <strong>{newTotalCurrency.toLocaleString()} ◈</strong>
              <small>
                {currentCurrency.toLocaleString()} ◈ →{' '}
                {newTotalCurrency.toLocaleString()} ◈
              </small>
            </div>
          </div>

          <div className="modal-button-group prestige-modal-actions">
            <button
              ref={cancelButtonRef}
              type="button"
              className="control-button subtle"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button type="button" className="action-button" onClick={onConfirm}>
              Confirm Prestige
            </button>
          </div>
        </section>
      </div>
    </dialog>
  )
}
