# Shipments, freight, workshops and mining crews

Shipments are opt-in from the Colony tab in the Inspector. The main
stockpile ships at most 24 blocks every 100 simulation ticks. Spoil mode
ships common materials. Surplus mode also ships coal, iron and crystal.
Both retain relics, construction commitments, emergency materials and
the per-material reserves. The ledger records units shipped during the
run. It persists across save and load, and resets for a new mine or prestige.

## First replay

The starting point was the same b2 checkpoint used in the #77 recovery
investigation, at tick 15,420 with 1,081 blocks cleared. All three cases use
balanced construction and the stockpile-first haul directive. Policy was
set at the checkpoint and each replay ran to tick 21,000, or 35 minutes
at 1×.

| Surface shipment mode | Blocks cleared | Blocks shipped | Free storage | Last mining tick |
| --------------------- | -------------: | -------------: | -----------: | ---------------: |
| Keep stock            |          1,310 |              0 |            0 |           18,516 |
| Ship common spoil     |          1,303 |              1 |            0 |           17,689 |
| Ship spoil and ores   |          1,505 |            466 |          242 |           20,978 |

The spoil-only mode left the stockpile too little eligible material to
keep shipping. Spoil and ores freed enough headroom for continuing
excavation, with 195 more blocks cleared by minute 35 than Keep stock.
This tests one late checkpoint on the shipment prototype. The combined
experiment below uses the newer freight and workshop routing rules.

## Freight and workshop design

A shaft lift would reward building a straight vertical route and could
support stops at successive levels. It would need shaft alignment and landing
sites, which the current depot planner does not consider. A fixed minecart
route can serve a depot off the main shaft, but rails through turns and height
changes would need their own placement rules. The prototype uses a single
fixed depot-to-stockpile connection that follows existing walkable access.
It costs 12 spare stone, keeps the endpoints for the run, and transfers up
to 12 blocks per dispatch. It models cargo and backpressure without a cart
sprite or separate track construction.

The player's first workshop decision is whether to keep local raw material
for later or turn it into building stone and free two storage slots per
batch. Enabling the directive equips completed depots and outposts to
process spoil without a separate building cost. Construction can consume
the stone locally, and freight and shipments can carry surplus out.

## Combined replay at 10 minutes

Each run starts fresh with Expand logistics and Main stockpile first.
The comparison uses the issue 77 defaults for the same seeds. All on enables
spoil and ore shipments, depot freight, spoil workshops, and the second crew.

| Seed | Blocks with options off | Blocks with all on | Free slots off → on | Shipped | Freight moved | Workshop batches |
| ---- | ----------------------: | -----------------: | ------------------: | ------: | ------------: | ---------------: |
| a1   |                     933 |              1,028 |             32 → 69 |     579 |           453 |               18 |
| b2   |                     884 |              1,002 |             32 → 74 |     574 |           197 |                8 |
| c3   |                     798 |                899 |             15 → 76 |     534 |           228 |               11 |
| d4   |                     900 |                810 |             18 → 77 |     477 |           508 |               27 |
| e5   |                     788 |                853 |             26 → 82 |     501 |           585 |               31 |

The mean rose from 861 to 918 blocks, a 6.7% gain. All five seeds kept more
storage headroom and used freight and workshops. The workshops processed
24–93 inputs per seed and produced 8–31 stone, freeing 16–62 storage slots
before accounting for subsequent hauling and construction. Seed d4 cleared
90 fewer blocks despite freeing storage, so more capacity alone is a poor
predictor of excavation rate.

## Isolating the change on b2 at 20 minutes

| Options                | Blocks cleared | Mean assigned haul | Simultaneous-face time | Longest mining gap |
| ---------------------- | -------------: | -----------------: | ---------------------: | -----------------: |
| Off                    |          1,227 |         52.5 cells |                142.6 s |             12.8 s |
| Surplus shipments only |          1,271 |         65.2 cells |                136.3 s |             16.0 s |
| Second crew only       |          1,126 |         55.4 cells |                125.9 s |             17.7 s |
| All on                 |          1,409 |         51.0 cells |                166.9 s |             16.3 s |

