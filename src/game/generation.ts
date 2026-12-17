import { AIR_ID, BLOCK_ID_LIST, BLOCK_IDS } from './blocks'
import {
  BEDROCK_DEPTH,
  BIOME_DEFINITIONS,
  BIOME_IDS,
  BUILDING_DEFINITIONS,
  MINEABLE_BLOCK_SET,
  MINERAL_BLOCKS,
  STARTER_STONE_SUPPLY,
  STARTER_STONE_VEIN_LENGTH,
} from './content'
import { createTopologyKey } from './pathfinding'
import { createRng, hashSeed, randomBetween, randomInt } from './rng'
import {
  type BiomeId,
  type BlockType,
  indexFor,
  MAP_HEIGHT,
  MAP_WIDTH,
  type Position,
  type World,
} from './types'

export function isSolid(block: BlockType): boolean {
  return block !== 'air'
}

export function clearCell(world: World, target: Position): World {
  const targetIndex = indexFor(target.x, target.y, world.width)
  const cells = world.cells.slice()
  cells[targetIndex] = AIR_ID
  return {
    ...world,
    cells,
    topologyKey: createTopologyKey(),
  }
}

const BIOME_WOBBLE_AMPLITUDE = 5
const MINERAL_MIN_DEPTH = 10
const RELIC_MIN_DEPTH = 20
const RELIC_MAX_Y = 36
const CAVERN_MIN_DEPTH = 12
const CAVERN_MIN_Y = BEDROCK_DEPTH + 2
const MIN_CAVERN_COUNT = 4
const MAX_CAVERN_COUNT = 6

const CARDINAL_OFFSETS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

type VeinMineral = 'coal' | 'iron' | 'crystal' | 'relic'

type VeinSpec = {
  block: VeinMineral
  minSize: number
  maxSize: number
  minDepth: number
  maxY: number
}

type SubsurfaceTraitSpec = {
  pocketBlock: BlockType | null
  secondaryPocketBlock?: BlockType
  secondaryShare?: number
  pocketFraction: number
  minPocketSize: number
  maxPocketSize: number
  horizontalBias: number
  mineralMultipliers: Record<VeinMineral, number>
  geodeCrystalChance: number
  geodeRelicChance: number
}

const BIOME_SUBSURFACE_TRAITS: Record<BiomeId, SubsurfaceTraitSpec> = {
  meadow: {
    pocketBlock: null,
    pocketFraction: 0,
    minPocketSize: 0,
    maxPocketSize: 0,
    horizontalBias: 1,
    mineralMultipliers: { coal: 1.0, iron: 1.0, crystal: 1.0, relic: 1.0 },
    geodeCrystalChance: 0.55,
    geodeRelicChance: 0.2,
  },
  desert: {
    pocketBlock: 'sandstone',
    pocketFraction: 0.2,
    minPocketSize: 4,
    maxPocketSize: 8,
    horizontalBias: 2,
    mineralMultipliers: { coal: 1.6, iron: 0.9, crystal: 0.85, relic: 0.9 },
    geodeCrystalChance: 0.45,
    geodeRelicChance: 0.2,
  },
  'red-rock': {
    pocketBlock: 'red-stone',
    pocketFraction: 0.2,
    minPocketSize: 4,
    maxPocketSize: 9,
    horizontalBias: 4,
    mineralMultipliers: { coal: 0.9, iron: 1.75, crystal: 0.9, relic: 1.0 },
    geodeCrystalChance: 0.3,
    geodeRelicChance: 0.25,
  },
  frozen: {
    pocketBlock: 'ice',
    pocketFraction: 0.18,
    minPocketSize: 4,
    maxPocketSize: 9,
    horizontalBias: 4,
    mineralMultipliers: { coal: 0.85, iron: 0.95, crystal: 1.45, relic: 1.0 },
    geodeCrystalChance: 0.7,
    geodeRelicChance: 0.25,
  },
  mushroom: {
    pocketBlock: 'clay',
    secondaryPocketBlock: 'loam',
    secondaryShare: 0.4,
    pocketFraction: 0.2,
    minPocketSize: 4,
    maxPocketSize: 8,
    horizontalBias: 1.5,
    mineralMultipliers: { coal: 0.85, iron: 0.85, crystal: 1.4, relic: 1.5 },
    geodeCrystalChance: 0.85,
    geodeRelicChance: 0.6,
  },
}

