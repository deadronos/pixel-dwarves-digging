import { mixRgb, type Rgb } from './colorMath'

/**
 * Shading maths for the terrain texture: how much a block darkens with depth,
 * what air looks like above the surface versus inside a tunnel, and how an
 * air-facing edge is lit.
 *
 * Everything is pure sRGB byte maths so the terrain texture can call it per
 * texel without allocating, and so the palette guard in `palette.test.ts` can
 * check the shaded extremes with exactly the same functions the renderer uses.
 */

/** Texels per cell on each axis. Gives room for 8x8 micro-textures and lit rims. */
export const TERRAIN_TEXELS_PER_CELL = 8

/** Cells below the local surface at which depth shading stops growing. */
export const DEPTH_SATURATION_CELLS = 42

/**
 * Brightness removed at maximum depth.
 *
 * Every solid block is shaded by the same factor at the same depth on
 * purpose: a uniform multiplicative shade keeps the *relative* contrast
 * between blocks (and between a mineral and the rock around it) intact, and
 * `palette.test.ts` checks that the shaded extremes have not been pushed
 * together by more than this factor allows.
 */
export const DEPTH_DARKEN = 0.3

/** Tunnel air darkens a little faster than rock: it reads as an unlit pocket. */
export const TUNNEL_DARKEN = 0.34

/** Lit edge on top of a block that faces air. */
export const EDGE_TOP_LIGHTEN = 0.14

/** Lit edge on the side of a block that faces air. */
export const EDGE_SIDE_LIGHTEN = 0.08

/** Air-facing underside: a soft shadow instead of a highlight. */
export const EDGE_BOTTOM_DARKEN = 0.12

/** Colour of open sky, near the surface and at the top of the map. */
export const SKY_NEAR_COLOR: Rgb = [35, 42, 35]
export const SKY_FAR_COLOR: Rgb = [22, 26, 28]

/** Maximum biome accent tint blended into the sky at the horizon. */
export const SKY_BIOME_TINT = 0.14

/** Colour that distant horizon mountain silhouettes darken toward. */
export const DISTANT_RIDGE_SHADOW: Rgb = [14, 17, 20]

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

/**
 * Deterministic 32-bit integer hash for cell or texel coordinates.
 * Pure and allocation-free so terrain micro-textures stay reproducible.
 */
export function cellHash(x: number, y: number): number {
  let hash = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0
  hash = Math.imul(hash ^ (hash >>> 13), 1274126177)
  return (hash ^ (hash >>> 16)) >>> 0
}

/**
 * Multiplicative brightness for a cell `depthCells` below its column's
 * surface. Uniform across blocks so relative contrast is preserved.
 */
export function depthFactorFor(depthCells: number): number {
  const t = clamp01(depthCells / DEPTH_SATURATION_CELLS)
  return 1 - DEPTH_DARKEN * t
}

/** A solid block colour shaded for its depth. */
export function shadeForDepth(rgb: Rgb, depthCells: number): Rgb {
  const factor = depthFactorFor(depthCells)
  if (factor >= 1) return rgb
  return [
    Math.round(rgb[0] * factor),
    Math.round(rgb[1] * factor),
    Math.round(rgb[2] * factor),
  ]
}

/**
 * Air colour for a cell `heightAboveSurface` rows above its column's surface.
 * 0 is right at the surface, 1 is the top of the map.
 */
export function skyColorFor(
  heightAboveSurface: number,
  skyHeight: number,
): Rgb {
  const t = skyHeight > 0 ? clamp01(heightAboveSurface / skyHeight) : 0
  return mixRgb(SKY_NEAR_COLOR, SKY_FAR_COLOR, t)
}

/**
 * Sky colour tinted subtly toward the column's biome accent near the horizon,
 * fading back into `SKY_FAR_COLOR` higher up so dwarves and buildings retain
 * high contrast.
 */
export function skyColorForBiome(
  heightAboveSurface: number,
  skyHeight: number,
  biomeAccent: Rgb | null,
): Rgb {
  const base = skyColorFor(heightAboveSurface, skyHeight)
  if (!biomeAccent) return base
  const t = skyHeight > 0 ? clamp01(heightAboveSurface / skyHeight) : 0
  const horizonWeight = (1 - t) * (1 - t)
  return mixRgb(base, biomeAccent, SKY_BIOME_TINT * horizonWeight)
}

/**
 * World-space texel elevation of the distant horizon mountain silhouette at
 * global texel column `texelX`. Returns -1 for shallow test worlds so tiny
 * maps keep a pure sky gradient.
 */
export function distantRidgeTexelY(
  texelX: number,
  worldHeightCells: number,
): number {
  if (worldHeightCells < 16) return -1
  const size = TERRAIN_TEXELS_PER_CELL
  const base = worldHeightCells * 0.72 * size
  const ridge =
    Math.sin(texelX * 0.018) * (3.2 * size) +
    Math.cos(texelX * 0.043 + 1.1) * (1.8 * size) +
    Math.sin(texelX * 0.11 + 0.4) * (0.7 * size)
  return Math.round(base + ridge)
}

/** Air inside a tunnel, darkened with the depth of the pocket. */
export function tunnelAirFor(baseAir: Rgb, depthCells: number): Rgb {
  const t = clamp01(depthCells / DEPTH_SATURATION_CELLS)
  const factor = 1 - TUNNEL_DARKEN * t
  return [
    Math.round(baseAir[0] * factor),
    Math.round(baseAir[1] * factor),
    Math.round(baseAir[2] * factor),
  ]
}

/** Brighten a block edge that faces air. */
export function edgeLit(rgb: Rgb, side: 'top' | 'side'): Rgb {
  return mixRgb(
    rgb,
    [255, 255, 255],
    side === 'top' ? EDGE_TOP_LIGHTEN : EDGE_SIDE_LIGHTEN,
  )
}

/** Shadow under an air-facing underside. */
export function edgeShadowed(rgb: Rgb): Rgb {
  return mixRgb(rgb, [0, 0, 0], EDGE_BOTTOM_DARKEN)
}
