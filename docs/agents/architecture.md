# Architecture

`src/game/` is the pure simulation, with no React or Three.js imports.
`src/components/` renders it. The Zustand store in `src/game/state.ts`
connects the two.

## Simulation

- `src/game/engine.ts` — tick orchestrator; `engine/` has targeting (including
  mild role continuity), access requests, recovery and per-task advancement
  (dig, haul, build, and the anchor task that rebuilds a return ladder after a
  straight-down dig).
  `engine/safetyObservation.ts` derives the colony's work and recovery facts,
  `engine/safetyState.ts` applies the phase transitions, and
  `engine/frontierRecovery.ts` previews access builds when mining stalls,
  and `engine/secondCrew.ts` compares safe alternative mining faces
- `src/game/blocks.ts` — stable block ids, `getBlock`/`blockAt` accessors, cell
  encode/decode for saves
- `src/game/events.ts` — transient `SimulationEvent` discriminated union and
  `EMPTY_EVENTS` constant for rendering FX and audio consumers
- `src/game/generation.ts` — deterministic world generation and cell helpers
- `src/game/pathfinding.ts` — grounded paths, ladders, bridges, reachable work
- `src/game/logistics.ts` — public logistics API; `logistics/` has storage,
  access, safety, expansion, shipments, depot freight and local workshops
- `src/game/buildings.ts` — building footprints, support and construction
- `src/game/progression.ts` — scaling prestige upgrades, level caps, prestige
  rewards, and capped deterministic offline catch-up
- `src/game/relics.ts` — deterministic named relic catalog and inscriptions
  derived from `(seed, runNumber, index)`
- `src/game/serialization.ts` — versioned save envelope (`savedAt` metadata);
  `serialization/` has migrations and validation
- `src/game/state.ts` — Zustand store, 100 ms tick timer, `lastEvents` feed, local
  persistence
- `src/game/selectors.ts` — cached view models for the HUD and Inspector
- `src/game/content.ts` — tunable data: blocks, colours (blocks and buildings),
  dig times, build ticks per delivered material, building costs

## Rendering

- `src/components/WorldCanvas.tsx` — R3F canvas, camera, on-demand rendering,
  hover inspection tooltip, pinned dwarf card, dashed task-path overlay,
  click-to-follow dwarf tracking, toggleable map overlay lenses (`Routes`,
  `Logistics`, `Biomes`) and `X-Ray` lighting bypass, and projected
  non-blocking biome labels; `*Layer.tsx` draw terrain, underground lighting,
  mining overlays, buildings, map overlays, and dwarves. The
  canvas is `flat` (no tone mapping), so palette hex values are the literal
  on-screen colours. `palette.test.ts` enforces minimum perceptual distance
  between every block and building colour
- `src/components/worldInspection.ts` — pure screen-to-world coordinate
  projection (DPR-invariant CSS viewport math), click-vs-drag detection,
  priority hit resolution (dwarf > building > terrain cell), inspection summary
  formatting, tooltip edge placement, and dashed path-preview geometry math
- `src/components/mapOverlays.ts` — pure geometry, layout, and viewport
  projection helpers for the three toggleable map overlay lenses (`Routes`,
  `Logistics`, `Biomes`), keeping `OverlayLayer` rendering math unit-testable
  without WebGL
- `src/components/OverlayLayer.tsx` — Three.js overlay layer rendering batched
  per-dwarf routes and target markers, linked depot freight routes, depot/outpost
  coverage rings, open/blocked `accessRequests` markers, and biome band
  boundary ticks at `z = 0.68–0.8` beneath dwarf sprites (`z = 1`), invalidating
  demand rendering only while lenses are active or toggling off
- `src/components/dwarfInterpolation.ts` — pure interpolation math for dwarf
  movement between 10 Hz ticks: progress clamping, per-tick walk budget and snap
  threshold (derived from speed and the move-speed/satchel upgrades), vertical
  ladder-climb detection, "is anyone still moving". `DwarfLayer` samples it per
  frame and drives mesh positions through refs, keeping demand rendering awake
  only while someone is walking or animating
- `src/components/dwarfSprite.ts` — procedural pixel-art dwarf sprites: the
  12 x 17 frame art as character grids (`idle`, `walk`, `climb`, `work`, `build`,
  `carry`), pose/frame/indicator selection, per-dwarf helmet/beard variety,
  bounded upgrade visual tiers (`toolPower`, `satchel`, `prospecting`), and the
  RGBA sheet builder. No image assets. `dwarfSprite.test.ts` guards the art grid
  and the animation maths
- `src/components/dwarfTexture.ts` — turns a generated dwarf sheet into a
  nearest-filtered `DataTexture` whose window slides along the sheet to show one
  frame. `DwarfLayer` swaps frames through `texture.offset`, so the sprite is
  one mesh. The hauled block and recovery ring draw as separate overlays.
  The HUD and ring use the same recovery selector
- `src/components/colorMath.ts` — shared sRGB colour helpers (hex parsing,
  darken, mix) used by the sprite and terrain textures