const VEIN_SPECS: Record<VeinMineral, VeinSpec> = {
  relic: {
    block: 'relic',
    minSize: 1,
    maxSize: 3,
    minDepth: RELIC_MIN_DEPTH,
    maxY: RELIC_MAX_Y,
  },
  crystal: {
    block: 'crystal',
    minSize: 3,
    maxSize: 6,
    minDepth: MINERAL_MIN_DEPTH,
    maxY: MAP_HEIGHT - 1,
  },
  iron: {
    block: 'iron',
    minSize: 3,
    maxSize: 8,
    minDepth: MINERAL_MIN_DEPTH,
    maxY: MAP_HEIGHT - 1,
  },
  coal: {
    block: 'coal',
    minSize: 3,
    maxSize: 8,
    minDepth: MINERAL_MIN_DEPTH,
    maxY: MAP_HEIGHT - 1,
  },
}

function biomeAt(x: number): BiomeId {
  const band = Math.min(
    BIOME_IDS.length - 1,
    Math.floor((x / MAP_WIDTH) * BIOME_IDS.length),
  )
  return BIOME_IDS[band]
}

function createRowBiomeOffsets(random: () => number): number[] {
  const phaseA = random() * Math.PI * 2
  const phaseB = random() * Math.PI * 2
  return Array.from({ length: MAP_HEIGHT }, (_, y) => {
    const wave =
      Math.sin(y / 6.5 + phaseA) * 3.0 + Math.sin(y / 2.9 + phaseB) * 1.5
    const jitter = randomBetween(random, -0.8, 0.8)
    return Math.max(
      -BIOME_WOBBLE_AMPLITUDE,
      Math.min(BIOME_WOBBLE_AMPLITUDE, Math.round(wave + jitter)),
    )
  })
}

function biomeAtCell(
  x: number,
  y: number,
  rowBiomeOffsets: readonly number[],
): BiomeId {
  const offset = rowBiomeOffsets[y] ?? 0
  const shiftedX = Math.max(0, Math.min(MAP_WIDTH - 1, x + offset))
  return biomeAt(shiftedX)
}

function surfaceHeight(random: () => number, x: number): number {
  const wave = Math.sin(x / 13) * 2.4 + Math.sin(x / 31) * 2.1
  return Math.max(
    42,
    Math.min(62, Math.round(53 + wave + randomBetween(random, -1.5, 1.5))),
  )
}

function baseBlockForDepth(biome: BiomeId, depth: number): BlockType {
  const definition = BIOME_DEFINITIONS[biome]

  if (depth === 0) return definition.surface
  if (depth <= 4) return definition.topsoil
  if (depth <= 9) return definition.subsoil

  return definition.deep
}

function hasSameMineralNeighbor(
  cells: Uint8Array,
  x: number,
  y: number,
  blockId: number,
): boolean {
  if (x > 0 && cells[indexFor(x - 1, y, MAP_WIDTH)] === blockId) return true
  if (x + 1 < MAP_WIDTH && cells[indexFor(x + 1, y, MAP_WIDTH)] === blockId)
    return true
  if (y > BEDROCK_DEPTH && cells[indexFor(x, y - 1, MAP_WIDTH)] === blockId)
    return true
  if (y + 1 < MAP_HEIGHT && cells[indexFor(x, y + 1, MAP_WIDTH)] === blockId)
    return true
  return false
}

function isEligibleVeinCell(
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  x: number,
  y: number,
  spec: VeinSpec,
  blockId: number,
): boolean {
  if (x < 0 || x >= MAP_WIDTH || y < BEDROCK_DEPTH || y > spec.maxY) {
    return false
  }
  const depth = surfaceHeights[x] - y
  if (depth < spec.minDepth) return false

  const deepBlock = BIOME_DEFINITIONS[biomeAtCell(x, y, rowBiomeOffsets)].deep
  if (cells[indexFor(x, y, MAP_WIDTH)] !== BLOCK_IDS[deepBlock]) return false

  return !hasSameMineralNeighbor(cells, x, y, blockId)
}

