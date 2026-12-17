# Simulation rules

Invariants for anything in `src/game/`. Breaking one usually passes
typecheck but fails, or silently corrupts, at runtime.

- **Deterministic.** Generation and ticks use the seeded RNG in
  `src/game/rng.ts`. `Math.random()` is only for picking a new run's seed.
- **Immutable, JSON-compatible state.** Return new objects; don't mutate
  `SimulationState`. No classes, `Map`s or functions in state. There are two
  exceptions. `world.topologyKey` is an identity object used only for cache
  lookups. `world.cells` is a `Uint8Array` with one block id per cell
  (row-major, y=0 is the bottom row). Treat it as immutable too: copy with
  `slice()` before changing a cell, as `clearCell` does. This matters:
  `countSolids` and `countMinerals` cache their results per array, so an
  in-place edit leaves stale counts. Read it through
  `getBlock`/`blockAt` in `src/game/blocks.ts`, which owns the id table.
  Never reorder or remove ids there; append new block types only. Biome lives
  in `world.biomes[x]`, not per cell.
- **Typed-array cells are serialized explicitly.** `serializeState` writes
  `world.cells` as a base64 string (schema 5 and later). `parseSave` decodes
  and validates it (length and block ids), and older schemas migrate their
  `{ block, biome }[]` arrays to bytes. Plain `JSON.stringify` of a state
  would turn the array into an object, so always go through `serializeState`.
- **Walkability changes need a new topology key.** Pathfinding and targeting
  caches are keyed on `world.topologyKey`. Anything that changes walkability
  (clearing cells, completing a building) must set a new one with
  `createTopologyKey()`, as `clearCell` and construction completion do.
  Inventory-only and planned-building changes must keep the old key.
- **Save shape changes need a migration.** Bump `SAVE_VERSION`, add a step in
  `serialization/migrations.ts`, and test loading the previous version.
- **Transient event feed is never persisted.** `src/game/events.ts` defines the
  pure, JSON-compatible `SimulationEvent` union (`dig-hit`, `block-mined`,
  `block-deposited`, `build-hit`, `building-completed`, `dwarf-landed`,
  `shipment-dispatched`, `freight-transferred`, `workshop-produced`). Each
  `stepSimulation(state, ticks)` call resets the feed at entry, accumulates
  events across all ticks stepped in that call in chronological order, and
  exposes them on `state.events` (using shared `EMPTY_EVENTS` when quiet).
  `useGameStore` mirrors `simulation.events` onto `lastEvents` only when it
  changes, and `newRun`, `resetProgress`, `prestige`, and `importSave` clear
  both to `EMPTY_EVENTS` / `undefined`. `serializeState` omits `events` and
  `parseSave` strips any stray `events`, so save schemas stay unchanged. Copy
  any cached arrays (such as `findPath` output on `freight-transferred.path`)
  before placing them in events.
- **Performance budgets are guards.** A tick should take well under 100 ms
  so 4× speed keeps headroom for rendering. `*.performance.test.ts` enforce
  time budgets. Fix the slowdown; don't loosen the budget.
- **Gameplay changes update the design doc.** Keep `docs/game-design.md` in
  step with rules and balance in `content.ts` and `engine/`.

## Colony safety transitions

The engine samples work availability, recovery, access, and storage after
advancing dwarves. The transition preserves the emergency material budget
and the current no-progress counter.

| Current phase | No blocker during bootstrap | No blocker after bootstrap threshold | Blocker present |
| ------------- | --------------------------- | ------------------------------------ | --------------- |
| Bootstrap     | Bootstrap                   | Operational                          | Blocked         |
| Operational   | Operational                 | Operational                          | Blocked         |
| Blocked       | Operational                 | Operational                          | Blocked         |

A stalled recovery takes priority even when other work can be assigned.
Otherwise, assignable work keeps the colony unblocked. When the colony has
no active or assignable work, the first applicable reason is unfunded
access, unfunded construction, waiting recovery, blocked storage, or
unreachable access. After the colony timeout, waiting recovery also blocks
a colony with active work and no assignable tasks. When no earlier rule
applies, the timeout supplies a storage or safe-work blocker if mineable
terrain remains and no task can be assigned. Bootstrap uses the shorter
timeout.

Before advancing dwarves, each tick recovers stale orders, evaluates access
requests once, then plans storage once. A blocked colony may plan an
outpost only when its blocker is full storage. A blocked colony that
recovers becomes operational.