- `src/components/terrainTexture.ts` — fills and incrementally updates the
  single terrain `DataTexture`: eight texels per cell, depth shading relative
  to each column's surface, a biome-tinted sky gradient and distant silhouette
  above the surface, carved stone-brick background walls inside tunnel air,
  deterministic per-cell micro-textures (embedded ore nuggets in stone host
  rock and soil/surface grain), and lit/shadowed edges on every block face
  that touches air. Updates only dirty cells, their orthogonal neighbors, and
  affected columns when cells change (falling back to full fill on initial
  load, size, or seed/run changes), never per frame
- `src/components/terrainMicroTextures.ts` — compiled 8×8 pixel micro-texture
  patterns and allocation-free per-cell micro-palettes for solid soils,
  surfaces, and mineral ore nuggets
- `src/components/terrainShading.ts` — the shading maths behind that texture
  (depth factor, sky/biome atmosphere, distant ridge silhouette, tunnel air,
  edge lighting, deterministic cell hash) plus the `DEPTH_DARKEN` budget
  `palette.test.ts` checks the shaded extremes against
- `src/components/lightingMap.ts` — pure allocation-free 2D cell lightmap
  solver (`width × height` RGBA) combining surface daylight and shaft bleed,
  warm radial dwarf torchlight (scaled by `prospecting`), completed
  `stockpile`/`outpost`/`depot` lantern glow, subtle cool-teal `crystal` and
  warm-gold `relic` emissive shimmer, and a readable minimum ambient floor
- `src/components/LightingLayer.tsx` — `LinearFilter` `DataTexture` lightmap
  overlay at `z = 0.35` (above terrain, beneath cracks/buildings/dwarves) that
  recomputes only when simulation lighting inputs change, suspends during
  `X-Ray` mode, invalidates demand rendering, and disposes textures on unmount
- `src/components/BuildingLayer.tsx` — finished buildings draw procedural
  pixel-art sprites (`buildingSprite.ts` holds the pure 12-texel-per-cell
  art, neighbor connection lookup and quantized storage fill maths); planned
  and under-construction sites draw a scaffold instead (`buildingScaffold.ts`
  holds the pure scaffold art and construction-progress maths).
  `buildingTexture.ts` caches both texture sets. Progress comes from the
  read-only `constructionOrders` slice passed down from the store. The engine
  flips a site to `under-construction` on the builder's first work tick
  (`engine/buildAdvancement.ts`), so the two scaffold states are real
- `src/components/MiningLayer.tsx` — cracks on the block each dwarf is digging;
  `miningFeedback.ts` holds the pure progress/stage maths and `blockArt.ts` +
  `blockTexture.ts` the crack and carried-block art. One cut-out quad per active
  dig, never one per block
- `src/components/FxLayer.tsx` — pooled particle, freight pulse and floating
  micro-popup layer at `z = 1.2` driven by `lastEvents`. Renders particles and
  moving freight packets via a single `InstancedMesh` and micro-popups via a
  bounded pool of pixel-font quads, waking demand rendering only while FX are
  alive and clearing on world reset. `fxState.ts` holds the pure pooled FX
  simulation, 4× burst throttling and freight path interpolation, `fxPopupArt.ts`
  renders the outlined pixel-font popup RGBA bitmaps, and `fxPopupTexture.ts`
  manages the bounded LRU `DataTexture` cache
- `src/components/Hud.tsx`, `Inspector.tsx`, `ControlBar.tsx`,
  `SettingsModal.tsx`, `PrestigeSummaryModal.tsx` — DOM UI (compact single-row
  header, pinned Stone + Minerals with collapsible zero-count spoils, HUD mute
  toggle, Settings audio/shortcuts reference, the 3-tab Colony / Logistics /
  Upgrades Inspector, and the Prestige Run Summary confirmation modal);
  `throughputTracker.ts` holds the pure rolling 60-second throughput ring
  buffer and run-peak rate for the Inspector sparkline and prestige summary;
  `keyboardShortcuts.ts` holds the pure global shortcut key-mapping, focus/modal
  guards, and dwarf-selection cycling math

## Audio

- `src/components/soundPlanner.ts` — pure planner mapping `SimulationEvent`s,
  simulation speed (`1×`/`2×`/`4×`), and timestamps into rate-limited,
  polyphony-capped `SoundCue`s with material-specific pitch/timbre profiles
- `src/components/soundEngine.ts` — zero-asset Web Audio API synthesizer
  (oscillators, cached noise bursts, filters, and master compressor/gain) with
  gesture unlock and graceful no-op when `AudioContext` is unavailable
- `src/components/soundPreferences.ts` — opt-in sound preference Zustand store
  (muted by default) with safe `localStorage` persistence
- `src/components/SoundController.tsx` — lightweight subscriber bridging
  `useGameStore` `lastEvents` and `useSoundStore` to the audio engine when
  enabled and unpaused

Tests sit next to the code as `*.test.ts(x)`, using Vitest with jsdom.
Lint and formatting use Biome (single quotes, no semicolons, trailing commas).
Don't add ESLint: typescript-eslint doesn't support TypeScript 7 yet.

Keep this map current when you add, move or remove a module.
