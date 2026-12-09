# Depot-to-surface freight prototype (#116)

## Design trade-off: shaft lift vs fixed minecart lane

- **Shaft lift:** Rewards a straight vertical route and could support landings at successive levels, but requires vertical shaft alignment and landing sites that the current depot planner does not enforce.
- **Fixed minecart lane:** Can serve an off-shaft frontier depot, but physical rail routing through turns and height changes would require separate track-placement rules and sprites.
- **Prototype choice:** A single fixed depot-to-stockpile connection that follows existing walkable access (`findPath` between the linked depot and the main stockpile). It costs `12` spare stone (`FREIGHT_SETUP_STONE`), keeps its endpoints for the run, and transfers up to `12` blocks (`FREIGHT_BATCH_SIZE`) every `20` simulation ticks (`FREIGHT_INTERVAL_TICKS`, `2 s` at `1×`).

## Implementation and audit summary

- **Finite batch capacity:** `transferBatch` in `src/game/logistics/freight.ts` caps each dispatch at `Math.min(availableSlots, FREIGHT_BATCH_SIZE)` (`12` blocks).
- **Transfer reservations:** `getAvailableStateCapacity(state, stockpile.id)` subtracts `getReservedStorageCapacity(state, stockpile.id)` (active dwarf haul reservations targeting the main stockpile) before computing transferable capacity. Depot debits and stockpile credits commit atomically on the same tick without double-counting or altering `state.inventory`.
- **Visible backpressure:** `getFreightStatus` exposes `queued`, `batchSize`, `availableSlots`, and `ticksUntilTransfer`. In `src/components/Inspector.tsx`, when `availableSlots === 0` and transferable cargo remains at the depot, the Inspector displays `Backpressure: main stockpile full (0 free slots) · <N> queued at depot.` When ready, it displays `<N> ready (max 12/batch) · transfer in <S>s at 1×`.
- **Route failure / disconnection and recovery:** If the walking path between the linked depot and main stockpile breaks, `status` becomes `'disconnected'`, `advanceFreight` leaves cargo safely in the depot, and `selectStorageDestination` stops routing new hauls through the disconnected depot. Once the walking path is restored, transfers resume automatically. `tools/pacing-replay.mjs` records `freightMetrics` (`statusTicks`, `dispatchTicks`, `disconnections`, and `recoveries`).
- **Save/load and toggle persistence:** Schema 7 serializes `freight: { enabled, moved, depotId }`. Toggling freight off preserves `depotId` and `moved` without losing depot cargo or re-charging `FREIGHT_SETUP_STONE` on re-enable.

## Isolated pacing comparisons

All runs start fresh with `expand` construction policy and `nearest-stockpile` hauling preference, isolating:

- **Off:** `PACING_SHIPMENTS=off PACING_FREIGHT=0`
- **Shipments:** `PACING_SHIPMENTS=surplus PACING_FREIGHT=0`
- **Shipments + Freight:** `PACING_SHIPMENTS=surplus PACING_FREIGHT=1`

### 10-minute checkpoint (tick 6,000)

| Seed | Mode                | Cleared | Mean haul | Frontier trips | Shipped | Freight moved | Free storage | Disconnections |
| ---- | ------------------- | ------: | --------: | -------------: | ------: | ------------: | -----------: | -------------: |
| a1   | Off                 |     933 |      37.1 |            199 |       0 |             0 |           32 |              — |
| a1   | Shipments           |     841 |      44.3 |              0 |     520 |             0 |           55 |              — |
| a1   | Shipments + Freight |     946 |      32.9 |            267 |     573 |           504 |           71 |              0 |
| b2   | Off                 |     884 |      31.3 |            132 |       0 |             0 |           32 |              — |
| b2   | Shipments           |     853 |      49.6 |              0 |     527 |             0 |           55 |              — |
| b2   | Shipments + Freight |     840 |      52.3 |            310 |     546 |           597 |           73 |              0 |
| c3   | Off                 |     798 |      40.9 |            186 |       0 |             0 |           15 |              — |
| c3   | Shipments           |     746 |      51.6 |              0 |     465 |             0 |           57 |              — |
| c3   | Shipments + Freight |     822 |      48.3 |            298 |     533 |           536 |           75 |              0 |
| d4   | Off                 |     900 |      36.5 |            217 |       0 |             0 |           18 |              — |
| d4   | Shipments           |     813 |      50.7 |              0 |     506 |             0 |           57 |              — |
| d4   | Shipments + Freight |     942 |      31.0 |            396 |     578 |           718 |           80 |              0 |
| e5   | Off                 |     788 |      40.2 |            176 |       0 |             0 |           26 |              — |
| e5   | Shipments           |     790 |      56.4 |              0 |     511 |             0 |           56 |              — |
| e5   | Shipments + Freight |     835 |      50.1 |            295 |     525 |           621 |           78 |              0 |

