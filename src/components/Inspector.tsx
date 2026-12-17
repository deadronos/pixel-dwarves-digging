import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { BLOCK_LABELS } from '../game/content'
import type { StorageExpansionDiagnostic } from '../game/logistics'
import { FREIGHT_SETUP_STONE } from '../game/logistics/freight'
import { SHIPMENT_RESERVES } from '../game/logistics/shipments'
import {
  WORKSHOP_INPUT_AMOUNT,
  WORKSHOP_INTERVAL_TICKS,
  WORKSHOP_OUTPUT_AMOUNT,
} from '../game/logistics/workshop'
import {
  getUpgradeCost,
  isUpgradeMaxed,
  UPGRADE_MAX_LEVELS,
} from '../game/progression'
import { selectInspectorViewModel } from '../game/selectors'
import { SIMULATION_TICK_MS, useGameStore } from '../game/state'
import type { PrestigeMode, ShipmentMode, UpgradeLevels } from '../game/types'
import PrestigeSummaryModal from './PrestigeSummaryModal'
import {
  createThroughputTracker,
  formatThroughputRate,
  getThroughputSummary,
  sampleThroughput,
  type ThroughputSummary,
  type ThroughputTracker,
} from './throughputTracker'

type InspectorTab = 'colony' | 'logistics' | 'upgrades'

const TAB_ORDER: readonly InspectorTab[] = ['colony', 'logistics', 'upgrades']

const FREIGHT_STATUS = {
  off: '',
  'waiting-for-depot': 'Waiting for a distant, connected depot.',
  'waiting-for-stone': `Waiting for ${FREIGHT_SETUP_STONE} spare stone to set up.`,
  setup: 'Setting up the freight route.',
  disconnected:
    'Route disconnected: waiting for a walking route to the main stockpile.',
  backpressure: 'Backpressure: waiting for room in the main stockpile.',
  starved: 'Waiting for cargo at the depot.',
  'workshop-supply': 'Holding the depot cargo for a workshop batch.',
  ready: 'Cargo ready for the main stockpile.',
}

const UPGRADE_LABELS: Record<
  keyof UpgradeLevels,
  { label: string; detail: string }
> = {
  toolPower: { label: 'Stronger tools', detail: 'shorter dig cycles' },
  moveSpeed: { label: 'Lightweight gear', detail: 'faster travel' },
  satchel: { label: 'Bigger satchels', detail: 'carry more per trip' },
  extraBunks: { label: 'Extra bunk', detail: 'one more starting dwarf' },
  prospecting: { label: 'Better prospecting', detail: 'sharper mineral odds' },
}

const EXPANSION_KIND_LABELS: Record<
  StorageExpansionDiagnostic['kind'],
  string
> = {
  depot: 'Overflow depot',
  'storage-upgrade': 'Storage upgrade',
  outpost: 'Frontier outpost',
}

const EXPANSION_REASON_MESSAGES: Record<
  StorageExpansionDiagnostic['reason'],
  string
> = {
  available: 'Ready to build when a builder is free.',
  'capacity-not-low': 'Storage still has plenty of room.',
  'depot-limit': 'Depot cap reached for current build policy.',
  'pending-order': 'Construction already queued.',
  'existing-outpost': 'Already built or queued.',
  'policy-disabled': 'Paused by Conserve build policy.',
  'insufficient-stone': 'Waiting for spare stone.',
  'no-storage': 'No eligible storage building yet.',
  'max-level': 'All storage at maximum level.',
  'no-placement': 'No clear ground site available yet.',
  'no-builder-route': 'Waiting for a walkable builder route.',
  'blocked-state': 'Paused while colony resolves a safety block.',
}

const EXPANSION_KIND_OVERRIDES: Partial<
  Record<
    StorageExpansionDiagnostic['kind'],
    Partial<Record<StorageExpansionDiagnostic['reason'], string>>
  >
> = {
  depot: {
    available: 'Ready to place a frontier depot.',
  },
  'storage-upgrade': {
    available: 'Ready to expand storage capacity.',
  },
  outpost: {
    available: 'Ready to build a deep outpost.',
    'no-placement': 'Waiting for deeper open ground.',
  },
}