type NeighborWeightFn = (
  cx: number,
  cy: number,
  nx: number,
  ny: number,
) => number

function pickWeightedIndex(
  random: () => number,
  weights: readonly number[],
): number {
  let total = 0
  for (let i = 0; i < weights.length; i += 1) total += weights[i]
  let threshold = random() * total
  for (let i = 0; i < weights.length; i += 1) {
    threshold -= weights[i]
    if (threshold <= 0) return i
  }
  return weights.length - 1
}

function growCluster(
  random: () => number,
  seedIndex: number,
  targetSize: number,
  minSize: number,
  isEligible: (x: number, y: number) => boolean,
  weightNeighbor?: NeighborWeightFn,
): number[] | null {
  const seedX = seedIndex % MAP_WIDTH
  const seedY = Math.floor(seedIndex / MAP_WIDTH)
  if (!isEligible(seedX, seedY)) return null

  const cluster = [seedIndex]
  const inCluster = new Set<number>(cluster)
  const frontier: number[] = []
  const frontierWeights: number[] = []
  const inFrontier = new Set<number>()

  const pushNeighbors = (cellIndex: number) => {
    const cx = cellIndex % MAP_WIDTH
    const cy = Math.floor(cellIndex / MAP_WIDTH)
    for (const [dx, dy] of CARDINAL_OFFSETS) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || nx >= MAP_WIDTH || ny < BEDROCK_DEPTH || ny >= MAP_HEIGHT) {
        continue
      }
      const nextIndex = indexFor(nx, ny, MAP_WIDTH)
      if (inCluster.has(nextIndex) || inFrontier.has(nextIndex)) continue
      if (!isEligible(nx, ny)) continue
      frontier.push(nextIndex)
      frontierWeights.push(weightNeighbor ? weightNeighbor(cx, cy, nx, ny) : 1)
      inFrontier.add(nextIndex)
    }
  }

  pushNeighbors(seedIndex)

  while (cluster.length < targetSize && frontier.length > 0) {
    const pick = weightNeighbor
      ? pickWeightedIndex(random, frontierWeights)
      : randomInt(random, 0, frontier.length - 1)
    const nextIndex = frontier[pick]
    const last = frontier.length - 1
    frontier[pick] = frontier[last]
    frontier.pop()
    frontierWeights[pick] = frontierWeights[last]
    frontierWeights.pop()
    cluster.push(nextIndex)
    inCluster.add(nextIndex)
    pushNeighbors(nextIndex)
  }

  return cluster.length >= minSize ? cluster : null
}

function growVein(
  random: () => number,
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  seedIndex: number,
  targetSize: number,
  spec: VeinSpec,
): boolean {
  const blockId = BLOCK_IDS[spec.block]
  const vein = growCluster(
    random,
    seedIndex,
    targetSize,
    spec.minSize,
    (x, y) =>
      y <= spec.maxY &&
      isEligibleVeinCell(
        cells,
        surfaceHeights,
        rowBiomeOffsets,
        x,
        y,
        spec,
        blockId,
      ),
  )
  if (!vein) return false

  for (const index of vein) {
    cells[index] = blockId
  }
  return true
}

function placeVeinBatch(
  random: () => number,
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  candidates: readonly number[],
  spec: VeinSpec,
  targetVeins: number,
): void {
  if (candidates.length === 0 || targetVeins <= 0) return
  let placed = 0
  let attempts = 0
  const maxAttempts = targetVeins * 6
  while (placed < targetVeins && attempts < maxAttempts) {
    attempts += 1
    const seedIndex = candidates[randomInt(random, 0, candidates.length - 1)]
    const targetSize = randomInt(random, spec.minSize, spec.maxSize)
    if (
      growVein(
        random,
        cells,
        surfaceHeights,
        rowBiomeOffsets,
        seedIndex,
        targetSize,
        spec,
      )
    ) {
      placed += 1
    }
  }
}

type DeepCandidatePools = {
  deepByBiome: Record<BiomeId, number[]>
  relicByBiome: Record<BiomeId, number[]>
  totalDeep: number
  totalRelic: number
}

