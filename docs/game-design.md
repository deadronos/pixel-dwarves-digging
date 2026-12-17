# Game design

Pixel Dwarves is an autonomous, side-on excavation sim. Each run is a finite
160 × 80 slice of solid blocks. The player doesn't place tiles. They set
colony-wide directives and watch dwarves walk, dig, carry and stockpile the
terrain.

The core question is logistical: how does a small colony turn a full block map
into an empty one? Travel distance, bottlenecks, finite storage, supported
routes and biome order all matter.

## World

Runs are generated deterministically from a seed, run number, and prospecting
level. Five biomes run left to right across the map with organic, wobbled
strata boundaries between bands (while each column's surface biome is recorded
in `world.biomes`), each with its own soil layers:

| Biome    | Surface → subsoil → deep        | Subsurface traits (`depth >= 10`)                     |
| -------- | ------------------------------- | ----------------------------------------------------- |
| Meadow   | grass, dirt, stone              | Balanced stone and baseline mineral odds              |
| Desert   | sand, sandstone, stone          | Deeper sandstone pockets (softer digging), extra coal |
| Red-rock | red stone, stone                | Deeper red-stone seams, richer iron veins             |
| Frozen   | snow, packed soil, ice, stone   | Deeper ice seams/lenses, higher crystal odds          |
| Mushroom | mushroom cap, loam, clay, stone | Deeper clay/loam pockets, higher crystal/relic geodes |

Below the subsoil (`depth >= 10`), each biome adds its own subsurface pockets
or seams alongside connected 3–8 cell veins of coal, iron, and crystal weighted
by biome affinity. Relics form small 1–3 cell pockets restricted to deeper
strata (`depth >= 20`, `y <= 36`), and prospecting upgrades generate additional
mineral and relic veins.

Each map also carves 4–6 deterministic underground caverns/geodes (`depth >= 12`,
strictly above bedrock and clear of the starter pocket), each 3–5 cells wide by
2–3 cells tall and lined with a connected mineral cluster (`crystal` or `iron`,
plus an occasional `relic` in deep geodes, especially in Mushroom). Breaking
into these air pockets rewards exploration and bridge/ladder building.

A permanent one-cell bedrock floor can't be mined and doesn't count toward a
full clear. Every run starts with six dwarves, a surface start pocket, a
level-1 main stockpile, a three-block side stone vein and some starter stone,
so there is always a reachable first task.

## Colony rules

On each fixed simulation tick, a dwarf:

1. finds reachable exposed solid blocks,
2. scores them using the current directives,
3. walks next to the target and digs it out,
4. carries its load (one block type, up to its satchel capacity) to a
   storage building with free capacity,
5. deposits it and returns to the planner.

**Movement.** Dwarves only walk through supported air. Solid terrain,
stockpile floors, outposts and bridges support horizontal movement; ladders
support vertical movement. A dwarf that loses its support falls to the
nearest supported cell or becomes stranded until access is restored. A
dwarf that loses its route first secures the material it carries, and may
place one anchored emergency ladder from carried or reserved stone.
Grounded dwarves clear a stranded task when a walking route to storage exists.

**Safety.** Before accepting a dig, a dwarf simulates the block becoming air
and checks that it still has support and a route to storage. The colony also
keeps support blocks that other dwarves depend on to reach storage and
rechecks routes just before clearing the block. Unsafe targets become
access requests instead. The colony prefers a safe side tunnel or
stair-step route. If a shaft or gap needs infrastructure, builders reserve
stone and build an anchored ladder or bridge first. A dig straight down that
would drop a dwarf below its route still goes ahead: the dwarf mines, then
anchors the return ladder over a few ticks before hauling its load out, so the
descent is safe but not instant. Unfunded requests wait visibly for stone
rather than deadlocking. New colonies start in a short bootstrap phase that
protects the ground under the stockpile and start pocket.

If a scaffold loses its support, the colony cancels the order and
returns its materials when storage has room. Refunding materials does not
count as work. When all dwarves are idle and no safe work is available,
the colony checks reachable sites in batches. It queues one affordable
ladder or bridge if completing it would open a safe dig with a route to
storage. Once built, the colony uses its regular work planner again.
While other dwarves are still mining, two dwarves waiting without safe
work can trigger the same search. Only one access project is queued at a
time for these waiting dwarves.

**Buildings.** Storage is physical and finite. Any dwarf can become a
builder: builders reserve stone, carry it to a planned site and build bridges,
ladders, depots, outposts or storage upgrades over several trips. A builder
spends a few ticks working on site per load, so a site reads as a dashed
footprint until work starts, then as a braced scaffold that fills up as
material arrives. Outposts and depots add local storage and shorten haul
routes. When expansion is enabled, the colony plans an overflow depot with
36 free storage slots remaining and reserves its stone when the order is
created. A loaded dwarf that reaches a full destination looks for another
reachable store before attempting emergency recovery.
Each loaded haul reserves space for the blocks it carries at its destination.
When a builder returns to a partially supplied site, the order reserves
only the material still owed.