function formatExpansionStatus(candidate: StorageExpansionDiagnostic): string {
  return (
    EXPANSION_KIND_OVERRIDES[candidate.kind]?.[candidate.reason] ??
    EXPANSION_REASON_MESSAGES[candidate.reason]
  )
}

function ThroughputSparkline({ summary }: { summary: ThroughputSummary }) {
  const { sparklinePoints, blocksPerMin, peakBlocksPerMin } = summary
  const width = 240
  const height = 44
  const padX = 2
  const topY = 5
  const bottomY = 39
  const plotHeight = bottomY - topY

  let polylinePoints = ''
  let areaPoints = ''
  let latestPoint: { x: number; y: number } | null = null

  if (sparklinePoints.length === 1) {
    const y = Number((bottomY - sparklinePoints[0] * plotHeight).toFixed(1))
    polylinePoints = `${padX},${y} ${width - padX},${y}`
    areaPoints = `${padX},${bottomY} ${polylinePoints} ${width - padX},${bottomY}`
    latestPoint = { x: width - padX, y }
  } else if (sparklinePoints.length >= 2) {
    const coords = sparklinePoints.map((value, index) => {
      const x = Number(
        (
          padX +
          (index / (sparklinePoints.length - 1)) * (width - padX * 2)
        ).toFixed(1),
      )
      const y = Number((bottomY - value * plotHeight).toFixed(1))
      return { x, y }
    })
    polylinePoints = coords.map((point) => `${point.x},${point.y}`).join(' ')
    areaPoints = `${coords[0].x},${bottomY} ${polylinePoints} ${coords[coords.length - 1].x},${bottomY}`
    latestPoint = coords[coords.length - 1]
  }

  const ariaLabel = `60-second excavation throughput sparkline: ${formatThroughputRate(blocksPerMin)} average, ${formatThroughputRate(peakBlocksPerMin)} peak`

  return (
    <svg
      className="throughput-sparkline"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={ariaLabel}
    >
      <line
        className="sparkline-guide"
        x1={padX}
        y1={Math.round((topY + bottomY) / 2)}
        x2={width - padX}
        y2={Math.round((topY + bottomY) / 2)}
      />
      <line
        className="sparkline-baseline"
        x1={padX}
        y1={bottomY}
        x2={width - padX}
        y2={bottomY}
      />
      {areaPoints ? (
        <polygon className="sparkline-area" points={areaPoints} />
      ) : null}
      {polylinePoints ? (
        <polyline className="sparkline-line" points={polylinePoints} />
      ) : null}
      {latestPoint ? (
        <circle
          className="sparkline-dot"
          cx={latestPoint.x}
          cy={latestPoint.y}
          r={2.5}
        />
      ) : null}
    </svg>
  )
}

