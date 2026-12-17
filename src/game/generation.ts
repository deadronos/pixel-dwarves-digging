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
  const seedX = seedIndex % MAP_WIDTH
  const seedY = Math.floor(seedIndex / MAP_WIDTH)
  if (
    !isEligibleVeinCell(
      cells,
      surfaceHeights,
      rowBiomeOffsets,
      seedX,
      seedY,
      spec,
      blockId,
    )
  ) {
    return false
  }

  const vein: number[] = [seedIndex]
  const inVein = new Set<number>([seedIndex])
  const frontier: number[] = []
  const inFrontier = new Set<number>()

  const pushNeighbors = (cellIndex: number) => {
    const cx = cellIndex % MAP_WIDTH
    const cy = Math.floor(cellIndex / MAP_WIDTH)
    for (const [dx, dy] of CARDINAL_OFFSETS) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || nx >= MAP_WIDTH || ny < BEDROCK_DEPTH || ny > spec.maxY) {
        continue
      }
      const nextIndex = indexFor(nx, ny, MAP_WIDTH)
      if (inVein.has(nextIndex) || inFrontier.has(nextIndex)) continue
      if (
        !isEligibleVeinCell(
          cells,
          surfaceHeights,
          rowBiomeOffsets,
          nx,
          ny,
          spec,
          blockId,
        )
      ) {
        continue
      }
      frontier.push(nextIndex)
      inFrontier.add(nextIndex)
    }
  }

  pushNeighbors(seedIndex)

  while (vein.length < targetSize && frontier.length > 0) {
    const pick = randomInt(random, 0, frontier.length - 1)
    const nextIndex = frontier[pick]
    frontier[pick] = frontier[frontier.length - 1]
    frontier.pop()
    vein.push(nextIndex)
    inVein.add(nextIndex)
    pushNeighbors(nextIndex)
  }

  if (vein.length < spec.minSize) return false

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

function populateMineralVeins(
  random: () => number,
  cells: Uint8Array,
  surfaceHeights: readonly number[],
  rowBiomeOffsets: readonly number[],
  prospecting: number,
): void {
  const deepCandidates: number[] = []
  const relicCandidates: number[] = []
  for (let y = BEDROCK_DEPTH; y < MAP_HEIGHT; y += 1) {
    for (let x = 0; x < MAP_WIDTH; x += 1) {
      const depth = surfaceHeights[x] - y
      if (depth < MINERAL_MIN_DEPTH) continue
      const index = indexFor(x, y, MAP_WIDTH)
      deepCandidates.push(index)
      if (depth >= RELIC_MIN_DEPTH && y <= RELIC_MAX_Y) {
        relicCandidates.push(index)
      }
    }
  }

  const veinsForCells = (cellBudget: number, spec: VeinSpec) =>
    Math.round(cellBudget / ((spec.minSize + spec.maxSize) / 2))

  for (const entry of BASE_VEIN_BUDGETS) {
    const spec = VEIN_SPECS[entry.mineral]
    const pool = entry.useRelicPool ? relicCandidates : deepCandidates
    placeVeinBatch(
      random,
      cells,
      surfaceHeights,
      rowBiomeOffsets,
      pool,
      spec,
      veinsForCells(pool.length * entry.deepFraction, spec),
    )
  }

  const prospectingBonus = Math.min(0.2, Math.max(0, prospecting) * 0.015)
  if (prospectingBonus <= 0) return

  const extraCells = deepCandidates.length * prospectingBonus
  for (const entry of BASE_VEIN_BUDGETS) {
    const spec = VEIN_SPECS[entry.mineral]
    const pool = entry.useRelicPool ? relicCandidates : deepCandidates
    placeVeinBatch(
      random,
      cells,
      surfaceHeights,
      rowBiomeOffsets,
      pool,
      spec,
      Math.max(1, veinsForCells(extraCells * entry.prospectingShare, spec)),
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

  populateMineralVeins(
    random,
    cells,
    surfaceHeights,
    rowBiomeOffsets,
    prospecting,
  )

  const startX = 12
  const startY = surfaceHeights[startX] + 1
  const start = { x: startX, y: Math.min(MAP_HEIGHT - 3, startY) }
  const stockpile = { x: startX - 1, y: start.y }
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
