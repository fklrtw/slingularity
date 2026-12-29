import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Euler,
  type InstancedMesh,
  type LineSegments,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { APP_SUN_POS } from '../app.config';
import { computeCometArcFade } from '../hooks/use-orbit-lines-effects';
import {
  type OrbitalDebrisPool,
  predictOrbitalDebrisTrajectory,
} from '../physics/orbital-debris-physics';
import { useGameStore } from '../store';
import {
  ORBITAL_DEBRIS_ARC_DASH_SIZE,
  ORBITAL_DEBRIS_ARC_GAP_SIZE,
  ORBITAL_DEBRIS_ARC_OPACITY,
  ORBITAL_DEBRIS_ARC_PREDICTION_DURATION_SECONDS,
  ORBITAL_DEBRIS_ARC_SEGMENTS,
  ORBITAL_DEBRIS_MAX_COUNT,
} from './orbital-debris.config';
import {
  ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT,
  SHARED_ORBITAL_DEBRIS_GEOMETRIES,
} from './orbital-debris-geometries';
import type { SystemRefData } from './solar-system';

// buffer strides matching OrbitLines merged dashed LineSegments layout
const POSITION_STRIDE = 3;
const COLOR_STRIDE = 4;

// static scratchpads hoisted to module scope to eliminate per-frame allocations
const scratchMatrix = new Matrix4();
const scratchPosition = new Vector3();
const scratchQuaternion = new Quaternion();
const scratchEuler = new Euler();
const scratchScale = new Vector3();
const scratchColor = new Color();
const scratchArcPointsXY = new Float32Array((ORBITAL_DEBRIS_ARC_SEGMENTS + 1) * 2);
const scratchVariantCounts = new Int32Array(ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT);
const VARIANT_INDICES = Array.from(
  { length: ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT },
  (_, variantIndex) => variantIndex,
);

/**
 * Pre-allocated typed-array buffers for the merged orbital debris trajectory arcs
 */
export interface OrbitalDebrisArcBuffers {
  /** packed XYZ line-segment vertex positions relative to the Sun */
  positions: Float32Array;
  /** packed RGBA vertex colors with smoothstep head and tip fading */
  colors: Float32Array;
  /** cumulative arc-length distances for dashed line rendering */
  lineDistances: Float32Array;
}

/**
 * Allocates reusable typed-array buffers for all debris chunk trajectory arcs
 * @param maxChunkCount - maximum concurrent orbiting debris chunks
 * @param segmentsPerChunk - number of line segments predicted per chunk
 */
export function createOrbitalDebrisArcBuffers(
  maxChunkCount: number = ORBITAL_DEBRIS_MAX_COUNT,
  segmentsPerChunk: number = ORBITAL_DEBRIS_ARC_SEGMENTS,
): OrbitalDebrisArcBuffers {
  const totalVertexCount = maxChunkCount * segmentsPerChunk * 2;
  return {
    positions: new Float32Array(totalVertexCount * POSITION_STRIDE),
    colors: new Float32Array(totalVertexCount * COLOR_STRIDE),
    lineDistances: new Float32Array(totalVertexCount),
  };
}

/**
 * Writes predicted dashed trajectory arcs for all active orbital debris chunks in place
 *
 * Uses zero-allocation Newtonian prediction and collapses unused segments past early impacts.
 * @param pool - active orbital debris pool
 * @param allBodies - full celestial body array for Sun and planet gravity
 * @param annihilatedPlanets - set of already Annihilated body indices
 * @param arcBuffers - pre-allocated destination buffers mutated in place
 * @param segmentsPerChunk - maximum segments predicted per chunk
 * @param durationSeconds - forward prediction duration in physics seconds
 */