function collectDeepCandidates(
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
): DeepCandidatePools {
  const deepByBiome: Record<BiomeId, number[]> = {
    meadow: [],
    desert: [],
    'red-rock': [],
    frozen: [],
    mushroom: [],
  }
  const relicByBiome: Record<BiomeId, number[]> = {
    meadow: [],
    desert: [],
    'red-rock': [],
    frozen: [],
    mushroom: [],
  }
  let totalDeep = 0
  let totalRelic = 0

  for (let y = BEDROCK_DEPTH; y < MAP_HEIGHT; y += 1) {
    for (let x = 0; x < MAP_WIDTH; x += 1) {
      const depth = surfaceHeights[x] - y
      if (depth < MINERAL_MIN_DEPTH) continue
      const biome = biomeAtCell(x, y, rowBiomeOffsets)
      const index = indexFor(x, y, MAP_WIDTH)
      deepByBiome[biome].push(index)
      totalDeep += 1
      if (depth >= RELIC_MIN_DEPTH && y <= RELIC_MAX_Y) {
        relicByBiome[biome].push(index)
        totalRelic += 1
      }
    }
  }

  return { deepByBiome, relicByBiome, totalDeep, totalRelic }
}

function populateSubsurfaceTraits(
  random: () => number,
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  pools: DeepCandidatePools,
): void {
  const stoneId = BLOCK_IDS.stone
  for (const biome of BIOME_IDS) {
    const trait = BIOME_SUBSURFACE_TRAITS[biome]
    if (!trait.pocketBlock || trait.pocketFraction <= 0) continue

    const pool = pools.deepByBiome[biome]
    if (pool.length === 0) continue

    const targetCells = Math.round(pool.length * trait.pocketFraction)
    let placedCells = 0
    let attempts = 0
    const maxAttempts = Math.max(24, targetCells * 2)
    const weightNeighbor: NeighborWeightFn | undefined =
      trait.horizontalBias > 1
        ? (_cx, cy, _nx, ny) => (ny === cy ? trait.horizontalBias : 1)
        : undefined

    while (placedCells < targetCells && attempts < maxAttempts) {
      attempts += 1
      const seedIndex = pool[randomInt(random, 0, pool.length - 1)]
      const block =
        trait.secondaryPocketBlock &&
        trait.secondaryShare &&
        random() < trait.secondaryShare
          ? trait.secondaryPocketBlock
          : trait.pocketBlock
      const blockId = BLOCK_IDS[block]
      const targetSize = randomInt(
        random,
        trait.minPocketSize,
        trait.maxPocketSize,
      )
      const cluster = growCluster(
        random,
        seedIndex,
        targetSize,
        3,
        (x, y) =>
          surfaceHeights[x] - y >= MINERAL_MIN_DEPTH &&
          biomeAtCell(x, y, rowBiomeOffsets) === biome &&
          cells[indexFor(x, y, MAP_WIDTH)] === stoneId,
        weightNeighbor,
      )
      if (!cluster) continue

      for (const index of cluster) {
        cells[index] = blockId
      }
      placedCells += cluster.length
    }
  }
}

type CavernBox = {
  x0: number
  y0: number
  width: number
  height: number
}

function boxesOverlap(a: CavernBox, b: CavernBox, padding: number): boolean {
  return (
    a.x0 <= b.x0 + b.width - 1 + padding &&
    a.x0 + a.width - 1 + padding >= b.x0 &&
    a.y0 <= b.y0 + b.height - 1 + padding &&
    a.y0 + a.height - 1 + padding >= b.y0
  )
}