At 10 minutes, mean blocks cleared was `860.6` (Off), `808.6` (Shipments only), and `877.0` (Shipments + Freight). Shipments alone kept surface capacity open so `expand` never built a frontier depot (`0` frontier trips), raising mean haul distance from `37.2` to `50.5` cells. Adding Freight restored frontier depots (`267–396` trips), lowered mean haul to `42.9` cells, and moved `504–718` blocks.

### 20-minute checkpoint (tick 12,000)

| Seed | Mode                | Cleared | Mean haul | Frontier trips | Shipped | Freight moved | Free storage | Longest gap | Disconnections |
| ---- | ------------------- | ------: | --------: | -------------: | ------: | ------------: | -----------: | ----------: | -------------: |
| a1   | Off                 |   1,206 |      54.0 |            335 |       0 |             0 |           39 |      18.1 s |              — |
| a1   | Shipments           |   1,132 |      69.3 |              0 |     763 |             0 |           52 |      14.6 s |              — |
| a1   | Shipments + Freight |   1,237 |      46.7 |            392 |     783 |           689 |           74 |      17.4 s |              0 |
| b2   | Off                 |   1,227 |      52.5 |            270 |       0 |             0 |           24 |      12.8 s |              — |
| b2   | Shipments           |   1,271 |      65.2 |              0 |     831 |             0 |           43 |      16.0 s |              — |
| b2   | Shipments + Freight |   1,159 |      49.7 |            419 |     730 |           770 |           74 |      19.1 s |              0 |
| c3   | Off                 |   1,068 |      57.6 |            286 |       0 |             0 |           18 |      16.1 s |              — |
| c3   | Shipments           |   1,102 |      73.0 |              0 |     732 |             0 |           51 |      11.0 s |              — |
| c3   | Shipments + Freight |   1,079 |      51.7 |            382 |     682 |           653 |           76 |      19.0 s |              0 |
| d4   | Off                 |   1,227 |      53.5 |            314 |       0 |             0 |           45 |      19.3 s |              — |
| d4   | Shipments           |   1,137 |      68.0 |              0 |     742 |             0 |           51 |      16.4 s |              — |
| d4   | Shipments + Freight |   1,423 |      42.9 |            535 |     905 |           936 |           67 |      19.7 s |              0 |
| e5   | Off                 |   1,215 |      57.3 |            361 |       0 |             0 |           17 |      13.5 s |              — |
| e5   | Shipments           |   1,096 |      69.4 |              0 |     726 |             0 |           60 |      15.8 s |              — |
| e5   | Shipments + Freight |   1,276 |      51.2 |            356 |     797 |           729 |           81 |      18.5 s |              0 |

At 20 minutes, mean blocks cleared rose to `1,234.8` for Shipments + Freight (`+3.9%` over Off at `1,188.6`, `+7.6%` over Shipments only at `1,147.6`), while mean haul dropped to `48.4` cells (vs `55.0` Off and `69.0` Shipments only). Across all 5 seeds, freight recorded `0` disconnections and `0` backpressure ticks because surplus shipments maintained `67–81` free surface slots.

### 60-minute comparison on seed `b2` (tick 36,000)

| Mode                | Cleared | Mean haul | Frontier trips | Shipped | Freight moved | Storage used / cap | Longest gap | End blocker         | Disconnections |
| ------------------- | ------: | --------: | -------------: | ------: | ------------: | -----------------: | ----------: | ------------------- | -------------: |
| Off                 |   1,637 |      49.9 |            535 |       0 |             0 |          888 / 888 |   1,407.0 s | `awaiting-recovery` |              — |
| Shipments           |   2,167 |      58.4 |              0 |   1,248 |             0 |           90 / 192 |      28.3 s | `no-safe-work`      |              — |
| Shipments + Freight |   1,909 |      47.1 |            598 |   1,094 |           994 |           82 / 144 |      43.3 s | `null`              |              0 |

At 60 minutes on `b2`, Baseline (`Off`) filled all `888` storage slots and stalled after tick `21,930`. Both Shipments (`2,167` cleared) and Shipments + Freight (`1,909` cleared) kept excavating to tick `36,000`, with Shipments + Freight cutting mean haul by `11.3` cells (`47.1` vs `58.4`), moving `994` blocks via freight, and recording `0` disconnections and `0` backpressure ticks (`433` dispatches, `1,307` starved ticks, `15` ready non-dispatch ticks).

## Reproduce

```sh
# 20-minute (12,000-tick) comparison across all 5 seeds (also emits 10-minute / 6,000-tick checkpoints)
PACING_SHIPMENTS=off PACING_FREIGHT=0 node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
PACING_SHIPMENTS=surplus PACING_FREIGHT=0 node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
PACING_SHIPMENTS=surplus PACING_FREIGHT=1 node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5

# 60-minute (36,000-tick) comparison on b2
PACING_SHIPMENTS=off PACING_FREIGHT=0 node tools/pacing-replay.mjs expand 36000 b2
PACING_SHIPMENTS=surplus PACING_FREIGHT=0 node tools/pacing-replay.mjs expand 36000 b2
PACING_SHIPMENTS=surplus PACING_FREIGHT=1 node tools/pacing-replay.mjs expand 36000 b2
```