export function populateOrbitalDebrisArcBuffers(
  pool: OrbitalDebrisPool,
  allBodies: SystemRefData['planets'],
  annihilatedPlanets: Set<number>,
  arcBuffers: OrbitalDebrisArcBuffers,
  segmentsPerChunk: number = ORBITAL_DEBRIS_ARC_SEGMENTS,
  durationSeconds: number = ORBITAL_DEBRIS_ARC_PREDICTION_DURATION_SECONDS,
): number {
  const { positions, colors, lineDistances } = arcBuffers;
  let writeVertexCount = 0;

  for (let chunkIndex = 0; chunkIndex < pool.activeCount; chunkIndex++) {
    const validSegments = predictOrbitalDebrisTrajectory(
      pool,
      chunkIndex,
      allBodies,
      annihilatedPlanets,
      segmentsPerChunk,
      durationSeconds,
      scratchArcPointsXY,
    );

    if (validSegments <= 0) {
      continue;
    }

    const colorOffset = chunkIndex * 3;
    const redChannel = pool.colors[colorOffset];
    const greenChannel = pool.colors[colorOffset + 1];
    const blueChannel = pool.colors[colorOffset + 2];
    let cumulativeDistance = 0;

    for (let segmentIndex = 0; segmentIndex < validSegments; segmentIndex++) {
      const startPointOffset = segmentIndex * 2;
      const endPointOffset = (segmentIndex + 1) * 2;
      const previousX = scratchArcPointsXY[startPointOffset];
      const previousY = scratchArcPointsXY[startPointOffset + 1];
      const currentX = scratchArcPointsXY[endPointOffset];
      const currentY = scratchArcPointsXY[endPointOffset + 1];

      const deltaX = currentX - previousX;
      const deltaY = currentY - previousY;
      const nextCumulativeDistance =
        cumulativeDistance + Math.sqrt(deltaX * deltaX + deltaY * deltaY);

      const startAlpha = computeCometArcFade(segmentIndex / segmentsPerChunk);
      const endAlpha = computeCometArcFade((segmentIndex + 1) / segmentsPerChunk);

      const startPositionOffset = writeVertexCount * POSITION_STRIDE;
      const startColorOffset = writeVertexCount * COLOR_STRIDE;
      positions[startPositionOffset] = previousX;
      positions[startPositionOffset + 1] = previousY;
      positions[startPositionOffset + 2] = 0;
      colors[startColorOffset] = redChannel;
      colors[startColorOffset + 1] = greenChannel;
      colors[startColorOffset + 2] = blueChannel;
      colors[startColorOffset + 3] = startAlpha;
      lineDistances[writeVertexCount] = cumulativeDistance;
      writeVertexCount++;

      const endPositionOffset = writeVertexCount * POSITION_STRIDE;
      const endColorOffset = writeVertexCount * COLOR_STRIDE;
      positions[endPositionOffset] = currentX;
      positions[endPositionOffset + 1] = currentY;
      positions[endPositionOffset + 2] = 0;
      colors[endColorOffset] = redChannel;
      colors[endColorOffset + 1] = greenChannel;
      colors[endColorOffset + 2] = blueChannel;
      colors[endColorOffset + 3] = endAlpha;
      lineDistances[writeVertexCount] = nextCumulativeDistance;
      writeVertexCount++;

      cumulativeDistance = nextCumulativeDistance;
    }
  }

  return writeVertexCount;
}

interface OrbitalDebrisProps {
  /** Shared solar system ref holding the pre-allocated orbitalDebris pool */
  systemRef: React.RefObject<SystemRefData>;
}

/**
 * Renders persistent orbiting debris chunks and their faint predicted trajectory arcs
 *
 * Uses three compacted InstancedMesh pools (craggy convex rock, cratered concave chunk, and
 * notched crescent shard) with Sun-lit flat shading and baked crevice vertex AO, plus a single
 * pre-allocated dashed LineSegments buffer refreshed at ~15 Hz. All meshes stay mounted for
 * upfront shader compilation and early-out when no debris chunks are active.
 * @param props - component props containing the shared systemRef
 */