**Expand logistics** looks for depot sites near active digs that are already
reachable from the main stockpile. It uses the storage perimeter if no such
site is available. Dwarves preserve the routes linking frontier depots back
to the stockpile from the time the depot is funded. Changing build
directives keeps those routes open so work can resume at the same site.
Once the regular depot slots are used, Expand logistics allows two extra
frontier depots per stockpile for active digs at least 32 walking cells
from existing storage. These slots require a site close to the dig with
a route to the stockpile.
The **Finish current route** haul directive lets dwarves choose nearby
storage when starting a new haul.

**Surface shipments.** The Inspector lets the player keep stock, ship
common spoil, or ship spoil and ores from the main stockpile. At 1×,
shipments can dispatch up to 24 blocks every 10 seconds. The colony keeps
24 stone, 4 of each other common material, and 8 of each ore across its
stores, in addition to materials promised to construction and emergency
recovery. Relics are kept. The shipment count resets each run, and the
selected mode carries through new runs and prestige.

**Depot freight.** An optional freight route links one distant, connected
depot to the main stockpile for 12 spare stone. The endpoints stay fixed
for the run. Along the current walking route between them, freight can
transfer up to 12 blocks every two seconds at 1×. The transfer respects
space reserved by incoming haulers. The Inspector shows when the route
is disconnected, the depot is empty, or the stockpile is full. Surface
shipments can free room for freight before the next transfer. With Expand
logistics, the colony can build the first frontier depot for these services
while there is still surface capacity. When a linked depot saves at least
eight walking cells, new hauls can drop there before the surface transfer.
Eligible workshop inputs can take the same short route to a nearby store.

**Spoil workshop.** At 1×, the workshop can process a batch every five
seconds. It converts three spare blocks of one common material into one
construction stone at a completed depot or outpost. It prefers other spoil
and can compact loose stone when it has surplus.
The workshop keeps the existing construction and emergency reserves.
Sites with eligible spoil take turns supplying batches. Finished stone
enters the same store and follows the usual construction and shipping rules.
Freight can hold up to one workshop batch at its linked depot.

**Second mining crew.** With this directive enabled, idle miners may favor
a safe second face once two coworkers are already assigned to the main face.
The alternative must have a comparable work score, walking route and haul.
When it runs out of work, the usual planner sends the idle miners back to
available faces. Existing access work retains priority. The colony can
still plan new safe approaches for waiting miners while the main crew digs.

**Role continuity.** Dwarves remember their most recent completed role and
work position. Recent builders gain a mild affinity for nearby pending
construction within the same priority tier, while idle miners yield nearby
builds to an available recent builder when safe dig work exists (and still pick
up construction whenever no recent builder is available). Recent miners likewise
gain a mild locality bonus for exposed blocks near their last dig face without
overriding directives, material priority, second-crew splitting, access work,
or emergency recovery.

## Player directives

- **Work:** nearest exposed, ore first, or deepest first.
- **Material priority:** coal, iron, crystal, relic.
- **Haul:** main stockpile first, or finish the current route.
- **Build:** essential routes, routes + outposts, or expand logistics.
- **Time:** pause, 1×, 2×, 4×.

## Prestige

A full clear is the normal prestige condition (`25 + floor(totalCleared / 100)`
prestige currency). Finding a relic unlocks an earlier relic reset that scales
with relics found and blocks cleared (`10 + discoveredRelics * 5 +
floor(totalCleared / 400)`), capped strictly below the full-clear reward so
completing a map always pays more. Discovered relics are deterministically
named from `(seed, runNumber, index)` with an inscription shown in the Colony
tab and Prestige Run Summary. Prestige wipes the map, dwarves, inventory and run
clock but keeps currency and permanent upgrades.

Permanent upgrades scale smoothly in cost (`round(baseCost * (1 + level * 0.5))`)
and have bounded maximum levels so colony size and speeds stay within simulation
budgets:

- **Stronger tools:** shorter dig cycles (base 20 ◈, max level 8).
- **Lightweight gear:** faster travel (base 25 ◈, max level 6).
- **Bigger satchels:** carry more blocks per haul trip (base 30 ◈, max level 6).
- **Extra bunk:** one more starting dwarf (base 40 ◈, max level 6 — up to 12 total dwarves).
- **Better prospecting:** better mineral and relic odds (base 35 ◈, max level 10).

## Saves

Saves are versioned JSON (schema 8) with autosave to local storage, manual
save, and export/import of `pixel-dwarves-save.json`. Older schemas (1–7)
migrate forward, and an invalid file shows an error instead of replacing the run.
Terrain is stored as one byte per cell, base64-encoded in the save, so saves
stay small. Local saves record a `savedAt` timestamp on the save envelope;
reloading a local save after at least 5 seconds away simulates capped offline
catch-up (up to 600 ticks = 60 seconds at 1×) in bounded deterministic chunks
and shows a dismissible HUD summary banner. Manual file import and completed runs
skip offline catch-up.

## Open questions

- Should water, cave-ins, heat or creatures add pressure once the core loop is stable?
- Should later maps be larger than 160 × 80, or have multiple layers?
- Should named relics also grant light one-run mutations?
