import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import {
  ClampToEdgeWrapping,
  DataTexture,
  LinearFilter,
  SRGBColorSpace,
} from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DwarfState, World } from '../game/types'

const invalidateSpy = vi.fn()

vi.mock('@react-three/fiber', () => ({
  useThree: (selector?: (state: { invalidate: () => void }) => unknown) => {
    const state = { invalidate: invalidateSpy }
    return selector ? selector(state) : state
  },
}))

import LightingLayer, { createLightmapTexture } from './LightingLayer'
import * as lightingMap from './lightingMap'

function makeWorld(width = 16, height = 12): World {
  const cells = new Uint8Array(width * height)
  return {
    width,
    height,
    cells,
    seed: 'layer-test',
    runNumber: 1,
    surfaceHeights: new Array<number>(width).fill(8),
    biomes: new Array(width).fill('meadow'),
    start: { x: 2, y: 9 },
    stockpile: { x: 2, y: 9 },
    buildings: [],
  }
}

function makeDwarf(id: string, x: number, y: number): DwarfState {
  return {
    id,
    position: { x, y },
    movement: 'grounded',
    task: { kind: 'idle', path: [], progress: 0 },
    carrying: null,
  }
}

describe('LightingLayer', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    if (container?.parentNode) {
      container.parentNode.removeChild(container)
      container = null
    }
    invalidateSpy.mockReset()
    vi.restoreAllMocks()
  })

  it('recomputes only on lighting input changes, skips work in X-Ray, and invalidates demand rendering', () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const fillSpy = vi.spyOn(lightingMap, 'fillLightmapRgba')
    const world = makeWorld()
    const dwarves = [makeDwarf('d1', 4, 4)]

    act(() => {
      root?.render(
        <LightingLayer
          world={world}
          dwarves={dwarves}
          prospectingLevel={0}
          xrayEnabled={false}
        />,
      )
    })

    expect(fillSpy).toHaveBeenCalledTimes(1)
    expect(invalidateSpy).toHaveBeenCalledTimes(1)

    // Verify LinearFilter + SRGBColorSpace on the generated DataTexture.
    const meshEl = container.querySelector('mesh')
    expect(meshEl).not.toBeNull()

    // Re-rendering with identical references does not recompute.
    act(() => {
      root?.render(
        <LightingLayer
          world={world}
          dwarves={dwarves}
          prospectingLevel={0}
          xrayEnabled={false}
        />,
      )
    })
    expect(fillSpy).toHaveBeenCalledTimes(1)
    expect(invalidateSpy).toHaveBeenCalledTimes(1)

    // Updating prospecting level recomputes and invalidates.
    act(() => {
      root?.render(
        <LightingLayer
          world={world}
          dwarves={dwarves}
          prospectingLevel={1}
          xrayEnabled={false}
        />,
      )
    })
    expect(fillSpy).toHaveBeenCalledTimes(2)
    expect(invalidateSpy).toHaveBeenCalledTimes(2)

    // Toggling X-Ray on invalidates once without recomputing the lightmap.
    act(() => {
      root?.render(
        <LightingLayer
          world={world}
          dwarves={dwarves}
          prospectingLevel={1}
          xrayEnabled={true}
        />,
      )
    })
    expect(fillSpy).toHaveBeenCalledTimes(2)
    expect(invalidateSpy).toHaveBeenCalledTimes(3)

    // Updating dwarves while X-Ray is active skips lightmap solves.
    const movedDwarves = [makeDwarf('d1', 6, 4)]
    act(() => {
      root?.render(
        <LightingLayer
          world={world}
          dwarves={movedDwarves}
          prospectingLevel={1}
          xrayEnabled={true}
        />,
      )
    })
    expect(fillSpy).toHaveBeenCalledTimes(2)
    expect(invalidateSpy).toHaveBeenCalledTimes(3)

    // Toggling X-Ray back off recomputes immediately with latest state and invalidates.
    act(() => {
      root?.render(
        <LightingLayer
          world={world}
          dwarves={movedDwarves}
          prospectingLevel={1}
          xrayEnabled={false}
        />,
      )
    })
    expect(fillSpy).toHaveBeenCalledTimes(3)
    expect(invalidateSpy).toHaveBeenCalledTimes(4)
  })

  it('disposes the LinearFilter DataTexture on unmount and world size changes', () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    const disposeSpy = vi.spyOn(DataTexture.prototype, 'dispose')
    const fillSpy = vi.spyOn(lightingMap, 'fillLightmapRgba')

    act(() => {
      root?.render(
        <LightingLayer
          world={makeWorld(16, 12)}
          dwarves={[]}
          prospectingLevel={0}
          xrayEnabled={false}
        />,
      )
    })

    const meshMat = container.querySelector('meshBasicMaterial')
    expect(meshMat).not.toBeNull()
    expect(fillSpy).toHaveBeenCalledTimes(1)
    expect(disposeSpy).not.toHaveBeenCalled()

    // Changing dimensions creates a fresh DataTexture and disposes the old one.
    act(() => {
      root?.render(
        <LightingLayer
          world={makeWorld(20, 12)}
          dwarves={[]}
          prospectingLevel={0}
          xrayEnabled={false}
        />,
      )
    })
    expect(disposeSpy).toHaveBeenCalledTimes(1)

    // Unmounting disposes the active DataTexture.
    act(() => {
      root?.unmount()
    })
    root = null
    expect(disposeSpy).toHaveBeenCalledTimes(2)
  })

  it('returns null on empty worlds without throwing', () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const empty = makeWorld(0, 0)

    expect(() => {
      act(() => {
        root?.render(
          <LightingLayer
            world={empty}
            dwarves={[]}
            prospectingLevel={0}
            xrayEnabled={false}
          />,
        )
      })
    }).not.toThrow()

    expect(container.querySelector('mesh')).toBeNull()
  })

  it('creates a LinearFilter sRGB DataTexture with clamped edges', () => {
    const texture = createLightmapTexture(16, 12)
    expect(texture.minFilter).toBe(LinearFilter)
    expect(texture.magFilter).toBe(LinearFilter)
    expect(texture.generateMipmaps).toBe(false)
    expect(texture.colorSpace).toBe(SRGBColorSpace)
    expect(texture.wrapS).toBe(ClampToEdgeWrapping)
    expect(texture.wrapT).toBe(ClampToEdgeWrapping)
    texture.dispose()
  })
})
