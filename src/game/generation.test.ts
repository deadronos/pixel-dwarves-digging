import { describe, expect, it } from 'vitest'
import { BLOCK_ID_LIST, blockToId, getBlock } from './blocks'
import {
  BEDROCK_DEPTH,
  BIOME_DEFINITIONS,
  BIOME_IDS,
  MINEABLE_BLOCKS,
  MINERAL_BLOCKS,
  STARTER_STONE_VEIN_LENGTH,
} from './content'
import { stepSimulation } from './engine'
import {
  countMinerals,
  countSolids,
  generateWorld,
  isSolid,
} from './generation'
import { findReachableExposedSolids } from './pathfinding'
import { createInitialSimulation } from './state'
import type { BlockType, World } from './types'

function collectConnectedComponents(
  world: World,
  target: BlockType,
): number[][] {
  const visited = new Uint8Array(world.width * world.height)
  const targetId = blockToId(target)
  const components: number[][] = []
  const offsets = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const

  for (let y = 0; y < world.height; y += 1) {
    for (let x = 0; x < world.width; x += 1) {
      const startIndex = y * world.width + x
      if (visited[startIndex] || world.cells[startIndex] !== targetId) continue

      const queue = [startIndex]
      visited[startIndex] = 1
      for (let head = 0; head < queue.length; head += 1) {
        const current = queue[head]
        const cx = current % world.width
        const cy = Math.floor(current / world.width)
        for (const [dx, dy] of offsets) {
          const nx = cx + dx
          const ny = cy + dy
          if (nx < 0 || nx >= world.width || ny < 0 || ny >= world.height) {
            continue
          }
          const next = ny * world.width + nx
          if (visited[next] || world.cells[next] !== targetId) continue
          visited[next] = 1
          queue.push(next)
        }
      }
      components.push(queue)
    }
  }

  return components
}

function collectUndergroundAirComponents(world: World): number[][] {
  const airComponents = collectConnectedComponents(world, 'air')
  return airComponents.filter((component) =>
    component.every((index) => {
      const x = index % world.width
      const y = Math.floor(index / world.width)
      return y < world.surfaceHeights[x]
    }),
  )
}

function componentBounds(component: readonly number[], width: number) {
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const index of component) {
    const x = index % width
    const y = Math.floor(index / width)
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  }
}

function countDeepBlocksInBand(
  world: World,
  bandIndex: number,
  target: BlockType,
): number {
  const bandWidth = Math.floor(world.width / BIOME_IDS.length)
  const startX = bandIndex * bandWidth + 5
  const endX = (bandIndex + 1) * bandWidth - 5
  const targetId = blockToId(target)
  let count = 0
  for (let x = startX; x < endX; x += 1) {
    const maxY = world.surfaceHeights[x] - 10
    for (let y = BEDROCK_DEPTH; y <= maxY; y += 1) {
      if (world.cells[y * world.width + x] === targetId) {
        count += 1
      }
    }
  }
  return count
}