function lineCavernGeode(
  random: () => number,
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  airSet: ReadonlySet<number>,
  box: CavernBox,
): void {
  const rimIndices: number[] = []
  const seenRim = new Set<number>()
  for (const airIndex of airSet) {
    const ax = airIndex % MAP_WIDTH
    const ay = Math.floor(airIndex / MAP_WIDTH)
    for (const [dx, dy] of CARDINAL_OFFSETS) {
      const rx = ax + dx
      const ry = ay + dy
      if (
        rx < 1 ||
        rx >= MAP_WIDTH - 1 ||
        ry <= BEDROCK_DEPTH ||
        ry >= MAP_HEIGHT
      ) {
        continue
      }
      if (surfaceHeights[rx] - ry < MINERAL_MIN_DEPTH) continue
      const rimIndex = indexFor(rx, ry, MAP_WIDTH)
      if (airSet.has(rimIndex) || seenRim.has(rimIndex)) continue
      const block = BLOCK_ID_LIST[cells[rimIndex]]
      if (block === 'air' || block === 'bedrock' || MINERAL_BLOCKS.has(block)) {
        continue
      }
      seenRim.add(rimIndex)
      rimIndices.push(rimIndex)
    }
  }

  if (rimIndices.length === 0) return

  const centerBiome = biomeAtCell(
    box.x0 + Math.floor(box.width / 2),
    box.y0,
    rowBiomeOffsets,
  )
  const trait = BIOME_SUBSURFACE_TRAITS[centerBiome]
  const primaryMineral: VeinMineral =
    random() < trait.geodeCrystalChance ? 'crystal' : 'iron'
  const candidateMinerals: VeinMineral[] = [
    primaryMineral,
    primaryMineral === 'crystal' ? 'iron' : 'crystal',
  ]
  const targetSize = randomInt(random, 3, 5)
  const minX = Math.max(1, box.x0 - 1)
  const maxX = Math.min(MAP_WIDTH - 2, box.x0 + box.width)
  const minY = Math.max(BEDROCK_DEPTH + 1, box.y0 - 1)
  const maxY = Math.min(MAP_HEIGHT - 2, box.y0 + box.height)

  const startOffset = randomInt(random, 0, rimIndices.length - 1)
  let clusterPlaced = false
  for (const mineral of candidateMinerals) {
    if (clusterPlaced) break
    const mineralId = BLOCK_IDS[mineral]
    for (let i = 0; i < rimIndices.length; i += 1) {
      const seedIndex = rimIndices[(startOffset + i) % rimIndices.length]
      const cluster = growCluster(
        random,
        seedIndex,
        targetSize,
        3,
        (x, y) => {
          if (x < minX || x > maxX || y < minY || y > maxY) return false
          if (surfaceHeights[x] - y < MINERAL_MIN_DEPTH) return false
          const idx = indexFor(x, y, MAP_WIDTH)
          const existing = BLOCK_ID_LIST[cells[idx]]
          if (
            existing === 'air' ||
            existing === 'bedrock' ||
            MINERAL_BLOCKS.has(existing)
          ) {
            return false
          }
          return !hasSameMineralNeighbor(cells, x, y, mineralId)
        },
        (_cx, _cy, nx, ny) =>
          seenRim.has(indexFor(nx, ny, MAP_WIDTH)) ? 8 : 1,
      )
      if (!cluster) continue
      for (const idx of cluster) {
        cells[idx] = mineralId
      }
      clusterPlaced = true
      break
    }
  }

  const relicId = BLOCK_IDS.relic
  const relicRimCandidates = rimIndices.filter((idx) => {
    const rx = idx % MAP_WIDTH
    const ry = Math.floor(idx / MAP_WIDTH)
    if (ry > RELIC_MAX_Y || surfaceHeights[rx] - ry < RELIC_MIN_DEPTH) {
      return false
    }
    const block = BLOCK_ID_LIST[cells[idx]]
    if (block === 'air' || block === 'bedrock' || MINERAL_BLOCKS.has(block)) {
      return false
    }
    return !hasSameMineralNeighbor(cells, rx, ry, relicId)
  })
  if (relicRimCandidates.length > 0 && random() < trait.geodeRelicChance) {
    const relicIndex =
      relicRimCandidates[randomInt(random, 0, relicRimCandidates.length - 1)]
    cells[relicIndex] = relicId
  }
}

