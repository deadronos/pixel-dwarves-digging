import { memo, useMemo } from 'react'
import { BUILDING_COLORS } from '../game/content'
import type {
  BuildingState,
  BuildingType,
  ConstructionOrder,
  World,
} from '../game/types'
import {
  constructionProgressByBuilding,
  type ScaffoldState,
} from './buildingScaffold'
import {
  BUILDING_FILL_STEPS,
  buildingStorageFill,
  collectBuildingConnections,
  quantizeBuildingFill,
} from './buildingSprite'
import { buildingTextureFor, scaffoldTextureFor } from './buildingTexture'

/** Finished buildings draw pixel-art sprites; unfinished ones draw a scaffold. */
function buildingZ(building: BuildingState): number {
  return building.type === 'ladder' ? 0.5 : 0.55
}

const CompletedMesh = memo(function CompletedMesh({
  type,
  width,
  height,
  fillStep,
  connectTop,
  connectBottom,
  connectLeft,
  connectRight,
}: {
  type: BuildingType
  width: number
  height: number
  fillStep: number
  connectTop: boolean
  connectBottom: boolean
  connectLeft: boolean
  connectRight: boolean
}) {
  const texture = useMemo(
    () =>
      buildingTextureFor({
        type,
        widthCells: width,
        heightCells: height,
        fill: fillStep / BUILDING_FILL_STEPS,
        connections: {
          top: connectTop,
          bottom: connectBottom,
          left: connectLeft,
          right: connectRight,
        },
      }),
    [
      type,
      width,
      height,
      fillStep,
      connectTop,
      connectBottom,
      connectLeft,
      connectRight,
    ],
  )

  return (
    <mesh>
      <planeGeometry args={[width, height]} />
      <meshBasicMaterial map={texture} alphaTest={0.5} toneMapped={false} />
    </mesh>
  )
})

/**
 * A planned or under-construction site: a dashed footprint outline (plus a
 * brace hatch once work has started) and a bottom-up fill showing how much of
 * the required material has arrived.
 */
const SiteMesh = memo(function SiteMesh({
  building,
  progress,
}: {
  building: BuildingState
  progress: number
}) {
  const color = BUILDING_COLORS[building.type]
  const state: ScaffoldState =
    building.construction === 'planned' ? 'planned' : 'under-construction'
  const texture = useMemo(
    () => scaffoldTextureFor(building.width, building.height, color, state),
    [building.width, building.height, color, state],
  )

  const inner = 0.94
  const fillHeight = building.height * inner * progress

  return (
    <>
      <mesh>
        <planeGeometry
          args={[building.width * inner, building.height * inner]}
        />
        <meshBasicMaterial map={texture} alphaTest={0.5} toneMapped={false} />
      </mesh>
      {progress > 0 ? (
        <>
          {/* Delivered material, filled up from the floor of the site. */}
          <mesh
            position={[
              0,
              -building.height * inner * 0.5 + fillHeight * 0.5,
              0.01,
            ]}
          >
            <planeGeometry
              args={[building.width * inner * 0.82, Math.max(0.04, fillHeight)]}
            />
            <meshBasicMaterial
              color={color}
              transparent
              opacity={0.42}
              toneMapped={false}
            />
          </mesh>
          {/* Bright lip on top of the fill so the progress edge is readable. */}
          <mesh
            position={[0, -building.height * inner * 0.5 + fillHeight, 0.02]}
          >
            <planeGeometry args={[building.width * inner * 0.82, 0.06]} />
            <meshBasicMaterial color="#f1e7c8" toneMapped={false} />
          </mesh>
        </>
      ) : null}
      {state === 'planned' ? (
        // A planned site gets a faint interior so the footprint is visible
        // against dark terrain without looking like a finished building.
        <mesh position={[0, 0, -0.01]}>
          <planeGeometry
            args={[building.width * inner, building.height * inner]}
          />
          <meshBasicMaterial color={color} transparent opacity={0.1} />
        </mesh>
      ) : null}
    </>
  )
})

const BuildingMesh = memo(function BuildingMesh({
  building,
  progress,
  connectTop,
  connectBottom,
  connectLeft,
  connectRight,
}: {
  building: BuildingState
  progress: number
  connectTop: boolean
  connectBottom: boolean
  connectLeft: boolean
  connectRight: boolean
}) {
  const fillStep =
    building.construction === 'completed'
      ? quantizeBuildingFill(buildingStorageFill(building))
      : 0

  return (
    <group
      position={[
        building.position.x + building.width / 2,
        building.position.y + building.height / 2,
        buildingZ(building),
      ]}
    >
      {building.construction === 'completed' ? (
        <CompletedMesh
          type={building.type}
          width={building.width}
          height={building.height}
          fillStep={fillStep}
          connectTop={connectTop}
          connectBottom={connectBottom}
          connectLeft={connectLeft}
          connectRight={connectRight}
        />
      ) : (
        <SiteMesh building={building} progress={progress} />
      )}
    </group>
  )
})

const BuildingLayer = memo(function BuildingLayer({
  world,
  constructionOrders = [],
}: {
  world: World
  constructionOrders?: ConstructionOrder[]
}) {
  const progressByBuilding = useMemo(
    () => constructionProgressByBuilding(constructionOrders),
    [constructionOrders],
  )
  const connectionsByBuilding = useMemo(
    () => collectBuildingConnections(world.buildings),
    [world.buildings],
  )

  return (
    <group>
      {world.buildings.map((building) => {
        const connections = connectionsByBuilding.get(building.id)
        return (
          <BuildingMesh
            key={building.id}
            building={building}
            progress={progressByBuilding.get(building.id) ?? 0}
            connectTop={Boolean(connections?.top)}
            connectBottom={Boolean(connections?.bottom)}
            connectLeft={Boolean(connections?.left)}
            connectRight={Boolean(connections?.right)}
          />
        )
      })}
    </group>
  )
})

export default BuildingLayer