The mean assigned haul is the path length at assignment, before detours
or retries. Simultaneous-face time counts ticks with diggers at stands for
two or more targets separated by over four tiles. No run in this
comparison reported `storage-full` during the first 20 minutes.
With all options active, 420 blocks traveled by freight and 27 workshop
batches processed 81 input blocks. The combined run cleared 138 more
blocks than shipment-only and its assigned hauls averaged 14.2 cells
shorter. The isolated second-crew option hurt throughput and reduced
simultaneous-face time on this seed. Keep the options player-controlled
while testing more combinations and seeds. Comparative freight-disconnection
counts remain unmeasured; fresh 20- and 60-minute shipment comparisons are
recorded below.

## Fresh matched-seed comparison (20 and 60 minutes)

All five `#77` seeds (`a1`–`e5`) ran from tick 0 with `balanced` construction,
the default `nearest-stockpile` haul directive, and freight, workshop, and
second-crew options off, isolating `PACING_SHIPMENTS=off|spoil|surplus`.
Storage-blocked time reports `blockedTicks['storage-full']` converted at
10 ticks/s (1×). Mean haul is `sum(pathCells) / sum(trips)` across all
recorded haul assignments.

### At 20 minutes (12,000 ticks)

| Seed | Mode    | Blocks cleared | Storage-blocked | Shipped | Free slots |  Mean haul | Last mining tick |
| ---- | ------- | -------------: | --------------: | ------: | ---------: | ---------: | ---------------: |
| a1   | off     |          1,116 |           0.0 s |       0 |         26 | 67.0 cells |           11,954 |
| a1   | spoil   |          1,305 |           0.0 s |     226 |         20 | 59.9 cells |           11,959 |
| a1   | surplus |          1,132 |           0.0 s |     763 |         52 | 69.3 cells |           11,982 |
| b2   | off     |            922 |           0.0 s |       0 |         33 | 74.0 cells |           11,996 |
| b2   | spoil   |          1,186 |           0.0 s |     225 |         30 | 65.0 cells |           11,994 |
| b2   | surplus |          1,271 |           0.0 s |     831 |         43 | 65.2 cells |           11,995 |
| c3   | off     |          1,274 |           0.0 s |       0 |          0 | 56.5 cells |           11,336 |
| c3   | spoil   |          1,337 |           0.0 s |     217 |         30 | 55.9 cells |           11,948 |
| c3   | surplus |          1,102 |           0.0 s |     732 |         51 | 73.0 cells |           12,000 |
| d4   | off     |          1,180 |           0.0 s |       0 |         64 | 62.9 cells |           11,985 |
| d4   | spoil   |          1,210 |           0.0 s |     215 |         14 | 63.2 cells |           11,994 |
| d4   | surplus |          1,137 |           0.0 s |     742 |         51 | 68.0 cells |           11,994 |
| e5   | off     |          1,273 |           0.0 s |       0 |          0 | 58.6 cells |           11,914 |
| e5   | spoil   |          1,176 |           0.0 s |     194 |         26 | 64.7 cells |           11,998 |
| e5   | surplus |          1,096 |           0.0 s |     726 |         60 | 69.4 cells |           11,944 |

At 20 minutes, no run has entered `storage-full` yet, though `c3` and `e5`
with `off` have already reached 0 free slots (`c3` stalled at tick 11,336 in
`awaiting-recovery`). Mean blocks cleared are 1,153.0 (`off`), 1,242.8
(`spoil`, +7.8%), and 1,147.6 (`surplus`, -0.5%). `surplus` keeps 43–60 free
slots (mean 51.4 vs 24.6 for `off`) at the cost of slightly longer weighted
mean hauls (68.9 vs 63.0 cells) because shipping ores from the main stockpile
draws more haulers back to the surface.

### At 60 minutes (36,000 ticks)

