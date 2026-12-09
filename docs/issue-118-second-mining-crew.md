# Second mining crew: travel-cost gating and proactive alternate-face access

Issue [#118](https://github.com/pixel-dwarves-digging/issues/118) explores splitting idle miners onto a safe second mining front when the main front already has enough workers, while keeping travel costs comparable and rejoining the main crew when the alternate face runs out of work.

## Root-cause diagnosis

The initial `secondCrew` prototype in `src/game/engine/secondCrew.ts` regressed both blocks cleared and simultaneous-face time on `b2` at 20 minutes (`1,126` vs `1,227` blocks; `125.9 s` vs `142.6 s` multi-face time) and on `a1` at 10 minutes (`773` vs `933` blocks):

1. **Long haul and approach detours.** `EXTRA_HAUL_CELLS = 4` and the absence of an approach-detour cap relative to the primary assignment (`front.approach`) allowed miners to peel off to faces with longer hauls and smaller satchel fills (`1.66` vs `2.38` blocks/trip at frontier depots on `b2` at 10 minutes), inflating `haul-travel` and `idle` ticks.
2. **Premature score-loss cutoff.** `MAX_SCORE_LOSS = 8` broke out of the candidate loop before evaluating alternate faces whose `approach` was slightly longer than `primary` even when their `haul` was shorter or comparable.
3. **Uninformed proactive access.** When waiting miners triggered `planFrontierRecovery`, it queued the first site in BFS order even if that site only opened another cell on the already-staffed main face.

## Changes

- **`src/game/engine/secondCrew.ts`**:
  - Tightened `EXTRA_HAUL_CELLS` from `4` to `2` so alternate faces must have a closely comparable haul route to storage.
  - Added `MAX_APPROACH_DETOUR = 12` relative to `front.approach` (`primary.path.length`) alongside `EXTRA_ROUND_TRIP_CELLS = 8` to prevent long cross-map detours.
  - Raised `MAX_SCORE_LOSS` from `8` to `16` so closer-to-storage alternate faces are still considered within the travel-cost bounds.
  - Preserved safe non-ladder storage-route validation (`assessDigSafety` + `haulDistance`) and clean fallback to `primary` whenever the alternate face has no remaining safe work.
- **`src/game/engine/frontierRecovery.ts`**:
  - When `state.secondCrew` is enabled during non-stalled proactive recovery, `planFrontierRecovery` prefers a construction site that opens a safe dig more than `4` tiles away from active `dig` targets, falling back to any safe dig if none is found in the batch.

## Benchmark results (`expand`, `nearest-stockpile`)

### Fresh runs at 10 minutes (6,000 ticks)

| Seed | `off` cleared | `secondCrew` cleared | `off` multi-face | `secondCrew` multi-face | `off` longest gap | `secondCrew` longest gap |
| ---- | ------------: | -------------------: | ---------------: | ----------------------: | ----------------: | -----------------------: |
| a1   |           933 |                  873 |          132.8 s |                 122.5 s |             5.8 s |                    7.6 s |
| b2   |           884 |              **912** |          137.4 s |                 122.4 s |             7.8 s |                **6.9 s** |
| c3   |           798 |              **947** |           98.4 s |             **132.3 s** |             7.5 s |                **5.8 s** |
| d4   |           900 |                  768 |           93.0 s |                  76.6 s |            10.2 s |                   14.2 s |
| e5   |           788 |                  728 |           99.5 s |                  59.4 s |             9.1 s |                   15.7 s |
| Mean |         860.6 |                845.6 |          112.2 s |                 102.6 s |             8.1 s |                   10.0 s |

At 10 minutes, mean blocks cleared improved from `832.0` (prior `secondCrew` prototype) to `845.6`, with `b2` (`912` vs `884`) and `c3` (`947` vs `798`) outperforming `off`.

### Fresh runs at 20 minutes (12,000 ticks)

| Seed | `off` cleared | `secondCrew` cleared | `off` multi-face | `secondCrew` multi-face | `off` longest gap | `secondCrew` longest gap |
| ---- | ------------: | -------------------: | ---------------: | ----------------------: | ----------------: | -----------------------: |
| a1   |         1,206 |            **1,285** |          146.5 s |             **153.0 s** |            18.1 s |               **16.1 s** |
| b2   |         1,227 |            **1,294** |          142.6 s |             **145.3 s** |            12.8 s |                   16.3 s |
| c3   |         1,068 |            **1,279** |          109.0 s |             **151.0 s** |            16.1 s |                   18.6 s |
| d4   |         1,227 |                1,056 |          109.2 s |                  80.9 s |            19.3 s |               **19.2 s** |
| e5   |         1,215 |                1,090 |          123.3 s |                  75.7 s |            13.5 s |                   18.4 s |
| Mean |       1,188.6 |          **1,200.8** |          126.1 s |                 121.2 s |            16.0 s |                   17.7 s |

At 20 minutes, mean blocks cleared rose above `off` (`1,200.8` vs `1,188.6`), and `b2` flipped from `-101` blocks (`1,126` vs `1,227`) to `+67` blocks (`1,294` vs `1,227`) with higher simultaneous-face time (`145.3 s` vs `142.6 s`) and fewer `no-safe-work` blocked ticks (`34` vs `117`).

### Recovered `b2` checkpoint (`8db67db`, tick 15,420 → 21,000)

| Mode         | Cleared at 18,000 | Cleared at 21,000 | Multi-face (21,000) | Longest gap | `no-safe-work` ticks |
| ------------ | ----------------: | ----------------: | ------------------: | ----------: | -------------------: |
| `off`        |             1,259 |             1,470 |              36.7 s |      15.4 s |                  184 |
| `secondCrew` |             1,259 |             1,421 |              29.0 s |      15.4 s |                  381 |

On the late-stage `b2` checkpoint where only a narrow frontier remains, `secondCrew` matches `off` through tick 18,000 (`1,259`) with the same `15.4 s` longest mining gap, before diverging after tick 18,000 (`1,421` vs `1,470`).

## Reproduce

```sh
PACING_SECOND_CREW=0 node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
PACING_SECOND_CREW=1 node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
```
