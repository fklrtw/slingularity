import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  type Mesh,
  type Object3D,
  Vector3,
} from 'three';
import { useGameStore } from '../store';
import {
  SPACESHIP_BOOST_TRAIL_ALPHA_BOOST,
  SPACESHIP_BOOST_TRAIL_CORE_BLEND,
  SPACESHIP_BOOST_TRAIL_WIDTH_BOOST,
} from './spaceship.config';

/**
 * Properties for the SpaceshipTrail component
 */
export interface SpaceshipTrailProps {
  /** Reference to the followed Spaceship object whose position feeds the ribbon */
  targetRef: React.RefObject<Object3D | null>;
  /** Color value used for trail vertex tinting */
  color: string | Color;
  /** Base width of the ribbon trail in game units */
  width: number;
  /** Maximum number of spine samples kept in the ring buffer */
  length: number;
  /** Level reset counter used to clear stale trail vertices immediately */
  resetCounter: number;
  /** Optional normalized (0-1) boost intensity ref widening and brightening newly stamped samples */
  boostIntensityRef?: React.RefObject<number>;
}

/** minimum squared travel distance before recording a new spine sample */
const TRAIL_MIN_SAMPLE_DISTANCE_SQUARED = 0.0025;
/** squared jump distance above which the trail resets instead of stretching across the map */
const TRAIL_TELEPORT_RESET_DISTANCE_SQUARED = 2500;
/** peak vertex opacity at the head of the trail */
const TRAIL_PEAK_OPACITY = 0.9;
/** gap behind the Spaceship center along its local -Y tail axis so the trail clears the model */
const TRAIL_HEAD_GAP_UNITS = 3.0;
/** Z offset placing the trail ribbon slightly behind the Spaceship mesh */
const TRAIL_Z_OFFSET = -0.4;
/** half-width multiplier producing a sleek ribbon that does not cover the Spaceship model */
const TRAIL_HALF_WIDTH_FACTOR = 0.16;

/** static scratchpad vector hoisted to module scope to avoid per-frame allocations */
const scratchTailSamplePosition = new Vector3();

/**
 * Zero-allocation ring-buffer ribbon trail for the Spaceship
 *
 * Replaces `@react-three/drei`'s `<Trail>` (`MeshLineGeometry`) so updating the trail
 * never allocates arrays or recomputes bounding volumes on the CPU.
 * @param props - Target object ref, visual styling, buffer length, and reset counter
 */