function carveCavernsAndGeodes(
  random: () => number,
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  start: Position,
): void {
  const targetCaverns = randomInt(random, MIN_CAVERN_COUNT, MAX_CAVERN_COUNT)
  const placedBoxes: CavernBox[] = []
  const starterBox: CavernBox = {
    x0: start.x - 4,
    y0: start.y - 3,
    width: STARTER_STONE_VEIN_LENGTH + 9,
    height: 7,
  }

  const tryPlaceCavern = (requiredBiome?: BiomeId): boolean => {
    for (let attempt = 0; attempt < 90; attempt += 1) {
      const width = randomInt(random, 3, 5)
      const height = randomInt(random, 2, 3)
      const x0 = randomInt(random, 3, MAP_WIDTH - width - 4)

      let minSurface = MAP_HEIGHT
      for (let x = x0; x < x0 + width; x += 1) {
        if (surfaceHeights[x] < minSurface) minSurface = surfaceHeights[x]
      }
      const maxY0 = minSurface - CAVERN_MIN_DEPTH - height + 1
      if (maxY0 < CAVERN_MIN_Y) continue

      const y0 = randomInt(random, CAVERN_MIN_Y, maxY0)
      if (
        requiredBiome &&
        biomeAtCell(x0 + Math.floor(width / 2), y0, rowBiomeOffsets) !==
          requiredBiome
      ) {
        continue
      }

      const box: CavernBox = { x0, y0, width, height }
      if (boxesOverlap(box, starterBox, 1)) continue
      if (placedBoxes.some((existing) => boxesOverlap(box, existing, 4))) {
        continue
      }

      const trimTopCorner =
        width >= 4 && height === 3 && random() < 0.5
          ? random() < 0.5
            ? x0
            : x0 + width - 1
          : -1
      const airSet = new Set<number>()
      for (let y = y0; y < y0 + height; y += 1) {
        for (let x = x0; x < x0 + width; x += 1) {
          if (y === y0 + height - 1 && x === trimTopCorner) continue
          const index = indexFor(x, y, MAP_WIDTH)
          cells[index] = AIR_ID
          airSet.add(index)
        }
      }

      lineCavernGeode(
        random,
        cells,
        surfaceHeights,
        rowBiomeOffsets,
        airSet,
        box,
      )
      placedBoxes.push(box)
      return true
    }
    return false
  }

  tryPlaceCavern('mushroom')
  while (placedBoxes.length < targetCaverns) {
    if (!tryPlaceCavern()) break
  }
}

const BASE_VEIN_BUDGETS: ReadonlyArray<{
  mineral: VeinMineral
  deepFraction: number
  prospectingShare: number
  useRelicPool?: boolean
}> = [
  {
    mineral: 'relic',
    deepFraction: 0.022,
    prospectingShare: 0.35,
    useRelicPool: true,
  },
  { mineral: 'crystal', deepFraction: 0.052, prospectingShare: 0.25 },
  { mineral: 'iron', deepFraction: 0.115, prospectingShare: 0.2 },
  { mineral: 'coal', deepFraction: 0.1, prospectingShare: 0.2 },
]

function allocateVeinsByBiome(
  totalVeins: number,
  mineral: VeinMineral,
  poolsByBiome: Record<BiomeId, number[]>,
): Record<BiomeId, number> {
  const counts: Record<BiomeId, number> = {
    meadow: 0,
    desert: 0,
    'red-rock': 0,
    frozen: 0,
    mushroom: 0,
  }
  if (totalVeins <= 0) return counts

  const weights = BIOME_IDS.map((biome) => ({
    biome,
    weight:
      poolsByBiome[biome].length *
      BIOME_SUBSURFACE_TRAITS[biome].mineralMultipliers[mineral],
  }))
  const totalWeight = weights.reduce((sum, entry) => sum + entry.weight, 0)
  if (totalWeight <= 0) return counts

  let assigned = 0
  const remainders = weights.map(({ biome, weight }) => {
    const exact = (totalVeins * weight) / totalWeight
    const floor = Math.floor(exact)
    counts[biome] = floor
    assigned += floor
    return { biome, remainder: exact - floor }
  })
  remainders.sort((a, b) => b.remainder - a.remainder)
  for (let i = 0; i < totalVeins - assigned; i += 1) {
    const entry = remainders[i % remainders.length]
    if (poolsByBiome[entry.biome].length > 0) {
      counts[entry.biome] += 1
    }
  }
  return counts
}

