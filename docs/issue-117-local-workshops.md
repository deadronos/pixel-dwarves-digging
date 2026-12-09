# Local Workshops and Construction (`#117`)

The **Spoil workshop** directive equips completed depots and outposts to convert local surplus spoil into construction stone without a separate workshop building cost.

## Specification

- **Recipe & rate:** `3` blocks of one common material (`grass`, `dirt`, `sand`, `sandstone`, `red-stone`, `snow`, `packed-soil`, `ice`, `mushroom`, `loam`, `clay`, or `stone`) $\rightarrow$ `1` `stone` every `50` ticks (`5s` at `1×`), freeing `2` storage slots per batch. Non-stone spoil is preferred; bulk `stone` is compacted when surplus remains.
- **Where workshops operate:** Any completed `depot` or `outpost` with storage (`isWorkshopSite`), rotating across stocked sites between batches.
- **Resource costs & placement:** Enabling the directive has **0** direct setup cost. Standard building costs apply to the host store (`depot`: `4` stone, `24` capacity; `outpost`: `12` stone, `48` capacity). Under **Expand logistics**, the colony can plan its first frontier depot while surface capacity remains.
- **Protected reserves:** Keeps `4` of each non-stone common material, `24` stone, all unreserved construction promises, and the emergency reserve. With **Depot freight** active, freight holds up to one workshop batch (`3` blocks) at its linked depot.
- **Repeatable outlet:** Finished `stone` enters the same store, where it can fund local/colony construction, travel via depot freight, or leave via surface shipments. If stone accumulates above `27` (`24` reserve + `3` input), the workshop compacts `3 stone → 1 stone` (`-2` slots), preventing storage from wedging even when shipments are off.
- **First useful player decision:** Whether to leave raw spoil in frontier stores for hauling/construction or enable the spoil workshop to turn `3` spoil into `1` construction stone and reclaim `2` storage slots every `5s` at `1×`.

## Isolated Pacing Comparison (`a1`–`e5`)

All runs start fresh with **Expand logistics** (`expand`) and **Main stockpile first** (`nearest-stockpile`) across the five pacing seeds (`a1 b2 c3 d4 e5`):

- **Baseline:** all optional services off
- **Shipment-only:** `PACING_SHIPMENTS=surplus`
- **Workshop-only:** `PACING_WORKSHOP=1`
- **Shipments + Workshop:** `PACING_SHIPMENTS=surplus PACING_WORKSHOP=1`

### 10 minutes (tick 6,000)

| Seed     | Baseline cleared / haul / free | Shipments cleared / haul / free (shipped) | Workshop cleared / haul / free (in → out) | Both cleared / haul / free (shipped, in → out) |
| -------- | -----------------------------: | ----------------------------------------: | ----------------------------------------: | ---------------------------------------------: |
| a1       |                933 / 37.1 / 32 |                     841 / 44.3 / 55 (520) |               802 / 40.3 / 37 (333 → 111) |                 812 / 44.6 / 74 (450, 72 → 24) |
| b2       |                884 / 31.3 / 32 |                     853 / 49.6 / 55 (527) |               897 / 31.6 / 44 (330 → 110) |                 788 / 48.2 / 83 (467, 54 → 18) |
| c3       |                798 / 40.9 / 15 |                     746 / 51.6 / 57 (465) |               824 / 35.3 / 44 (330 → 110) |                 830 / 45.7 / 77 (465, 54 → 18) |
| d4       |                900 / 36.5 / 18 |                     813 / 50.7 / 57 (506) |               772 / 33.6 / 19 (333 → 111) |                 765 / 50.8 / 79 (431, 69 → 23) |
| e5       |                788 / 40.2 / 26 |                     790 / 56.4 / 56 (511) |               796 / 39.9 / 46 (327 → 109) |                 761 / 49.8 / 82 (450, 69 → 23) |
| **Mean** |        **860.6 / 37.3 / 24.6** |           **808.6 / 50.4 / 56.0 (505.8)** |   **818.2 / 36.0 / 38.0 (330.6 → 110.2)** |   **791.2 / 47.8 / 79.0 (452.6, 63.6 → 21.2)** |

### 20 minutes (tick 12,000)

| Seed     | Baseline cleared / haul / free | Shipments cleared / haul / free (shipped) | Workshop cleared / haul / free (in → out) |  Both cleared / haul / free (shipped, in → out) |
| -------- | -----------------------------: | ----------------------------------------: | ----------------------------------------: | ----------------------------------------------: |
| a1       |              1,206 / 54.0 / 39 |                   1,132 / 69.3 / 52 (763) |             1,108 / 38.4 / 73 (654 → 218) |               1,217 / 64.4 / 68 (716, 117 → 39) |
| b2       |              1,227 / 52.5 / 24 |                   1,271 / 65.2 / 43 (831) |             1,155 / 44.9 / 84 (636 → 212) |               1,189 / 65.0 / 76 (721, 117 → 39) |
| c3       |              1,068 / 57.6 / 18 |                   1,102 / 73.0 / 51 (732) |            1,092 / 37.5 / 103 (576 → 192) |               1,187 / 67.9 / 71 (714, 108 → 36) |
| d4       |              1,227 / 53.5 / 45 |                   1,137 / 68.0 / 51 (742) |             1,241 / 39.6 / 54 (687 → 229) |                1,043 / 68.8 / 78 (608, 99 → 33) |
| e5       |              1,215 / 57.3 / 17 |                   1,096 / 69.4 / 60 (726) |             1,211 / 43.9 / 22 (606 → 202) |               1,218 / 63.9 / 82 (755, 114 → 38) |
| **Mean** |      **1,188.6 / 55.0 / 28.6** |         **1,147.6 / 68.9 / 51.4 (758.8)** | **1,161.4 / 40.9 / 67.2 (631.8 → 210.6)** | **1,170.8 / 65.9 / 75.0 (702.8, 111.0 → 37.0)** |

## Takeaways

- **Haul distance:** `Shipment-only` keeps storage at `120` slots (`0` depots built), forcing every haul back to the surface and raising mean assigned haul to `68.9` cells at 20 min. `Workshop-only` builds frontier depots (`417.6` mean capacity vs `724.8` in baseline) and cuts mean assigned haul to **`40.9` cells** (`-28.0` cells vs shipment-only).
- **Consumption & storage headroom:** Over 20 minutes, `Workshop-only` processes `631.8` spoil into `210.6` stone (`421.2` slots freed) and ends with `67.2` free slots without surface shipments.
- **Combined mode:** `Shipments + Workshop` builds `1` frontier service depot (`144` total capacity), processes `37.0` workshop batches (`111.0` spoil $\rightarrow$ `37.0` stone) while shipping `702.8` surplus blocks, and achieves the highest 20-minute throughput among the service modes (`1,170.8` blocks cleared) with `75.0` free slots (`52%` headroom).

## Reproduce

```sh
node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
PACING_SHIPMENTS=surplus node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
PACING_WORKSHOP=1 node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
PACING_SHIPMENTS=surplus PACING_WORKSHOP=1 node tools/pacing-replay.mjs expand 12000 a1 b2 c3 d4 e5
```