export function SpaceshipTrail({
  targetRef,
  color,
  width,
  length,
  resetCounter,
  boostIntensityRef,
}: SpaceshipTrailProps) {
  const meshRef = useRef<Mesh>(null);
  const headIndexRef = useRef(0);
  const activePointCountRef = useRef(0);
  const lastResetCounterRef = useRef(resetCounter);

  const safeLength = Math.max(2, Math.floor(length));

  // pre-allocate spine coordinate buffers and GPU ribbon geometry once per buffer length
  const trailBuffers = useMemo(() => {
    const spinePositionsX = new Float32Array(safeLength);
    const spinePositionsY = new Float32Array(safeLength);
    const spinePositionsZ = new Float32Array(safeLength);
    const spineBoostIntensities = new Float32Array(safeLength);

    const vertexCount = safeLength * 2;
    const positionArray = new Float32Array(vertexCount * 3);
    const colorArray = new Float32Array(vertexCount * 4);
    const indexArray = new Uint16Array((safeLength - 1) * 6);

    for (let segmentIndex = 0; segmentIndex < safeLength - 1; segmentIndex++) {
      const baseVertex = segmentIndex * 2;
      const baseIndex = segmentIndex * 6;
      indexArray[baseIndex] = baseVertex;
      indexArray[baseIndex + 1] = baseVertex + 1;
      indexArray[baseIndex + 2] = baseVertex + 2;
      indexArray[baseIndex + 3] = baseVertex + 1;
      indexArray[baseIndex + 4] = baseVertex + 3;
      indexArray[baseIndex + 5] = baseVertex + 2;
    }

    const positionAttribute = new BufferAttribute(positionArray, 3);
    positionAttribute.setUsage(DynamicDrawUsage);
    const colorAttribute = new BufferAttribute(colorArray, 4);
    colorAttribute.setUsage(DynamicDrawUsage);

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', positionAttribute);
    geometry.setAttribute('color', colorAttribute);
    geometry.setIndex(new BufferAttribute(indexArray, 1));
    geometry.setDrawRange(0, 0);

    return {
      spinePositionsX,
      spinePositionsY,
      spinePositionsZ,
      spineBoostIntensities,
      positionArray,
      colorArray,
      positionAttribute,
      colorAttribute,
      geometry,
    };
  }, [safeLength]);

  const parsedColor = useMemo(() => (color instanceof Color ? color : new Color(color)), [color]);

  // dispose pre-allocated GPU buffers when unmounted or resized
  useEffect(() => {
    return () => {
      trailBuffers.geometry.dispose();
    };
  }, [trailBuffers]);

  // keep the trail on layer 1 to match background and effect camera layer configuration
  useEffect(() => {
    if (meshRef.current?.layers) {
      meshRef.current.layers.set(1);
    }
  }, []);

  useFrame(() => {
    const state = useGameStore.getState();
    if (
      state.isLoadingLevel ||
      state.settingsMenuOpen ||
      state.privacyMenuOpen ||
      state.creditsMenuOpen
    ) {
      return;
    }

    const {
      spinePositionsX,
      spinePositionsY,
      spinePositionsZ,
      spineBoostIntensities,
      positionArray,
      colorArray,
      positionAttribute,
      colorAttribute,
      geometry,
    } = trailBuffers;

    // reset ring buffer on level change or when the Spaceship is hidden
    const target = targetRef.current;
    if (lastResetCounterRef.current !== resetCounter || !target || !target.visible) {
      lastResetCounterRef.current = resetCounter;
      activePointCountRef.current = 0;
      headIndexRef.current = 0;
      geometry.setDrawRange(0, 0);
      return;
    }

    scratchTailSamplePosition
      .set(0, -TRAIL_HEAD_GAP_UNITS, TRAIL_Z_OFFSET)
      .applyQuaternion(target.quaternion)
      .add(target.position);
    const targetX = scratchTailSamplePosition.x;
    const targetY = scratchTailSamplePosition.y;
    const targetZ = scratchTailSamplePosition.z;

    let activePointCount = activePointCountRef.current;
    let headIndex = headIndexRef.current;

    const currentBoostIntensity = boostIntensityRef?.current ?? 0;

    if (activePointCount > 0) {
      const previousX = spinePositionsX[headIndex];
      const previousY = spinePositionsY[headIndex];
      const previousZ = spinePositionsZ[headIndex];
      const deltaX = targetX - previousX;
      const deltaY = targetY - previousY;
      const deltaZ = targetZ - previousZ;
      const distanceSquared = deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ;

      if (distanceSquared > TRAIL_TELEPORT_RESET_DISTANCE_SQUARED) {
        activePointCount = 0;
        headIndex = 0;
      } else if (distanceSquared >= TRAIL_MIN_SAMPLE_DISTANCE_SQUARED) {
        headIndex = (headIndex + 1) % safeLength;
        spinePositionsX[headIndex] = targetX;
        spinePositionsY[headIndex] = targetY;
        spinePositionsZ[headIndex] = targetZ;
        spineBoostIntensities[headIndex] = currentBoostIntensity;
        if (activePointCount < safeLength) {
          activePointCount++;
        }
      }
    }

    if (activePointCount === 0) {
      spinePositionsX[0] = targetX;
      spinePositionsY[0] = targetY;
      spinePositionsZ[0] = targetZ;
      spineBoostIntensities[0] = currentBoostIntensity;
      headIndex = 0;
      activePointCount = 1;
    }

    activePointCountRef.current = activePointCount;
    headIndexRef.current = headIndex;

    if (activePointCount < 2) {
      geometry.setDrawRange(0, 0);
      return;
    }

    const red = parsedColor.r;
    const green = parsedColor.g;
    const blue = parsedColor.b;
    const maxAgeIndex = activePointCount - 1;
    const startRingIndex = (headIndex - maxAgeIndex + safeLength) % safeLength;

    let lastNormalX = 0;
    let lastNormalY = 1;

    // write ribbon vertices from tail (age 0) to head (age maxAgeIndex) with zero allocations
    for (let ageIndex = 0; ageIndex < activePointCount; ageIndex++) {
      const currentRingIndex = (startRingIndex + ageIndex) % safeLength;
      const currentX = spinePositionsX[currentRingIndex];
      const currentY = spinePositionsY[currentRingIndex];
      const currentZ = spinePositionsZ[currentRingIndex];

      let tangentX = 0;
      let tangentY = 0;
      if (ageIndex < maxAgeIndex) {
        const nextRingIndex = (currentRingIndex + 1) % safeLength;
        tangentX = spinePositionsX[nextRingIndex] - currentX;
        tangentY = spinePositionsY[nextRingIndex] - currentY;
      } else {
        const previousRingIndex = (currentRingIndex - 1 + safeLength) % safeLength;
        tangentX = currentX - spinePositionsX[previousRingIndex];
        tangentY = currentY - spinePositionsY[previousRingIndex];
      }

      const tangentLengthSquared = tangentX * tangentX + tangentY * tangentY;
      if (tangentLengthSquared > 1e-8) {
        const inverseLength = 1 / Math.sqrt(tangentLengthSquared);
        lastNormalX = -tangentY * inverseLength;
        lastNormalY = tangentX * inverseLength;
      }

      const progress = ageIndex / maxAgeIndex;
      const sampleBoost = spineBoostIntensities[currentRingIndex];
      const halfWidth =
        width *
        TRAIL_HALF_WIDTH_FACTOR *
        progress *
        (1.0 + sampleBoost * SPACESHIP_BOOST_TRAIL_WIDTH_BOOST);
      const boostBlend = sampleBoost * SPACESHIP_BOOST_TRAIL_CORE_BLEND;
      const vertexRed = red + (1.0 - red) * boostBlend;
      const vertexGreen = green + (1.0 - green) * boostBlend;
      const vertexBlue = blue + (1.0 - blue) * boostBlend;
      const alpha = Math.min(
        1.0,
        TRAIL_PEAK_OPACITY *
          Math.sqrt(progress) *
          (1.0 + sampleBoost * SPACESHIP_BOOST_TRAIL_ALPHA_BOOST),
      );

      const offsetX = lastNormalX * halfWidth;
      const offsetY = lastNormalY * halfWidth;

      const positionBase = ageIndex * 6;
      positionArray[positionBase] = currentX + offsetX;
      positionArray[positionBase + 1] = currentY + offsetY;
      positionArray[positionBase + 2] = currentZ;
      positionArray[positionBase + 3] = currentX - offsetX;
      positionArray[positionBase + 4] = currentY - offsetY;
      positionArray[positionBase + 5] = currentZ;

      const colorBase = ageIndex * 8;
      colorArray[colorBase] = vertexRed;
      colorArray[colorBase + 1] = vertexGreen;
      colorArray[colorBase + 2] = vertexBlue;
      colorArray[colorBase + 3] = alpha;
      colorArray[colorBase + 4] = vertexRed;
      colorArray[colorBase + 5] = vertexGreen;
      colorArray[colorBase + 6] = vertexBlue;
      colorArray[colorBase + 7] = alpha;
    }

    positionAttribute.needsUpdate = true;
    colorAttribute.needsUpdate = true;
    geometry.setDrawRange(0, maxAgeIndex * 6);
  });

  return (
    <mesh
      ref={meshRef}
      geometry={trailBuffers.geometry}
      frustumCulled={false}
      matrixAutoUpdate={false}
    >
      <meshBasicMaterial
        vertexColors
        transparent
        depthWrite={false}
        side={DoubleSide}
        blending={AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  );
}