export default function Inspector() {
  const [activeTab, setActiveTab] = useState<InspectorTab>('colony')
  const [pendingPrestigeMode, setPendingPrestigeMode] =
    useState<PrestigeMode | null>(null)
  const tabRefs = useRef<
    Partial<Record<InspectorTab, HTMLButtonElement | null>>
  >({})
  const prestige = useGameStore((state) => state.prestige)
  const buyUpgrade = useGameStore((state) => state.buyUpgrade)
  const setShipmentMode = useGameStore((state) => state.setShipmentMode)
  const setFreightEnabled = useGameStore((state) => state.setFreightEnabled)
  const setWorkshopEnabled = useGameStore((state) => state.setWorkshopEnabled)
  const setSecondCrew = useGameStore((state) => state.setSecondCrew)
  const inspector = useGameStore(selectInspectorViewModel)

  const [tracker, setTracker] = useState<ThroughputTracker>(() =>
    createThroughputTracker({
      runNumber: inspector.runNumber,
      seed: inspector.seed,
      tick: inspector.tick,
      totalCleared: inspector.totalCleared,
      stone: inspector.stoneStored,
      activeDwarves: inspector.dwarfCounts.onTask,
      totalDwarves: inspector.dwarfCounts.total,
    }),
  )

  useEffect(() => {
    setTracker((previous) =>
      sampleThroughput(previous, {
        runNumber: inspector.runNumber,
        seed: inspector.seed,
        tick: inspector.tick,
        totalCleared: inspector.totalCleared,
        stone: inspector.stoneStored,
        activeDwarves: inspector.dwarfCounts.onTask,
        totalDwarves: inspector.dwarfCounts.total,
      }),
    )
  }, [
    inspector.runNumber,
    inspector.seed,
    inspector.tick,
    inspector.totalCleared,
    inspector.stoneStored,
    inspector.dwarfCounts.onTask,
    inspector.dwarfCounts.total,
  ])

  const canConfirmPendingPrestige =
    pendingPrestigeMode === 'full-clear'
      ? inspector.prestige.canFullClear
      : pendingPrestigeMode === 'relic'
        ? inspector.prestige.canRelicReset
        : false

  useEffect(() => {
    if (pendingPrestigeMode && !canConfirmPendingPrestige) {
      setPendingPrestigeMode(null)
    }
  }, [pendingPrestigeMode, canConfirmPendingPrestige])

  const throughput = getThroughputSummary(tracker)
  const { freight, workshop, secondCrew, mainStockpile, storageDiagnostics } =
    inspector
  const { mode, shipped, ready, hasStockpile, ticksUntilDispatch, completed } =
    inspector.shipments
  const nextShipmentSeconds = Math.ceil(
    (ticksUntilDispatch * SIMULATION_TICK_MS) / 1_000,
  )
  const nextFreightSeconds = Math.ceil(
    (freight.ticksUntilTransfer * SIMULATION_TICK_MS) / 1_000,
  )
  const nextWorkshopSeconds = Math.ceil(
    (workshop.ticksUntilProduction * SIMULATION_TICK_MS) / 1_000,
  )
  const workshopIntervalSeconds = Math.round(
    (WORKSHOP_INTERVAL_TICKS * SIMULATION_TICK_MS) / 1_000,
  )

  const mainFillPercent =
    mainStockpile.capacity > 0
      ? Math.min(
          100,
          Math.round((mainStockpile.stored / mainStockpile.capacity) * 100),
        )
      : 0
  const colonyTotal = storageDiagnostics.totalCapacity
  const colonyOccupiedPercent =
    colonyTotal > 0
      ? Math.min(
          100,
          Math.round((storageDiagnostics.occupiedCapacity / colonyTotal) * 100),
        )
      : 0
  const colonyReservedPercent =
    colonyTotal > 0
      ? Math.min(
          100 - colonyOccupiedPercent,
          Math.round((storageDiagnostics.reservedCapacity / colonyTotal) * 100),
        )
      : 0

  const storageTight =
    (colonyTotal > 0 &&
      storageDiagnostics.availableCapacity / colonyTotal <= 0.15) ||
    (mainStockpile.capacity > 0 && mainFillPercent >= 85)
  const logisticsActive =
    mode !== 'off' || freight.status !== 'off' || workshop.enabled || secondCrew
  const showLogisticsBadge = logisticsActive || storageTight

  const canAffordAnyUpgrade = (
    Object.keys(UPGRADE_LABELS) as Array<keyof UpgradeLevels>
  ).some((upgrade) => {
    const level = inspector.upgrades[upgrade]
    return (
      !isUpgradeMaxed(upgrade, level) &&
      inspector.prestige.currency >= getUpgradeCost(upgrade, level)
    )
  })

  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = TAB_ORDER.indexOf(activeTab)
    let nextIndex = currentIndex
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TAB_ORDER.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TAB_ORDER.length) % TAB_ORDER.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = TAB_ORDER.length - 1
    } else {
      return
    }
    event.preventDefault()
    const nextTab = TAB_ORDER[nextIndex]
    setActiveTab(nextTab)
    tabRefs.current[nextTab]?.focus()
  }

  const stoneFlowClass =
    throughput.stonePerMin > 0.05
      ? 'throughput-positive'
      : throughput.stonePerMin < -0.05
        ? 'throughput-negative'
        : undefined

  return (
    <aside className="inspector">
      <div className="inspector-section progress-section">
        <div className="section-heading">
          <span className="section-kicker">EXCAVATION</span>
          <strong>{inspector.progress}%</strong>
        </div>
        <div className="progress-track">
          <span style={{ width: `${inspector.progress}%` }} />
        </div>
        <p>
          {inspector.totalCleared.toLocaleString()} cleared /{' '}
          {inspector.remainingSolids.toLocaleString()} blocks remain
        </p>
      </div>

      <div
        className="inspector-tabs"
        role="tablist"
        aria-label="Inspector views"
        onKeyDown={handleTabKeyDown}
      >
        <button
          ref={(element) => {
            tabRefs.current.colony = element
          }}
          type="button"
          role="tab"
          id="tab-colony"
          aria-selected={activeTab === 'colony'}
          aria-controls="panel-colony"
          className={
            activeTab === 'colony' ? 'inspector-tab active' : 'inspector-tab'
          }
          onClick={() => setActiveTab('colony')}
        >
          COLONY
        </button>
        <button
          ref={(element) => {
            tabRefs.current.logistics = element
          }}
          type="button"
          role="tab"
          id="tab-logistics"
          aria-selected={activeTab === 'logistics'}
          aria-controls="panel-logistics"
          className={
            activeTab === 'logistics' ? 'inspector-tab active' : 'inspector-tab'
          }
          onClick={() => setActiveTab('logistics')}
        >
          LOGISTICS
          {showLogisticsBadge ? (
            <span
              className={
                storageTight ? 'tab-indicator is-alert' : 'tab-indicator'
              }
              title={
                storageTight
                  ? 'Storage nearly full'
                  : 'Logistics automation active'
              }
              aria-hidden="true"
            >
              ●
            </span>
          ) : null}
        </button>
        <button
          ref={(element) => {
            tabRefs.current.upgrades = element
          }}
          type="button"
          role="tab"
          id="tab-upgrades"
          aria-selected={activeTab === 'upgrades'}
          aria-controls="panel-upgrades"
          className={
            activeTab === 'upgrades' ? 'inspector-tab active' : 'inspector-tab'
          }
          onClick={() => setActiveTab('upgrades')}
        >
          UPGRADES
          {canAffordAnyUpgrade ? (
            <span
              className="tab-indicator"
              title="Upgrades available"
              aria-hidden="true"
            >
              ●
            </span>
          ) : null}
        </button>
      </div>

      <div
        role="tabpanel"
        id="panel-colony"
        aria-labelledby="tab-colony"
        hidden={activeTab !== 'colony'}
      >
        <div className="inspector-section">
          <span className="section-kicker">COLONY</span>
          <dl className="stat-list">
            <div>
              <dt>dwarves</dt>
              <dd>{inspector.dwarfCounts.total}</dd>
            </div>
            <div>
              <dt>on task</dt>
              <dd>{inspector.dwarfCounts.onTask}</dd>
            </div>
            <div>
              <dt>band</dt>
              <dd>{inspector.biomeLabel}</dd>
            </div>
            <div>
              <dt>relics found</dt>
              <dd>{inspector.discoveredRelics}</dd>
            </div>
            <div>
              <dt>outposts</dt>
              <dd>{inspector.buildingCounts.outposts}</dd>
            </div>
            <div>
              <dt>depots</dt>
              <dd>{inspector.buildingCounts.depots}</dd>
            </div>
            <div>
              <dt>building</dt>
              <dd>{inspector.constructionCount}</dd>
            </div>
            <div>
              <dt>access requests</dt>
              <dd>{inspector.openAccessRequests}</dd>
            </div>
            <div>
              <dt>recovery</dt>
              <dd>{inspector.dwarfCounts.inRecovery}</dd>
            </div>
            <div>
              <dt>world floor</dt>
              <dd>bedrock</dd>
            </div>
            <div>
              <dt>safety</dt>
              <dd>{inspector.safetySummary}</dd>
            </div>
          </dl>
          {inspector.relics.length > 0 && (
            <div className="colony-relics">
              <span className="section-kicker">UNEARTHED RELICS</span>
              <ul className="colony-relic-list" aria-label="Discovered relics">
                {inspector.relics.slice(0, 4).map((relic) => (
                  <li key={relic.index} title={relic.inscription}>
                    {relic.name}
                  </li>
                ))}
              </ul>
              {inspector.relics.length > 4 && (
                <p className="muted-copy">
                  +{(inspector.relics.length - 4).toLocaleString()} more
                  unearthed
                </p>
              )}
            </div>
          )}
        </div>

        <div className="inspector-section throughput-section">
          <div className="throughput-header">
            <span className="section-kicker">THROUGHPUT</span>
            <span className="throughput-window">60s at 1×</span>
          </div>
          <ThroughputSparkline summary={throughput} />
          <dl className="stat-list throughput-stats">
            <div>
              <dt>blocks cleared</dt>
              <dd>{formatThroughputRate(throughput.blocksPerMin)}</dd>
            </div>
            <div>
              <dt>net stone flow</dt>
              <dd className={stoneFlowClass}>
                {formatThroughputRate(throughput.stonePerMin, true)}
              </dd>
            </div>
            <div>
              <dt>dwarf activity</dt>
              <dd>
                {throughput.activePercent}% active · {throughput.idlePercent}%
                idle
              </dd>
            </div>
          </dl>
        </div>

        <div className="inspector-section">
          <span className="section-kicker">DIRECTIVE</span>
          <p className="directive">{inspector.directiveSummary}</p>
          <p className="muted-copy">
            The colony selects reachable work from this policy. Terrain decides
            the cost.
          </p>
        </div>
      </div>

      <div
        role="tabpanel"
        id="panel-logistics"
        aria-labelledby="tab-logistics"
        hidden={activeTab !== 'logistics'}
      >
        <div className="inspector-section">
          <span className="section-kicker">STORAGE</span>

          <div className="storage-meter">
            <div className="storage-meter-header">
              <span>Main stockpile</span>
              <strong>
                {mainStockpile.stored.toLocaleString()} /{' '}
                {mainStockpile.capacity.toLocaleString()} ({mainFillPercent}%)
              </strong>
            </div>
            <div
              className="storage-bar-track"
              role="progressbar"
              aria-label="Main stockpile usage"
              aria-valuenow={mainStockpile.stored}
              aria-valuemin={0}
              aria-valuemax={mainStockpile.capacity}
            >
              <span
                className={
                  mainFillPercent >= 85
                    ? 'storage-bar-fill is-tight'
                    : 'storage-bar-fill'
                }
                style={{ width: `${mainFillPercent}%` }}
              />
            </div>
          </div>

          <div className="storage-meter">
            <div className="storage-meter-header">
              <span>Colony storage</span>
              <strong>
                {storageDiagnostics.occupiedCapacity.toLocaleString()} /{' '}
                {colonyTotal.toLocaleString()} ({colonyOccupiedPercent}%)
              </strong>
            </div>
            <div
              className="storage-bar-track"
              role="progressbar"
              aria-label="Colony storage usage"
              aria-valuenow={storageDiagnostics.occupiedCapacity}
              aria-valuemin={0}
              aria-valuemax={colonyTotal}
            >
              <span
                className={
                  storageTight
                    ? 'storage-bar-fill is-tight'
                    : 'storage-bar-fill'
                }
                style={{ width: `${colonyOccupiedPercent}%` }}
              />
              {colonyReservedPercent > 0 ? (
                <span
                  className="storage-bar-reserved"
                  style={{ width: `${colonyReservedPercent}%` }}
                  title={`${storageDiagnostics.reservedCapacity} reserved by haulers`}
                />
              ) : null}
            </div>
            <p className="storage-breakdown">
              <span>
                {storageDiagnostics.occupiedCapacity.toLocaleString()} occupied
              </span>
              <span>
                {storageDiagnostics.reservedCapacity.toLocaleString()} reserved
              </span>
              <span>
                {storageDiagnostics.availableCapacity.toLocaleString()} free
              </span>
            </p>
          </div>

          <ul className="expansion-status-list">
            {storageDiagnostics.expansion.map((candidate) => (
              <li key={candidate.kind}>
                <span className="expansion-kind">
                  {EXPANSION_KIND_LABELS[candidate.kind]}
                </span>
                <span className="expansion-copy">
                  {formatExpansionStatus(candidate)}
                </span>
              </li>
            ))}
          </ul>

          <details className="diagnostics-details">
            <summary>Expansion details</summary>
            <p className="muted-copy">
              {storageDiagnostics.completedDepots} /{' '}
              {storageDiagnostics.depotLimit} depots ·{' '}
              {storageDiagnostics.stateAvailableCapacity.toLocaleString()}{' '}
              unreserved free slots
            </p>
            <ul className="muted-copy diagnostics-raw-list">
              {storageDiagnostics.expansion.map((candidate) => (
                <li key={candidate.kind}>
                  {candidate.kind}: {candidate.reason}
                  {candidate.candidate
                    ? ` (${candidate.candidate.x}, ${candidate.candidate.y})`
                    : ''}
                </li>
              ))}
            </ul>
          </details>
        </div>

        <div className="inspector-section">
          <label className="section-kicker" htmlFor="shipment-mode">
            SURFACE SHIPMENTS
          </label>
          <select
            id="shipment-mode"
            className="shipment-mode"
            value={mode}
            onChange={(event) =>
              setShipmentMode(event.target.value as ShipmentMode)
            }
          >
            <option value="off">Keep stock</option>
            <option value="spoil">Ship common spoil</option>
            <option value="surplus">Ship spoil and ores</option>
          </select>
          {(mode !== 'off' || shipped > 0) && (
            <p className="directive">
              {shipped.toLocaleString()} shipped this run
            </p>
          )}
          {mode !== 'off' && (
            <>
              <p className="muted-copy">
                {completed
                  ? 'Run complete.'
                  : !hasStockpile
                    ? 'Waiting for the main stockpile.'
                    : ready === 0
                      ? 'Waiting for eligible surplus at the main stockpile.'
                      : `${ready} ready · dispatch in ${nextShipmentSeconds}s at 1×`}
              </p>
              <p className="muted-copy">
                Keeps {SHIPMENT_RESERVES.stone} stone,{' '}
                {SHIPMENT_RESERVES.common} of each other common material,{' '}
                {SHIPMENT_RESERVES.ore} of each ore, and all relics.
                Construction and emergency supplies are also protected.
              </p>
            </>
          )}
        </div>

        <div className="inspector-section">
          <label className="dynamic-camera-toggle">
            <input
              type="checkbox"
              name="depot-freight"
              checked={freight.status !== 'off'}
              onChange={(event) => setFreightEnabled(event.target.checked)}
            />
            Depot freight
          </label>
          {(freight.status !== 'off' || freight.moved > 0) && (
            <p className="directive">
              {freight.moved.toLocaleString()} moved this run
              {freight.depotPosition &&
                ` · depot (${freight.depotPosition.x}, ${freight.depotPosition.y})`}
            </p>
          )}
          {freight.status !== 'off' && (
            <p className="muted-copy">
              {completed
                ? 'Run complete.'
                : freight.status === 'ready'
                  ? `${freight.queued} ready (max ${freight.batchSize}/batch) · transfer in ${nextFreightSeconds}s at 1×`
                  : freight.status === 'backpressure'
                    ? `Backpressure: main stockpile full (0 free slots) · ${freight.queued} queued at depot.`
                    : FREIGHT_STATUS[freight.status]}
            </p>
          )}
        </div>

        <div className="inspector-section">
          <label className="dynamic-camera-toggle">
            <input
              type="checkbox"
              name="spoil-workshop"
              checked={workshop.enabled}
              onChange={(event) => setWorkshopEnabled(event.target.checked)}
            />
            Spoil workshop
          </label>
          {(workshop.enabled || workshop.produced > 0) && (
            <p className="directive">
              {workshop.produced.toLocaleString()} workshop{' '}
              {workshop.produced === 1 ? 'batch' : 'batches'} this run
              {workshop.produced > 0 &&
                ` · ${workshop.inputsConsumed.toLocaleString()} inputs → ${workshop.stoneProduced.toLocaleString()} stone`}
            </p>
          )}
          {workshop.enabled && (
            <>
              <p className="muted-copy">
                {workshop.reason === 'completed'
                  ? 'Run complete.'
                  : !workshop.site
                    ? 'Waiting for a completed depot or outpost.'
                    : workshop.input
                      ? `${WORKSHOP_INPUT_AMOUNT} ${BLOCK_LABELS[workshop.input]} → ${WORKSHOP_OUTPUT_AMOUNT} Stone at ${workshop.site.type} (${workshop.site.position.x}, ${workshop.site.position.y}) · next in ${nextWorkshopSeconds}s at 1×.`
                      : 'Waiting for spare common spoil or stone at a depot or outpost.'}
              </p>
              <p className="muted-copy">
                Processes {WORKSHOP_INPUT_AMOUNT} surplus common spoil or stone
                → {WORKSHOP_OUTPUT_AMOUNT} Stone every {workshopIntervalSeconds}
                s at 1×. Keeps {SHIPMENT_RESERVES.common} of each other common
                material, {SHIPMENT_RESERVES.stone} stone, and construction and
                emergency supplies.
              </p>
            </>
          )}
        </div>

        <div className="inspector-section">
          <label className="dynamic-camera-toggle">
            <input
              type="checkbox"
              name="second-mining-crew"
              checked={secondCrew}
              onChange={(event) => setSecondCrew(event.target.checked)}
            />
            Second mining crew
          </label>
          {secondCrew && (
            <p className="muted-copy">
              Idle miners prefer a second safe face with a comparable haul.
            </p>
          )}
        </div>
      </div>

      <div
        role="tabpanel"
        id="panel-upgrades"
        aria-labelledby="tab-upgrades"
        hidden={activeTab !== 'upgrades'}
      >
        <div className="inspector-section prestige-section">
          <div className="section-heading">
            <span className="section-kicker">PRESTIGE</span>
            <strong className="currency">
              {inspector.prestige.currency} ◈
            </strong>
          </div>
          <p className="muted-copy">
            Clear the map for a full reward. A relic permits an earlier, smaller
            reset.
          </p>
          <div className="prestige-actions">
            <button
              type="button"
              className="action-button"
              disabled={!inspector.prestige.canFullClear}
              onClick={() => setPendingPrestigeMode('full-clear')}
            >
              full clear
            </button>
            <button
              type="button"
              className="action-button"
              disabled={!inspector.prestige.canRelicReset}
              onClick={() => setPendingPrestigeMode('relic')}
            >
              relic reset
            </button>
          </div>
        </div>

        <div className="inspector-section upgrades-section">
          <span className="section-kicker">PERMANENT UPGRADES</span>
          <div className="upgrade-list">
            {(Object.keys(UPGRADE_LABELS) as Array<keyof UpgradeLevels>).map(
              (upgrade) => {
                const definition = UPGRADE_LABELS[upgrade]
                const level = inspector.upgrades[upgrade]
                const maxLevel = UPGRADE_MAX_LEVELS[upgrade]
                const isMaxed = isUpgradeMaxed(upgrade, level)
                const cost = getUpgradeCost(upgrade, level)
                return (
                  <button
                    type="button"
                    className="upgrade-row"
                    key={upgrade}
                    disabled={isMaxed || inspector.prestige.currency < cost}
                    onClick={() => buyUpgrade(upgrade)}
                  >
                    <span>
                      <strong>{definition.label}</strong>
                      <small>
                        {definition.detail} · lv {level}/{maxLevel}
                      </small>
                    </span>
                    <b>{isMaxed ? 'MAX' : `${cost} ◈`}</b>
                  </button>
                )
              },
            )}
          </div>
        </div>
      </div>

      <PrestigeSummaryModal
        isOpen={pendingPrestigeMode !== null}
        mode={pendingPrestigeMode}
        runNumber={inspector.runNumber}
        seed={inspector.seed}
        tick={inspector.tick}
        totalCleared={inspector.totalCleared}
        progressPercent={inspector.progress}
        peakBlocksPerMin={throughput.runPeakBlocksPerMin}
        discoveredRelics={inspector.discoveredRelics}
        relics={inspector.relics}
        currentCurrency={inspector.prestige.currency}
        reward={
          pendingPrestigeMode === 'full-clear'
            ? inspector.prestige.fullClearReward
            : pendingPrestigeMode === 'relic'
              ? inspector.prestige.relicReward
              : 0
        }
        onConfirm={() => {
          if (!pendingPrestigeMode) return
          prestige(pendingPrestigeMode)
          setPendingPrestigeMode(null)
        }}
        onCancel={() => setPendingPrestigeMode(null)}
      />
    </aside>
  )
}