function populateMineralVeins(
  random: () => number,
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  pools: DeepCandidatePools,
  prospecting: number,
): void {
  const veinsForCells = (cellBudget: number, spec: VeinSpec) =>
    Math.round(cellBudget / ((spec.minSize + spec.maxSize) / 2))

  const placeWeightedBatch = (
    mineral: VeinMineral,
    totalVeins: number,
    useRelicPool?: boolean,
  ) => {
    const spec = VEIN_SPECS[mineral]
    const poolsByBiome = useRelicPool ? pools.relicByBiome : pools.deepByBiome
    const allocation = allocateVeinsByBiome(totalVeins, mineral, poolsByBiome)
    for (const biome of BIOME_IDS) {
      placeVeinBatch(
        random,
        cells,
        surfaceHeights,
        rowBiomeOffsets,
        poolsByBiome[biome],
        spec,
        allocation[biome],
      )
    }
  }

  for (const entry of BASE_VEIN_BUDGETS) {
    const spec = VEIN_SPECS[entry.mineral]
    const poolSize = entry.useRelicPool ? pools.totalRelic : pools.totalDeep
    placeWeightedBatch(
      entry.mineral,
      veinsForCells(poolSize * entry.deepFraction, spec),
      entry.useRelicPool,
    )
  }

  const prospectingBonus = Math.min(0.2, Math.max(0, prospecting) * 0.015)
  if (prospectingBonus <= 0) return

  const extraCells = pools.totalDeep * prospectingBonus
  for (const entry of BASE_VEIN_BUDGETS) {
    const spec = VEIN_SPECS[entry.mineral]
    placeWeightedBatch(
      entry.mineral,
      Math.max(1, veinsForCells(extraCells * entry.prospectingShare, spec)),
      entry.useRelicPool,
    )
  }
}

function carveStarterPocket(
  cells: Uint8Array,
  _surfaceHeights: number[],
  biomes: BiomeId[],
  start: Position,
  stockpile: Position,
): void {
  const set = (x: number, y: number, block: BlockType) => {
    if (x < 0 || x >= MAP_WIDTH || y < 0 || y >= MAP_HEIGHT) return
    cells[indexFor(x, y, MAP_WIDTH)] = BLOCK_IDS[block]
  }
  const starterBlock: BlockType = biomes[start.x] === 'desert' ? 'sand' : 'dirt'

  for (let x = start.x - 2; x <= start.x + 2; x += 1) {
    set(x, start.y - 1, starterBlock)
    for (let y = start.y; y <= start.y + 1; y += 1) {
      set(x, y, 'air')
    }
  }

  set(stockpile.x, start.y - 1, 'air')
  set(stockpile.x, stockpile.y, 'air')
}

