import { useEffect, useRef, useState } from 'react'
import { useGameStore } from '../game/state'
import { KEYBOARD_SHORTCUTS } from './keyboardShortcuts'
import { sharedSoundEngine } from './soundEngine'
import { useSoundStore } from './soundPreferences'

const REVOKE_DELAY_MS = 1000
// Saves are ~21KB fresh; 5MB leaves generous headroom while keeping a
// hostile/huge file from freezing the tab in JSON.parse.
const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024

export function downloadSave(payload: string) {
  const blob = new Blob([payload], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'pixel-dwarves-save.json'
  anchor.hidden = true
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Revoking synchronously can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS)
}

type SettingsModalProps = {
  isOpen: boolean
  onClose: () => void
  dynamicCameraPaused?: boolean
}

export default function SettingsModal({
  isOpen,
  onClose,
  dynamicCameraPaused = false,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [copiedSeed, setCopiedSeed] = useState(false)

  const dynamicCameraEnabled = useGameStore(
    (state) => state.dynamicCameraEnabled,
  )
  const setDynamicCameraEnabled = useGameStore(
    (state) => state.setDynamicCameraEnabled,
  )
  const saveStatus = useGameStore((state) => state.saveStatus)
  const saveError = useGameStore((state) => state.saveError)
  const saveLocally = useGameStore((state) => state.saveLocally)
  const exportSave = useGameStore((state) => state.exportSave)
  const importSave = useGameStore((state) => state.importSave)
  const newRun = useGameStore((state) => state.newRun)
  const resetProgress = useGameStore((state) => state.resetProgress)
  const seed = useGameStore((state) => state.simulation.world.seed)
  const runNumber = useGameStore((state) => state.simulation.world.runNumber)
  const soundEnabled = useSoundStore((state) => state.soundEnabled)
  const soundVolume = useSoundStore((state) => state.soundVolume)
  const setSoundEnabled = useSoundStore((state) => state.setSoundEnabled)
  const setSoundVolume = useSoundStore((state) => state.setSoundVolume)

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
    } else {
      if (typeof dialog.close === 'function') {
        if (dialog.open) {
          dialog.close()
        }
      } else {
        dialog.removeAttribute('open')
      }

      if (
        previouslyFocusedRef.current &&
        document.contains(previouslyFocusedRef.current)
      ) {
        previouslyFocusedRef.current.focus()
      }
    }
  }, [isOpen])

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (event.target === dialogRef.current) {
      onClose()
    }
  }

  const handleImport = async (file: File | undefined) => {
    if (!file) return
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      useGameStore.setState({
        saveError: 'Import failed — file is too large.',
        saveStatus: 'IMPORT FAILED',
      })
      return
    }
    setImporting(true)
    try {
      importSave(await file.text())
    } catch {
      useGameStore.setState({
        saveError: 'Import failed — could not read the file.',
        saveStatus: 'IMPORT FAILED',
      })
    } finally {
      setImporting(false)
    }
  }

  const handleCopySeed = async () => {
    try {
      await navigator.clipboard.writeText(seed)
      setCopiedSeed(true)
      setTimeout(() => setCopiedSeed(false), 2000)
    } catch {
      // Clipboard fallback
      setCopiedSeed(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="settings-modal"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={handleBackdropClick}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          onClose()
        }
      }}
      aria-labelledby="settings-dialog-title"
    >
      <div className="modal-content">
        <header className="modal-header">
          <h2 id="settings-dialog-title" className="modal-title">
            SETTINGS
          </h2>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            ✕
          </button>
        </header>

        <section className="modal-section">
          <h3 className="modal-section-title">VIEWPORT & CAMERA</h3>
          <div className="setting-row">
            <label className="dynamic-camera-toggle">
              <input
                type="checkbox"
                name="dynamic-camera"
                checked={dynamicCameraEnabled}
                onChange={(event) =>
                  setDynamicCameraEnabled(event.target.checked)
                }
              />
              DYNAMIC CAMERA
            </label>
            {dynamicCameraPaused ? (
              <span className="camera-pause-status">manual pause</span>
            ) : null}
          </div>
          <p className="setting-description">
            Smoothly pans and centers on active mining fronts during excavation.
          </p>
        </section>

        <section className="modal-section">
          <h3 className="modal-section-title">AUDIO</h3>
          <div className="setting-row">
            <label className="dynamic-camera-toggle">
              <input
                type="checkbox"
                name="sound-enabled"
                checked={soundEnabled}
                onChange={(event) => {
                  const nextEnabled = event.target.checked
                  if (nextEnabled) {
                    sharedSoundEngine.unlock()
                  }
                  setSoundEnabled(nextEnabled)
                }}
              />
              PROCEDURAL FOLEY
            </label>
          </div>
          <div className="setting-row volume-row">
            <label className="volume-label" htmlFor="sound-volume-slider">
              VOLUME
            </label>
            <input
              id="sound-volume-slider"
              name="sound-volume"
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(soundVolume * 100)}
              onChange={(event) => {
                const nextVolume = Number(event.target.value) / 100
                if (soundEnabled) {
                  sharedSoundEngine.unlock()
                }
                setSoundVolume(nextVolume)
              }}
              className="volume-slider"
            />
            <span className="volume-value">
              {Math.round(soundVolume * 100)}%
            </span>
          </div>
          <p className="setting-description">
            Zero-asset synthesized pickaxe, crumble, and workshop cues. Off by
            default.
          </p>
        </section>

        <section className="modal-section">
          <h3 className="modal-section-title">KEYBOARD SHORTCUTS</h3>
          <dl className="shortcut-list">
            {KEYBOARD_SHORTCUTS.map((shortcut) => (
              <div className="shortcut-item" key={shortcut.keys}>
                <dt>
                  <kbd className="shortcut-kbd">{shortcut.keys}</kbd>
                </dt>
                <dd>{shortcut.description}</dd>
              </div>
            ))}
          </dl>
          <p className="setting-description">
            Ignored while typing in inputs, changing menus, or viewing a dialog.
          </p>
        </section>

        <section className="modal-section">
          <h3 className="modal-section-title">RUN INFO & SAVE FILE</h3>
          <div className="seed-display-row">
            <span className="seed-label">
              RUN {String(runNumber).padStart(2, '0')} SEED:
            </span>
            <code className="seed-code">{seed}</code>
            <button
              type="button"
              className="control-button subtle seed-copy-btn"
              onClick={handleCopySeed}
            >
              {copiedSeed ? 'copied!' : 'copy'}
            </button>
          </div>

          <div className="save-status-row">
            <span>SAVE STATUS:</span>
            <span className="status-chip">{saveStatus}</span>
          </div>

          <div className="modal-button-group">
            <button
              type="button"
              className="control-button"
              onClick={saveLocally}
            >
              save locally
            </button>
            <button
              type="button"
              className="control-button"
              onClick={() => {
                const payload = exportSave()
                if (payload) downloadSave(payload)
              }}
            >
              export json
            </button>
            <button
              type="button"
              className="control-button"
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
            >
              {importing ? 'importing…' : 'import json'}
            </button>
            <input
              ref={fileInputRef}
              name="import-save-file"
              aria-label="Import save JSON"
              className="visually-hidden"
              type="file"
              accept="application/json,.json"
              onChange={(event) => {
                void handleImport(event.target.files?.[0])
                event.target.value = ''
              }}
            />
          </div>

          {saveError ? (
            <p className="save-error" role="alert">
              {saveError}
            </p>
          ) : null}
        </section>

        <section className="modal-section danger-zone">
          <h3 className="modal-section-title danger">DANGER ZONE</h3>
          <p className="setting-description">
            Start a fresh run with the same permanent upgrades or reset all
            progress entirely.
          </p>
          <div className="modal-button-group">
            <button
              type="button"
              className="control-button subtle"
              onClick={() => {
                if (
                  window.confirm(
                    'Start a new generated map while keeping permanent upgrades?',
                  )
                ) {
                  newRun()
                  onClose()
                }
              }}
            >
              new run
            </button>
            <button
              type="button"
              className="control-button danger"
              onClick={() => {
                if (
                  window.confirm(
                    'Reset all progress and start over? This cannot be undone.',
                  )
                ) {
                  resetProgress()
                  onClose()
                }
              }}
            >
              reset all progress
            </button>
          </div>
        </section>
      </div>
    </dialog>
  )
}