| Seed | Mode    | Blocks cleared | Storage-blocked | Shipped | Free slots |  Mean haul | Last mining tick | End blocker       |
| ---- | ------- | -------------: | --------------: | ------: | ---------: | ---------: | ---------------: | ----------------- |
| a1   | off     |          1,319 |           0.0 s |       0 |          0 | 61.1 cells |           13,361 | awaiting-recovery |
| a1   | spoil   |          1,976 |         569.5 s |     227 |          0 | 55.7 cells |           30,284 | storage-full      |
| a1   | surplus |          1,899 |           0.0 s |   1,150 |         65 | 63.6 cells |           35,987 | —                 |
| b2   | off     |          1,320 |       1,633.7 s |       0 |          0 | 64.6 cells |           19,535 | storage-full      |
| b2   | spoil   |          1,956 |         425.2 s |     226 |          0 | 58.1 cells |           31,709 | storage-full      |
| b2   | surplus |          1,880 |           0.0 s |   1,105 |        107 | 63.5 cells |           35,983 | —                 |
| c3   | off     |          1,274 |           0.0 s |       0 |          0 | 56.5 cells |           11,336 | awaiting-recovery |
| c3   | spoil   |          1,647 |           0.0 s |     217 |          0 | 62.6 cells |           22,156 | awaiting-recovery |
| c3   | surplus |          1,850 |           0.0 s |   1,091 |         90 | 65.8 cells |           35,992 | —                 |
| d4   | off     |          1,429 |       2,053.1 s |       0 |          0 | 64.3 cells |           15,422 | storage-full      |
| d4   | spoil   |          1,903 |           0.0 s |     215 |          0 | 61.4 cells |           32,419 | awaiting-recovery |
| d4   | surplus |          2,380 |           0.0 s |   1,386 |        102 | 61.3 cells |           35,884 | —                 |
| e5   | off     |          1,279 |           0.0 s |       0 |          0 | 58.8 cells |           12,058 | awaiting-recovery |
| e5   | spoil   |          1,820 |           0.0 s |     194 |         13 | 62.7 cells |           35,996 | —                 |
| e5   | surplus |          1,974 |           0.0 s |   1,170 |         91 | 61.9 cells |           35,929 | no-safe-work      |

By 60 minutes, every `off` run has stalled with 0 free slots between ticks
11,336 and 19,535 (mean 1,324.2 blocks cleared, 737.4 s in `storage-full`).
`spoil` delays the saturation wall by shipping 194–227 common blocks, lifting
mean excavation to 1,860.4 blocks (+40.5%), but exhausts eligible spoil in
deeper ore strata and stalls with 0 free slots on four of five seeds (mean
198.9 s in `storage-full`). `surplus` eliminates `storage-full` across all five
seeds (0.0 s), keeps 65–107 free slots (mean 91.0), ships 1,091–1,386 blocks
(mean 1,180.4), and sustains mining through ticks 35,884–35,992 to reach a
mean of 1,996.6 blocks cleared (+50.8% vs `off`) with a weighted mean haul
of 63.2 cells (vs 61.2 for `off`).

## Recovered saves

On the issue 77 checkpoint, all options with Expand logistics reached
1,453 blocks at tick 18,000, up from 1,259 with Expand alone in the
earlier replay. At tick 21,000, the combined run had cleared 1,699
blocks with 496 unreserved storage slots and mined again on the
penultimate tick. Its longest mining gap after loading was 11.8 seconds.

The exported nine-dwarf `cavern-6020` save started at tick 18,868 and
917 blocks cleared. Both runs kept Balanced construction. After
three simulated minutes, the options-off run had cleared 1,185 blocks
but had no free storage and was awaiting recovery. All on cleared
1,184 with 272 free slots and no active blocker. Its longest mining
gap fell from 19.4 to 7.3 seconds and its time with at least two active
faces rose from 35.9 to 38.5 seconds. The run shipped 331 blocks and
processed 36 workshop batches. Freight stayed idle without a linked depot.

## Reproduce

Regenerate the b2 checkpoint using the baseline export in
[the issue 77 replay](issue-77-pacing-replay.md#reproduce). Point
`PACING_RESUME` at that save and use the same end tick for all modes.

```sh
for shipment_mode in off spoil surplus; do
  PACING_RESUME="$pacing_baseline_dir/b2.json" PACING_SHIPMENTS="$shipment_mode" \
    node tools/pacing-replay.mjs balanced 21000 b2
done
```

Run the 20- and 60-minute shipment comparison across the five `#77` seeds:

```sh
for shipment_mode in off spoil surplus; do
  PACING_SHIPMENTS="$shipment_mode" \
    node tools/pacing-replay.mjs balanced 36000 a1 b2 c3 d4 e5
done
```

Run the combined fresh replay at 10 minutes. Use 12,000 or 36,000 ticks
for the 20- or 60-minute checkpoints.

```sh
PACING_SHIPMENTS=surplus PACING_FREIGHT=1 PACING_WORKSHOP=1 PACING_SECOND_CREW=1 \
  node tools/pacing-replay.mjs expand 6000 a1 b2 c3 d4 e5
```