export function OrbitalDebris({ systemRef }: OrbitalDebrisProps) {
  const resetCounter = useGameStore((state) => state.resetCounter);
  const level = useGameStore((state) => state.level);
  const shaderQuality = useGameStore((state) => state.settings.shaders);

  const chunkMeshRefs = useRef<(InstancedMesh | null)[]>([]);
  const arcLinesRef = useRef<LineSegments | null>(null);
  const wasActiveRef = useRef(false);
  // phase 2 staggers ~15 Hz debris arc updates from orbit lines (phase 1) and culling
  const frameCounterRef = useRef(2);

  // share one rocky material across all three shape variant pools (respecting shader setting)
  const debrisMaterial = useMemo(() => {
    if (shaderQuality === 'off') {
      return new MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        toneMapped: false,
      });
    }
    return new MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      flatShading: true,
      roughness: 0.9,
      metalness: 0.12,
      emissive: new Color('#141820'),
      emissiveIntensity: 0.25,
    });
  }, [shaderQuality]);

  useEffect(() => {
    return () => {
      debrisMaterial.dispose();
    };
  }, [debrisMaterial]);

  const arcBuffers = useMemo(
    () => createOrbitalDebrisArcBuffers(ORBITAL_DEBRIS_MAX_COUNT, ORBITAL_DEBRIS_ARC_SEGMENTS),
    [],
  );

  const arcGeometry = useMemo(() => {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(arcBuffers.positions, POSITION_STRIDE));
    geometry.setAttribute('color', new BufferAttribute(arcBuffers.colors, COLOR_STRIDE));
    geometry.setAttribute('lineDistance', new BufferAttribute(arcBuffers.lineDistances, 1));
    geometry.setDrawRange(0, 0);
    return geometry;
  }, [arcBuffers]);

  // dispose merged arc geometry when component unmounts
  useEffect(() => {
    return () => {
      arcGeometry.dispose();
    };
  }, [arcGeometry]);

  // hide all variant meshes and arc lines cleanly on level transitions and restarts
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally reset visibility on level or resetCounter changes
  useEffect(() => {
    wasActiveRef.current = false;
    frameCounterRef.current = 2;
    for (let variantIndex = 0; variantIndex < ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT; variantIndex++) {
      const variantMesh = chunkMeshRefs.current[variantIndex];
      if (variantMesh) {
        variantMesh.count = 0;
        variantMesh.visible = false;
      }
    }
    if (arcLinesRef.current) {
      arcLinesRef.current.visible = false;
    }
    arcGeometry.setDrawRange(0, 0);
  }, [resetCounter, level, arcGeometry]);

  useFrame(() => {
    const gameStoreState = useGameStore.getState();
    if (
      gameStoreState.settingsMenuOpen ||
      gameStoreState.privacyMenuOpen ||
      gameStoreState.creditsMenuOpen ||
      gameStoreState.isLoadingLevel
    ) {
      return;
    }

    const systemData = systemRef.current;
    const pool = systemData?.orbitalDebris;
    const variantMeshes = chunkMeshRefs.current;
    const arcLines = arcLinesRef.current;

    // idle early-out avoids all GPU uploads when no orbiting debris chunks exist
    if (!pool || pool.activeCount === 0) {
      if (wasActiveRef.current) {
        for (
          let variantIndex = 0;
          variantIndex < ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT;
          variantIndex++
        ) {
          const variantMesh = variantMeshes[variantIndex];
          if (variantMesh) {
            variantMesh.count = 0;
            variantMesh.visible = false;
          }
        }
        if (arcLines) {
          arcLines.visible = false;
        }
        arcGeometry.setDrawRange(0, 0);
        wasActiveRef.current = false;
      }
      return;
    }

    const interpolationAlpha = systemData.physicsAlpha ?? 1;
    const activeCount = pool.activeCount;
    scratchVariantCounts.fill(0);

    // compact each active chunk into its matching convex/concave InstancedMesh pool
    for (let chunkIndex = 0; chunkIndex < activeCount; chunkIndex++) {
      const rawVariant = pool.shapeVariants[chunkIndex];
      const variantIndex = rawVariant < ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT ? rawVariant : 0;
      const variantMesh = variantMeshes[variantIndex];
      if (!variantMesh) {
        continue;
      }

      const slotIndex = scratchVariantCounts[variantIndex];
      scratchVariantCounts[variantIndex] = slotIndex + 1;

      const twoOffset = chunkIndex * 2;
      const threeOffset = chunkIndex * 3;
      const previousX = pool.previousPositions[twoOffset];
      const previousY = pool.previousPositions[twoOffset + 1];
      const currentX = pool.positions[twoOffset];
      const currentY = pool.positions[twoOffset + 1];

      const interpolatedX = previousX + (currentX - previousX) * interpolationAlpha;
      const interpolatedY = previousY + (currentY - previousY) * interpolationAlpha;
      const chunkRadius = pool.radii[chunkIndex];

      scratchPosition.set(interpolatedX, interpolatedY, 0);
      scratchEuler.set(
        pool.rotations[threeOffset],
        pool.rotations[threeOffset + 1],
        pool.rotations[threeOffset + 2],
      );
      scratchQuaternion.setFromEuler(scratchEuler);
      scratchScale.set(
        chunkRadius * pool.scaleFactors[threeOffset],
        chunkRadius * pool.scaleFactors[threeOffset + 1],
        chunkRadius * pool.scaleFactors[threeOffset + 2],
      );
      scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale);
      variantMesh.setMatrixAt(slotIndex, scratchMatrix);

      scratchColor.setRGB(
        pool.colors[threeOffset],
        pool.colors[threeOffset + 1],
        pool.colors[threeOffset + 2],
      );
      variantMesh.setColorAt(slotIndex, scratchColor);
    }

    for (let variantIndex = 0; variantIndex < ORBITAL_DEBRIS_SHAPE_VARIANT_COUNT; variantIndex++) {
      const variantMesh = variantMeshes[variantIndex];
      if (!variantMesh) {
        continue;
      }
      const variantCount = scratchVariantCounts[variantIndex];
      if (variantCount > 0) {
        variantMesh.count = variantCount;
        variantMesh.instanceMatrix.needsUpdate = true;
        if (variantMesh.instanceColor) {
          variantMesh.instanceColor.needsUpdate = true;
        }
        variantMesh.visible = true;
      } else if (variantMesh.visible || variantMesh.count !== 0) {
        variantMesh.count = 0;
        variantMesh.visible = false;
      }
    }

    // refresh predicted trajectory arcs immediately on first active frame, then at ~15 Hz
    frameCounterRef.current++;
    const becameActive = !wasActiveRef.current;
    if (becameActive || frameCounterRef.current % 4 === 0) {
      const activeVertexCount = populateOrbitalDebrisArcBuffers(
        pool,
        systemData.planets,
        gameStoreState.annihilatedPlanets,
        arcBuffers,
        ORBITAL_DEBRIS_ARC_SEGMENTS,
        ORBITAL_DEBRIS_ARC_PREDICTION_DURATION_SECONDS,
      );
      arcGeometry.setDrawRange(0, activeVertexCount);

      const positionAttribute = arcGeometry.getAttribute('position');
      if (positionAttribute) {
        positionAttribute.needsUpdate = true;
      }
      const colorAttribute = arcGeometry.getAttribute('color');
      if (colorAttribute) {
        colorAttribute.needsUpdate = true;
      }
      const lineDistanceAttribute = arcGeometry.getAttribute('lineDistance');
      if (lineDistanceAttribute) {
        lineDistanceAttribute.needsUpdate = true;
      }

      if (arcLines) {
        arcLines.visible = activeVertexCount > 0;
      }
    }

    wasActiveRef.current = true;
  });

  return (
    <group>
      {VARIANT_INDICES.map((variantIndex) => (
        <instancedMesh
          key={variantIndex}
          ref={(element) => {
            chunkMeshRefs.current[variantIndex] = element;
          }}
          name={`orbital-debris-chunks-${variantIndex}`}
          args={[
            SHARED_ORBITAL_DEBRIS_GEOMETRIES[variantIndex],
            debrisMaterial,
            ORBITAL_DEBRIS_MAX_COUNT,
          ]}
          frustumCulled={false}
          visible={false}
          renderOrder={4}
        />
      ))}
      <lineSegments
        ref={arcLinesRef}
        name="orbital-debris-arcs"
        position={APP_SUN_POS}
        geometry={arcGeometry}
        frustumCulled={false}
        matrixAutoUpdate={false}
        visible={false}
      >
        <lineDashedMaterial
          vertexColors
          transparent
          opacity={ORBITAL_DEBRIS_ARC_OPACITY}
          dashSize={ORBITAL_DEBRIS_ARC_DASH_SIZE}
          gapSize={ORBITAL_DEBRIS_ARC_GAP_SIZE}
          depthWrite={false}
        />
      </lineSegments>
    </group>
  );
}
