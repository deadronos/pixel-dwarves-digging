import { createRng, hashSeed } from './rng'

export type DiscoveredRelic = {
  index: number
  name: string
  inscription: string
}

const RELIC_SALT = 0x52454c49

const RELIC_CATALOG: ReadonlyArray<Omit<DiscoveredRelic, 'index'>> = [
  {
    name: 'Amber Pick-Charm',
    inscription: 'Warm resin preserving a tiny iron pickhead.',
  },
  {
    name: 'Deepstone Compass',
    inscription: 'Needle trembles toward the deepest bedrock seam.',
  },
  {
    name: 'Gilded Satchel',
    inscription: 'Stitched with gold thread that refuses to fray.',
  },
  {
    name: 'Ironheart Lantern',
    inscription: 'Casts a steady amber glow through stale air.',
  },
  {
    name: 'Sunken Astrolabe',
    inscription: 'Etched with forgotten tunnel elevations.',
  },
  {
    name: 'Obsidian Chisel',
    inscription: 'Holds an edge keen enough to score crystal.',
  },
  {
    name: 'Crystal Tuning Fork',
    inscription: 'Hums softly beside rich mineral veins.',
  },
  {
    name: 'Runed Mining Bell',
    inscription: 'Rung at shift change in an older delver hall.',
  },
  {
    name: 'Glimmering Seam-Stone',
    inscription: 'Flecked with pyrite veins like a miniature map.',
  },
  {
    name: 'Brass Plumb-Bob',
    inscription: 'Hangs dead straight down any vertical shaft.',
  },
  {
    name: 'Frostbound Locket',
    inscription: 'Chilled metal stamped with an alpine clan mark.',
  },
  {
    name: 'Sunstone Medallion',
    inscription: 'Catches lantern light like noon above ground.',
  },
  {
    name: 'Basalt Signet',
    inscription: 'Carved ring of an ancestral master digger.',
  },
  {
    name: 'Cinderforge Flask',
    inscription: 'Still faintly warm from an ancient hearth.',
  },
  {
    name: 'Quartz Sight-Glass',
    inscription: 'Magnifies hairline fractures in dense granite.',
  },
  {
    name: 'Copper Ledger-Plate',
    inscription: 'Lists tallied ore shipments from a lost delve.',
  },
  {
    name: 'Echoing Pit-Horn',
    inscription: 'Carries a clear warning note up three galleries.',
  },
  {
    name: 'Starlight Geode',
    inscription: 'Split hollow crystal glittering like night sky.',
  },
  {
    name: 'Verdigris Tally-Ring',
    inscription: 'Notched brass ring for counting full carts.',
  },
  {
    name: 'Carved Cartographer Cube',
    inscription: 'Six faces engraved with gallery benchmarks.',
  },
  {
    name: 'Moss-Woven Amulet',
    inscription: 'Tied with cavern lichen that never dries.',
  },
  {
    name: 'Pyrite Ward-Pin',
    inscription: 'Pinned to cloak lapels against cave-in luck.',
  },
  {
    name: 'Silver Shaft-Key',
    inscription: 'Stamped for a hoist room long since buried.',
  },
  {
    name: 'Ancient Quarry Seal',
    inscription: 'Heavy wax-stamp bearing twin crossed mattocks.',
  },
]

function buildShuffledCatalogOrder(seed: string, runNumber: number): number[] {
  const order = Array.from(
    { length: RELIC_CATALOG.length },
    (_, index) => index,
  )
  const rng = createRng((hashSeed(seed, runNumber) ^ RELIC_SALT) >>> 0)
  for (let index = order.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1))
    const current = order[index]
    order[index] = order[swapIndex]
    order[swapIndex] = current
  }
  return order
}

function entryFromOrder(
  order: readonly number[],
  index: number,
): DiscoveredRelic {
  const safeIndex = Math.max(0, Math.floor(index))
  const catalogIndex = order[safeIndex % order.length]
  const base = RELIC_CATALOG[catalogIndex]
  const cycle = Math.floor(safeIndex / order.length)
  return {
    index: safeIndex,
    name: cycle === 0 ? base.name : `${base.name} #${cycle + 1}`,
    inscription: base.inscription,
  }
}

/** Deterministically derives a named relic for `(seed, runNumber, index)`. */
export function getNamedRelic(
  seed: string,
  runNumber: number,
  index: number,
): DiscoveredRelic {
  return entryFromOrder(buildShuffledCatalogOrder(seed, runNumber), index)
}

/** Returns all discovered named relics for the run in discovery order. */
export function getDiscoveredRelics(
  seed: string,
  runNumber: number,
  count: number,
): DiscoveredRelic[] {
  const safeCount = Math.max(0, Math.floor(count))
  if (safeCount === 0) return []
  const order = buildShuffledCatalogOrder(seed, runNumber)
  return Array.from({ length: safeCount }, (_, index) =>
    entryFromOrder(order, index),
  )
}