export function generateWorld(
  seed: string,
  runNumber: number,
  prospecting = 0,
): World {
  const random = createRng(hashSeed(seed, runNumber))
  const surfaceHeights = Array.from({ length: MAP_WIDTH }, (_, x) =>
    surfaceHeight(random, x),
  )
  const rowBiomeOffsets = createRowBiomeOffsets(random)
  const biomes = Array.from({ length: MAP_WIDTH }, (_, x) =>
    biomeAtCell(x, surfaceHeights[x], rowBiomeOffsets),
  )
  const cells = new Uint8Array(MAP_WIDTH * MAP_HEIGHT)
  for (let index = 0; index < cells.length; index += 1) {
    const x = index % MAP_WIDTH
    const y = Math.floor(index / MAP_WIDTH)
    const surface = surfaceHeights[x]
    const block: BlockType =
      y < BEDROCK_DEPTH
        ? 'bedrock'
        : y <= surface
          ? baseBlockForDepth(biomeAtCell(x, y, rowBiomeOffsets), surface - y)
          : 'air'
    cells[index] = BLOCK_IDS[block]
  }

  const startX = 12
  const startY = surfaceHeights[startX] + 1
  const start = { x: startX, y: Math.min(MAP_HEIGHT - 3, startY) }
  const stockpile = { x: startX - 1, y: start.y }

  const deepPools = collectDeepCandidates(surfaceHeights, rowBiomeOffsets)
  populateSubsurfaceTraits(
    random,
    cells,
    surfaceHeights,
    rowBiomeOffsets,
    deepPools,
  )
  carveCavernsAndGeodes(random, cells, surfaceHeights, rowBiomeOffsets, start)
  populateMineralVeins(
    random,
    cells,
    surfaceHeights,
    rowBiomeOffsets,
    deepPools,
    prospecting,
  )

  carveStarterPocket(cells, surfaceHeights, biomes, start, stockpile)

  for (let offset = 0; offset < STARTER_STONE_VEIN_LENGTH; offset += 1) {
    const x = start.x + 3 + offset
    if (x < MAP_WIDTH && start.y > BEDROCK_DEPTH) {
      cells[indexFor(x, start.y, MAP_WIDTH)] = BLOCK_IDS.stone
    }
  }

  if (!cells.some((id) => MINERAL_BLOCKS.has(BLOCK_ID_LIST[id]))) {
    const fallbackX = Math.floor(MAP_WIDTH * 0.6)
    for (let offset = 0; offset < 3; offset += 1) {
      cells[indexFor(fallbackX + offset, 26, MAP_WIDTH)] = BLOCK_IDS.iron
    }
  }

  const stockpileDefinition = BUILDING_DEFINITIONS.stockpile
  const stockpileBuilding = {
    id: 'stockpile-1',
    type: 'stockpile' as const,
    position: stockpile,
    width: stockpileDefinition.width,
    height: stockpileDefinition.height,
    level: 1,
    construction: 'completed' as const,
    storage: {
      capacity: stockpileDefinition.capacity,
      inventory: { stone: STARTER_STONE_SUPPLY },
    },
  }
  const starterLadder = {
    id: 'starter-ladder',
    type: 'ladder' as const,
    position: { x: stockpile.x, y: start.y - 1 },
    width: BUILDING_DEFINITIONS.ladder.width,
    height: BUILDING_DEFINITIONS.ladder.height,
    level: 1,
    construction: 'completed' as const,
  }
  const starterBridges = Array.from({ length: 3 }, (_, offset) => ({
    id: `starter-bridge-${offset + 1}`,
    type: 'bridge' as const,
    position: { x: start.x + offset, y: start.y - 1 },
    width: BUILDING_DEFINITIONS.bridge.width,
    height: BUILDING_DEFINITIONS.bridge.height,
    level: 1,
    construction: 'completed' as const,
  }))

  return {
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    cells,
    seed,
    runNumber,
    surfaceHeights,
    biomes,
    start,
    stockpile,
    buildings: [stockpileBuilding, starterLadder, ...starterBridges],
    topologyKey: createTopologyKey(),
  }
}

/** 256-entry lookup tables indexed by block id (cheaper than a Set per cell). */
function buildBlockLut(blocks: ReadonlySet<BlockType>): Uint8Array {
  const lut = new Uint8Array(256)
  BLOCK_ID_LIST.forEach((block, id) => {
    if (blocks.has(block)) lut[id] = 1
  })
  return lut
}

const MINEABLE_LUT = buildBlockLut(MINEABLE_BLOCK_SET)
const MINERAL_LUT = buildBlockLut(MINERAL_BLOCKS)

function countByLut(cells: Uint8Array, lut: Uint8Array): number {
  let total = 0
  for (let i = 0; i < cells.length; i += 1) total += lut[cells[i]]
  return total
}

/**
 * Cells are copy-on-write (see `clearCell`), so a new array identity means
 * the contents changed. Cache the counts per array to avoid a full-grid scan
 * on every HUD/inspector/engine read.
 */
const solidsCache = new WeakMap<Uint8Array, number>()
const mineralsCache = new WeakMap<Uint8Array, number>()

export function countSolids(world: Pick<World, 'cells'>): number {
  let total = solidsCache.get(world.cells)
  if (total === undefined) {
    total = countByLut(world.cells, MINEABLE_LUT)
    solidsCache.set(world.cells, total)
  }
  return total
}

export function hasMineableSolids(world: Pick<World, 'cells'>): boolean {
  return countSolids(world) > 0
}

export function countMinerals(world: Pick<World, 'cells'>): number {
  let total = mineralsCache.get(world.cells)
  if (total === undefined) {
    total = countByLut(world.cells, MINERAL_LUT)
    mineralsCache.set(world.cells, total)
  }
  return total
}

export function randomStarterSeed(): string {
  return `cavern-${randomInt(Math.random, 1000, 9999)}`
}