describe('generateWorld', () => {
  it('generates identical terrain for the same seed and run', () => {
    const first = generateWorld('ember-cavern', 1)
    const second = generateWorld('ember-cavern', 1)

    expect(second).toEqual(first)
  })

  it('uses prospecting levels to reveal more minerals in generated terrain', () => {
    const baseline = generateWorld('prospecting-test', 1, 0)
    const prospected = generateWorld('prospecting-test', 1, 4)

    expect(countMinerals(prospected)).toBeGreaterThan(countMinerals(baseline))
  })

  it('creates every requested biome band with its own surface material', () => {
    const world = generateWorld('banded-biomes', 4)
    const seenBiomes = new Set(world.biomes)

    expect(seenBiomes).toEqual(new Set(BIOME_IDS))
    expect(world.surfaceHeights).toHaveLength(world.width)

    for (const x of [8, 40, 72, 104, 136]) {
      expect(isSolid(getBlock(world, x, world.surfaceHeights[x]))).toBe(true)
    }
  })

  it('leaves a walkable start pocket beside an exposed low-tier block', () => {
    const world = generateWorld('starter-pocket', 2)
    const start = getBlock(world, world.start.x, world.start.y)
    const adjacent = [
      getBlock(world, world.start.x + 1, world.start.y),
      getBlock(world, world.start.x - 1, world.start.y),
      getBlock(world, world.start.x, world.start.y + 1),
      getBlock(world, world.start.x, world.start.y - 1),
    ]

    expect(start).toBe('air')
    expect(getBlock(world, world.stockpile.x, world.stockpile.y)).toBe('air')
    expect(adjacent.some((block) => block === 'dirt' || block === 'sand')).toBe(
      true,
    )
  })

  it('creates a deterministic visible level-one stockpile in the starter pocket', () => {
    const world = generateWorld('starter-stockpile', 3)
    const stockpile = world.buildings.find(
      (building) => building.type === 'stockpile',
    )

    expect(stockpile).toEqual(
      expect.objectContaining({
        type: 'stockpile',
        level: 1,
        construction: 'completed',
        width: 3,
        height: 2,
        storage: expect.objectContaining({ capacity: 120 }),
      }),
    )
    expect(stockpile?.position).toEqual({ x: 11, y: world.start.y })
    expect(
      world.cells.filter((id) => id === blockToId('air')).length,
    ).toBeGreaterThan(0)
  })

  it('guarantees a contiguous reachable starter stone vein beside the pocket', () => {
    const world = generateWorld('starter-stone', 1)

    for (let offset = 0; offset < STARTER_STONE_VEIN_LENGTH; offset += 1) {
      expect(getBlock(world, world.start.x + 3 + offset, world.start.y)).toBe(
        'stone',
      )
    }
  })

  it('places at least one mineral in a generated map', () => {
    const world = generateWorld('mineral-pocket', 8)
    const mineralCount = world.cells.filter((id) =>
      MINERAL_BLOCKS.has(BLOCK_ID_LIST[id]),
    ).length

    expect(mineralCount).toBeGreaterThan(0)
  })

  it('generates an indestructible bedrock floor beneath the mineable world', () => {
    const world = generateWorld('bedrock-floor', 1)

    expect(getBlock(world, 0, 0)).toBe('bedrock')
    expect(isSolid('bedrock')).toBe(true)
    expect(MINEABLE_BLOCKS).not.toContain('bedrock')
  })

  it('does not count bedrock as remaining clearable terrain', () => {
    const world = generateWorld('bedrock-count', 1)
    world.cells.fill(blockToId('air'))
    world.cells[0] = blockToId('bedrock')

    expect(countSolids(world)).toBe(0)
  })

  it('keeps the generated bootstrap route playable across deterministic seeds', () => {
    for (let index = 0; index < 200; index += 1) {
      const seed = `review-${index}`
      const initial = createInitialSimulation(seed)
      const reachable = findReachableExposedSolids(
        initial.world,
        initial.world.start,
      )

      expect(
        reachable.some(
          ({ target }) =>
            getBlock(initial.world, target.x, target.y) === 'stone',
        ),
        `${seed} should expose a reachable starter stone block`,
      ).toBe(true)

      if (index < 12) {
        const result = stepSimulation(initial, 300)
        expect(
          result.totalCleared,
          `${seed} should clear starter work within 300 ticks`,
        ).toBeGreaterThan(0)
      }
    }
  })

  it('keeps the starter frontier reachable after the initial pocket is mined', () => {
    const result = stepSimulation(createInitialSimulation('review-live-0'), 120)

    expect(result.safety.phase).not.toBe('blocked')
    expect(result.totalCleared).toBeGreaterThan(7)
  })

  it('keeps the deterministic fresh-run seed sweep out of permanent no-safe-work', () => {
    for (let index = 0; index < 200; index += 1) {
      const seed = `review-live-${index}`
      const result = stepSimulation(createInitialSimulation(seed), 120)

      expect(
        result.safety.phase === 'blocked' &&
          (result.safety.noProgressTicks ?? 0) > 20,
        `${seed} should keep making progress: ${JSON.stringify(result.safety)}`,
      ).toBe(false)
      expect(
        result.totalCleared,
        `${seed} should clear starter work`,
      ).toBeGreaterThan(7)
    }
  })

  it('deterministically generates identical terrain across prospecting levels', () => {
    const first = generateWorld('det-prospect', 3, 5)
    const second = generateWorld('det-prospect', 3, 5)
    const baseline = generateWorld('det-prospect', 3, 0)

    expect(second).toEqual(first)
    expect(first.surfaceHeights).toEqual(baseline.surfaceHeights)
    expect(first.biomes).toEqual(baseline.biomes)
  })

  it('clusters coal, iron, and crystal into 3-8 cell veins and relics into 1-3 cell pockets', () => {
    for (const seed of ['veins-a', 'veins-b', 'veins-c']) {
      const world = generateWorld(seed, 1, 2)

      for (const mineral of ['coal', 'iron', 'crystal'] as const) {
        const veins = collectConnectedComponents(world, mineral)
        expect(veins.length).toBeGreaterThan(0)
        for (const vein of veins) {
          expect(vein.length).toBeGreaterThanOrEqual(3)
          expect(vein.length).toBeLessThanOrEqual(8)
        }
      }

      const relicPockets = collectConnectedComponents(world, 'relic')
      expect(relicPockets.length).toBeGreaterThan(0)
      for (const pocket of relicPockets) {
        expect(pocket.length).toBeGreaterThanOrEqual(1)
        expect(pocket.length).toBeLessThanOrEqual(3)
      }
    }
  })

  it('scales mineral and relic counts monotonically with prospecting', () => {
    const level0 = generateWorld('prospect-scale', 1, 0)
    const level1 = generateWorld('prospect-scale', 1, 1)
    const level4 = generateWorld('prospect-scale', 1, 4)

    expect(countMinerals(level1)).toBeGreaterThan(countMinerals(level0))
    expect(countMinerals(level4)).toBeGreaterThan(countMinerals(level1))

    const relics = (world: World) =>
      world.cells.filter((id) => id === blockToId('relic')).length
    expect(relics(level1)).toBeGreaterThan(relics(level0))
    expect(relics(level4)).toBeGreaterThan(relics(level1))
  })

  it('restricts relics to deeper strata and keeps minerals out of shallow/bedrock/air layers', () => {
    const relicId = blockToId('relic')
    const bedrockId = blockToId('bedrock')
    for (const prospecting of [0, 4]) {
      const world = generateWorld('depth-bounds', 2, prospecting)

      for (let y = 0; y < world.height; y += 1) {
        for (let x = 0; x < world.width; x += 1) {
          const blockId = world.cells[y * world.width + x]
          const block = BLOCK_ID_LIST[blockId]
          const surface = world.surfaceHeights[x]
          const depth = surface - y

          if (y < BEDROCK_DEPTH) {
            expect(blockId).toBe(bedrockId)
          }
          if (blockId === relicId) {
            expect(y).toBeGreaterThanOrEqual(BEDROCK_DEPTH)
            expect(y).toBeLessThanOrEqual(36)
            expect(depth).toBeGreaterThanOrEqual(20)
          }
          if (MINERAL_BLOCKS.has(block)) {
            expect(y).toBeGreaterThanOrEqual(BEDROCK_DEPTH)
            expect(depth).toBeGreaterThanOrEqual(10)
          }
        }
      }
    }
  })

  it('softens biome boundaries with per-row wobble while keeping surface biome identity valid', () => {
    const world = generateWorld('wobble-biomes', 1)

    for (let x = 0; x < world.width; x += 1) {
      if (
        x >= world.start.x - 2 &&
        x <= world.start.x + 2 + STARTER_STONE_VEIN_LENGTH
      ) {
        continue
      }
      const surfaceBlock = getBlock(world, x, world.surfaceHeights[x])
      expect(surfaceBlock).toBe(BIOME_DEFINITIONS[world.biomes[x]].surface)
    }

    // Verify at least one biome boundary shifts horizontally across subsoil rows.
    const bandBoundaries = [32, 64, 96, 128]
    const hasWobbledBoundary = bandBoundaries.some((boundaryX) => {
      const seenAtSubsoil = new Set<BlockType>()
      for (
        let y = world.surfaceHeights[boundaryX] - 8;
        y <= world.surfaceHeights[boundaryX] - 2;
        y += 1
      ) {
        seenAtSubsoil.add(getBlock(world, boundaryX, y))
      }
      return seenAtSubsoil.size > 1
    })
    expect(hasWobbledBoundary).toBe(true)
  })

  it('generates deterministic underground caverns and geodes within strict bounds', () => {
    let seenRelicInGeode = false

    for (const seed of [
      'geode-alpha',
      'geode-beta',
      'geode-gamma',
      'geode-delta',
      'geode-epsilon',
      'geode-zeta',
    ]) {
      const first = generateWorld(seed, 1)
      const second = generateWorld(seed, 1)
      expect(second).toEqual(first)

      const caverns = collectUndergroundAirComponents(first)
      expect(caverns.length).toBeGreaterThanOrEqual(3)
      expect(caverns.length).toBeLessThanOrEqual(6)

      const starterMinX = first.start.x - 2
      const starterMaxX = first.start.x + 2 + STARTER_STONE_VEIN_LENGTH
      const starterMinY = first.start.y - 1
      const starterMaxY = first.start.y + 1

      for (const cavern of caverns) {
        const bounds = componentBounds(cavern, first.width)
        expect(bounds.width).toBeGreaterThanOrEqual(3)
        expect(bounds.width).toBeLessThanOrEqual(5)
        expect(bounds.height).toBeGreaterThanOrEqual(2)
        expect(bounds.height).toBeLessThanOrEqual(3)

        const touchesStarter = !(
          bounds.maxX < starterMinX ||
          bounds.minX > starterMaxX ||
          bounds.maxY < starterMinY ||
          bounds.minY > starterMaxY
        )
        expect(touchesStarter).toBe(false)

        let adjacentCrystalsOrIron = 0
        const seenRim = new Set<number>()
        for (const index of cavern) {
          const x = index % first.width
          const y = Math.floor(index / first.width)
          const depth = first.surfaceHeights[x] - y

          expect(y).toBeGreaterThan(BEDROCK_DEPTH + 1)
          expect(depth).toBeGreaterThanOrEqual(12)
          expect(x).toBeGreaterThan(0)
          expect(x).toBeLessThan(first.width - 1)

          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const nx = x + dx
            const ny = y + dy
            const nIdx = ny * first.width + nx
            if (seenRim.has(nIdx)) continue
            seenRim.add(nIdx)
            const neighbor = getBlock(first, nx, ny)
            if (neighbor === 'crystal' || neighbor === 'iron') {
              adjacentCrystalsOrIron += 1
            } else if (neighbor === 'relic') {
              seenRelicInGeode = true
            }
          }
        }

        expect(adjacentCrystalsOrIron).toBeGreaterThan(0)
      }
    }

    expect(seenRelicInGeode).toBe(true)
  })

  it('gives each biome distinct subsurface pockets and mineral traits', () => {
    const seeds = ['trait-1', 'trait-2', 'trait-3', 'trait-4', 'trait-5']
    const totals = {
      meadowIron: 0,
      redRockIron: 0,
      meadowCoal: 0,
      desertCoal: 0,
      meadowCrystal: 0,
      frozenCrystal: 0,
      mushroomCrystal: 0,
      meadowRelic: 0,
      mushroomRelic: 0,
    }

    for (const seed of seeds) {
      const world = generateWorld(seed, 1)

      // Meadow deep strata stay pure stone + mineral veins (no foreign soil pockets).
      for (const foreign of [
        'sandstone',
        'red-stone',
        'ice',
        'clay',
        'loam',
      ] as const) {
        expect(countDeepBlocksInBand(world, 0, foreign)).toBe(0)
      }

      // Desert has deeper sandstone pockets; Red-rock has deeper red-stone seams;
      // Frozen has deeper ice lenses; Mushroom has deeper clay and loam pockets.
      expect(countDeepBlocksInBand(world, 1, 'sandstone')).toBeGreaterThan(0)
      expect(countDeepBlocksInBand(world, 2, 'red-stone')).toBeGreaterThan(0)
      expect(countDeepBlocksInBand(world, 3, 'ice')).toBeGreaterThan(0)
      expect(countDeepBlocksInBand(world, 4, 'clay')).toBeGreaterThan(0)
      expect(countDeepBlocksInBand(world, 4, 'loam')).toBeGreaterThan(0)

      totals.meadowIron += countDeepBlocksInBand(world, 0, 'iron')
      totals.redRockIron += countDeepBlocksInBand(world, 2, 'iron')
      totals.meadowCoal += countDeepBlocksInBand(world, 0, 'coal')
      totals.desertCoal += countDeepBlocksInBand(world, 1, 'coal')
      totals.meadowCrystal += countDeepBlocksInBand(world, 0, 'crystal')
      totals.frozenCrystal += countDeepBlocksInBand(world, 3, 'crystal')
      totals.mushroomCrystal += countDeepBlocksInBand(world, 4, 'crystal')
      totals.meadowRelic += countDeepBlocksInBand(world, 0, 'relic')
      totals.mushroomRelic += countDeepBlocksInBand(world, 4, 'relic')
    }

    expect(totals.redRockIron).toBeGreaterThan(totals.meadowIron)
    expect(totals.desertCoal).toBeGreaterThan(totals.meadowCoal)
    expect(totals.frozenCrystal).toBeGreaterThan(totals.meadowCrystal)
    expect(totals.mushroomCrystal).toBeGreaterThan(totals.meadowCrystal)
    expect(totals.mushroomRelic).toBeGreaterThan(totals.meadowRelic)
  })
})
