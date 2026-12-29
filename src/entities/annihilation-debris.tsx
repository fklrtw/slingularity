import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import {
  AdditiveBlending,
  Color,
  Euler,
  type InstancedMesh,
  Matrix4,
  NormalBlending,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three';
import { APP_SUN_POS } from '../app.config';
import { useGameStore } from '../store';
import {
  ANNIHILATION_DEBRIS_BURST_COUNTS,
  ANNIHILATION_DEBRIS_CHUNK_LIFETIME_MAX,
  ANNIHILATION_DEBRIS_CHUNK_LIFETIME_MIN,
  ANNIHILATION_DEBRIS_CHUNK_POOL_SIZE,
  ANNIHILATION_DEBRIS_CHUNK_SCALE_MAX,
  ANNIHILATION_DEBRIS_CHUNK_SCALE_MIN,
  ANNIHILATION_DEBRIS_CHUNK_SPEED_MAX,
  ANNIHILATION_DEBRIS_CHUNK_SPEED_MIN,
  ANNIHILATION_DEBRIS_CHUNK_SPIN_MAX,
  ANNIHILATION_DEBRIS_CHUNK_Z_OFFSET,
  ANNIHILATION_DEBRIS_INHERITED_VELOCITY_FACTOR,
  ANNIHILATION_DEBRIS_PLANET_SPEED_FACTOR,
  ANNIHILATION_DEBRIS_SOLAR_WIND_SPEED,
  ANNIHILATION_DEBRIS_SPARK_DRAG,
  ANNIHILATION_DEBRIS_SPARK_LENGTH_MAX,
  ANNIHILATION_DEBRIS_SPARK_LENGTH_MIN,
  ANNIHILATION_DEBRIS_SPARK_LIFETIME_MAX,
  ANNIHILATION_DEBRIS_SPARK_LIFETIME_MIN,
  ANNIHILATION_DEBRIS_SPARK_POOL_SIZE,
  ANNIHILATION_DEBRIS_SPARK_SPEED_MAX,
  ANNIHILATION_DEBRIS_SPARK_SPEED_MIN,
  ANNIHILATION_DEBRIS_SPARK_WIDTH,
} from './annihilation-debris.config';
import { SHARED_ORBITAL_DEBRIS_GEOMETRIES } from './orbital-debris-geometries';
import type { SystemRefData } from './solar-system';
import { SOLAR_SYSTEM_DT_MAX } from './solar-system.config';

/**
 * Category of Annihilation debris burst emitted into the shared pools
 */
export type AnnihilationDebrisKind = 'planet' | 'comet' | 'spaceship' | 'phase1-spark';

/**
 * Zero-allocation imperative emitter signature attached to systemRef
 * @param originX - World X spawn position
 * @param originY - World Y spawn position
 * @param originZ - World Z spawn position
 * @param velocityX - Source object simulation X velocity
 * @param velocityY - Source object simulation Y velocity
 * @param baseRadius - Characteristic radius used for slight spawn jitter
 * @param coneHalfAngle - Angular half-width in radians (Math.PI for full 360° burst)
 * @param primaryColorHex - Primary hex color of the Annihilated body
 * @param secondaryColorHex - Secondary hex color (rings, icy highlights, or thruster sparks)
 * @param kind - Debris burst category controlling chunk/spark counts
 * @param impactSpeedScale - Optional collision energy multiplier scaling ejection speeds
 */
export type EmitAnnihilationDebrisFn = (
  originX: number,
  originY: number,
  originZ: number,
  velocityX: number,
  velocityY: number,
  baseRadius: number,
  coneHalfAngle: number,
  primaryColorHex: string,
  secondaryColorHex: string,
  kind: AnnihilationDebrisKind,
  impactSpeedScale?: number,
) => void;

/**
 * Pre-allocated flat typed-array particle pool for zero-GC debris simulation
 */
export interface DebrisPoolState {
  /** Maximum number of simultaneous active particles */
  capacity: number;
  /** Number of contiguous active particles in indices 0 .. activeCount - 1 */
  activeCount: number;
  /** Ring write cursor used when pool capacity is full */
  writeCursor: number;
  /** Packed XYZ world positions (capacity * 3) */
  positions: Float32Array;
  /** Packed XYZ world velocities (capacity * 3) */
  velocities: Float32Array;
  /** Packed XYZ Euler rotations (capacity * 3) */
  rotations: Float32Array;
  /** Packed XYZ angular spin velocities (capacity * 3) */
  spinRates: Float32Array;
  /** Elapsed age in seconds per particle */
  ages: Float32Array;
  /** Total lifetime in seconds per particle */
  lifetimes: Float32Array;
  /** Base scale (chunk radius or spark length) per particle */
  baseScales: Float32Array;
  /** Packed RGB linear colors (capacity * 3) */
  colors: Float32Array;
}

/**
 * Parameters passed to spawnDebrisBurst for emitting particles into a pool
 */
export interface SpawnDebrisBurstParams {
  /** Number of particles to emit */
  count: number;
  /** World X origin */
  originX: number;
  /** World Y origin */
  originY: number;
  /** World Z origin */
  originZ: number;
  /** Source object simulation X velocity */
  velocityX: number;
  /** Source object simulation Y velocity */
  velocityY: number;
  /** Spawn jitter radius around the origin */
  spawnJitterRadius: number;
  /** Directional cone half-angle in radians (Math.PI for full 360° burst) */
  coneHalfAngle: number;
  /** Minimum ejection speed in world units per second */
  minSpeed: number;
  /** Maximum ejection speed in world units per second */
  maxSpeed: number;
  /** Minimum particle lifetime in seconds */
  minLifetime: number;
  /** Maximum particle lifetime in seconds */
  maxLifetime: number;
  /** Minimum base scale (radius or length) */
  minScale: number;
  /** Maximum base scale (radius or length) */
  maxScale: number;
  /** Maximum random per-axis tumble rate in radians per second */
  maxSpinRate: number;
  /** Primary hex color */
  primaryColorHex: string;
  /** Secondary hex color */
  secondaryColorHex: string;
  /** Optional deterministic RNG callback returning [0, 1) */
  randomFn?: () => number;
}

// hoist shared geometries to module scope so GPU buffers are never reallocated on remount
// reuse the concave cratered rocky chunk geometry for realistic Annihilation fragments
const sharedChunkGeometry = SHARED_ORBITAL_DEBRIS_GEOMETRIES[1];
const sharedSparkGeometry = new PlaneGeometry(1, 1);

// static scratchpads hoisted to module scope to eliminate per-frame allocations
const scratchMatrix = new Matrix4();
const scratchPosition = new Vector3();
const scratchQuaternion = new Quaternion();
const scratchEuler = new Euler();
const scratchScale = new Vector3();
const scratchColor = new Color();
const scratchPrimaryColor = new Color();
const scratchSecondaryColor = new Color();

/**
 * Allocates a flat typed-array particle pool with the specified capacity
 * @param capacity - Maximum number of simultaneous active particles
 */
export function createDebrisPoolState(capacity: number): DebrisPoolState {
  return {
    capacity,
    activeCount: 0,
    writeCursor: 0,
    positions: new Float32Array(capacity * 3),
    velocities: new Float32Array(capacity * 3),
    rotations: new Float32Array(capacity * 3),
    spinRates: new Float32Array(capacity * 3),
    ages: new Float32Array(capacity),
    lifetimes: new Float32Array(capacity),
    baseScales: new Float32Array(capacity),
    colors: new Float32Array(capacity * 3),
  };
}

/**
 * Resets a debris pool to empty in O(1) without reallocating buffers
 * @param pool - Target debris pool state
 */
export function clearDebrisPoolState(pool: DebrisPoolState): void {
  pool.activeCount = 0;
  pool.writeCursor = 0;
}

/**
 * Copies particle slot data from sourceIndex to targetIndex for O(1) swap compaction
 * @param pool - Target debris pool state
 * @param targetIndex - Destination slot index
 * @param sourceIndex - Source slot index
 */
function copyParticleSlot(pool: DebrisPoolState, targetIndex: number, sourceIndex: number): void {
  const targetOffset = targetIndex * 3;
  const sourceOffset = sourceIndex * 3;
  pool.positions[targetOffset] = pool.positions[sourceOffset];
  pool.positions[targetOffset + 1] = pool.positions[sourceOffset + 1];
  pool.positions[targetOffset + 2] = pool.positions[sourceOffset + 2];
  pool.velocities[targetOffset] = pool.velocities[sourceOffset];
  pool.velocities[targetOffset + 1] = pool.velocities[sourceOffset + 1];
  pool.velocities[targetOffset + 2] = pool.velocities[sourceOffset + 2];
  pool.rotations[targetOffset] = pool.rotations[sourceOffset];
  pool.rotations[targetOffset + 1] = pool.rotations[sourceOffset + 1];
  pool.rotations[targetOffset + 2] = pool.rotations[sourceOffset + 2];
  pool.spinRates[targetOffset] = pool.spinRates[sourceOffset];
  pool.spinRates[targetOffset + 1] = pool.spinRates[sourceOffset + 1];
  pool.spinRates[targetOffset + 2] = pool.spinRates[sourceOffset + 2];
  pool.colors[targetOffset] = pool.colors[sourceOffset];
  pool.colors[targetOffset + 1] = pool.colors[sourceOffset + 1];
  pool.colors[targetOffset + 2] = pool.colors[sourceOffset + 2];
  pool.ages[targetIndex] = pool.ages[sourceIndex];
  pool.lifetimes[targetIndex] = pool.lifetimes[sourceIndex];
  pool.baseScales[targetIndex] = pool.baseScales[sourceIndex];
}

/**
 * Emits a burst of debris particles into a pre-allocated pool with zero allocations
 * @param pool - Target debris pool state
 * @param params - Burst kinematics, counts, ranges, and colors
 */
export function spawnDebrisBurst(pool: DebrisPoolState, params: SpawnDebrisBurstParams): void {
  const {
    count,
    originX,
    originY,
    originZ,
    velocityX,
    velocityY,
    spawnJitterRadius,
    coneHalfAngle,
    minSpeed,
    maxSpeed,
    minLifetime,
    maxLifetime,
    minScale,
    maxScale,
    maxSpinRate,
    primaryColorHex,
    secondaryColorHex,
    randomFn = Math.random,
  } = params;

  if (count <= 0 || pool.capacity <= 0) {
    return;
  }

  scratchPrimaryColor.set(primaryColorHex || '#ffffff');
  scratchSecondaryColor.set(secondaryColorHex || '#ffffff');

  const speedSquared = velocityX * velocityX + velocityY * velocityY;
  const headingAngle = speedSquared > 1e-8 ? Math.atan2(velocityY, velocityX) : 0;
  const isConeBurst = coneHalfAngle < Math.PI - 0.01;
  const inheritedVelocityX = velocityX * ANNIHILATION_DEBRIS_INHERITED_VELOCITY_FACTOR;
  const inheritedVelocityY = velocityY * ANNIHILATION_DEBRIS_INHERITED_VELOCITY_FACTOR;

  for (let burstIndex = 0; burstIndex < count; burstIndex++) {
    // append while space remains, otherwise overwrite oldest slot via ring cursor
    let slotIndex: number;
    if (pool.activeCount < pool.capacity) {
      slotIndex = pool.activeCount;
      pool.activeCount++;
    } else {
      slotIndex = pool.writeCursor;
      pool.writeCursor = (pool.writeCursor + 1) % pool.capacity;
    }

    let angle: number;
    if (isConeBurst) {
      // bias slightly toward the center of the forward cone for natural spray density
      const signedRandom = (randomFn() * 2 - 1) * (randomFn() * 0.5 + 0.5);
      angle = headingAngle + signedRandom * coneHalfAngle;
    } else {
      angle = randomFn() * Math.PI * 2;
    }

    const directionX = Math.cos(angle);
    const directionY = Math.sin(angle);
    const ejectionSpeed = minSpeed + randomFn() * (maxSpeed - minSpeed);
    const jitterDistance = randomFn() * spawnJitterRadius;
    const vectorOffset = slotIndex * 3;

    pool.positions[vectorOffset] = originX + directionX * jitterDistance;
    pool.positions[vectorOffset + 1] = originY + directionY * jitterDistance;
    // offset 3D chunks slightly toward the camera so they stay in front of the z = 0 mist cone
    pool.positions[vectorOffset + 2] =
      maxSpinRate > 0 ? originZ + ANNIHILATION_DEBRIS_CHUNK_Z_OFFSET : originZ;

    pool.velocities[vectorOffset] = directionX * ejectionSpeed + inheritedVelocityX;
    pool.velocities[vectorOffset + 1] = directionY * ejectionSpeed + inheritedVelocityY;
    pool.velocities[vectorOffset + 2] = maxSpinRate > 0 ? randomFn() * 4.0 : 0;

    if (maxSpinRate > 0) {
      pool.rotations[vectorOffset] = randomFn() * Math.PI * 2;
      pool.rotations[vectorOffset + 1] = randomFn() * Math.PI * 2;
      pool.rotations[vectorOffset + 2] = randomFn() * Math.PI * 2;
      pool.spinRates[vectorOffset] = (randomFn() * 2 - 1) * maxSpinRate;
      pool.spinRates[vectorOffset + 1] = (randomFn() * 2 - 1) * maxSpinRate;
      pool.spinRates[vectorOffset + 2] = (randomFn() * 2 - 1) * maxSpinRate;
    } else {
      pool.rotations[vectorOffset] = 0;
      pool.rotations[vectorOffset + 1] = 0;
      pool.rotations[vectorOffset + 2] = Math.atan2(
        pool.velocities[vectorOffset + 1],
        pool.velocities[vectorOffset],
      );
      pool.spinRates[vectorOffset] = 0;
      pool.spinRates[vectorOffset + 1] = 0;
      pool.spinRates[vectorOffset + 2] = 0;
    }

    pool.ages[slotIndex] = 0;
    pool.lifetimes[slotIndex] = minLifetime + randomFn() * (maxLifetime - minLifetime);
    pool.baseScales[slotIndex] = minScale + randomFn() * (maxScale - minScale);

    // blend between primary and secondary body colors per shard
    const colorBlend = randomFn();
    scratchColor.copy(scratchPrimaryColor).lerp(scratchSecondaryColor, colorBlend);
    pool.colors[vectorOffset] = scratchColor.r;
    pool.colors[vectorOffset + 1] = scratchColor.g;
    pool.colors[vectorOffset + 2] = scratchColor.b;
  }
}

/**
 * Advances all active debris particles with drag, solar-wind push, and O(1) swap compaction
 * @param pool - Target debris pool state
 * @param deltaSeconds - Clamped frame delta in seconds
 * @param solarWindSpeed - Radial outward push speed from the Sun in world units per second
 * @param dragRate - Exponential velocity damping rate (0 for constant inertial coasting)
 */
export function stepDebrisPool(
  pool: DebrisPoolState,
  deltaSeconds: number,
  solarWindSpeed: number,
  dragRate: number,
): number {
  const dragMultiplier = dragRate > 0 ? Math.max(0, 1.0 - dragRate * deltaSeconds) : 1.0;
  let particleIndex = 0;

  while (particleIndex < pool.activeCount) {
    const nextAge = pool.ages[particleIndex] + deltaSeconds;
    if (nextAge >= pool.lifetimes[particleIndex]) {
      // swap expired particle with the tail so active indices stay contiguous
      const lastIndex = pool.activeCount - 1;
      if (particleIndex !== lastIndex) {
        copyParticleSlot(pool, particleIndex, lastIndex);
      }
      pool.activeCount = lastIndex;
      continue;
    }

    pool.ages[particleIndex] = nextAge;
    const vectorOffset = particleIndex * 3;

    let velocityX = pool.velocities[vectorOffset] * dragMultiplier;
    let velocityY = pool.velocities[vectorOffset + 1] * dragMultiplier;
    const velocityZ = pool.velocities[vectorOffset + 2] * dragMultiplier;
    pool.velocities[vectorOffset] = velocityX;
    pool.velocities[vectorOffset + 1] = velocityY;
    pool.velocities[vectorOffset + 2] = velocityZ;

    let positionX = pool.positions[vectorOffset] + velocityX * deltaSeconds;
    let positionY = pool.positions[vectorOffset + 1] + velocityY * deltaSeconds;
    const positionZ = pool.positions[vectorOffset + 2] + velocityZ * deltaSeconds;

    // apply gentle outward solar-wind push away from the Sun
    if (solarWindSpeed > 0) {
      const sunOffsetX = positionX - APP_SUN_POS.x;
      const sunOffsetY = positionY - APP_SUN_POS.y;
      const distanceSquared = sunOffsetX * sunOffsetX + sunOffsetY * sunOffsetY;
      if (distanceSquared > 1e-6) {
        const inverseDistance = 1.0 / Math.sqrt(distanceSquared);
        const windStep = solarWindSpeed * deltaSeconds;
        positionX += sunOffsetX * inverseDistance * windStep;
        positionY += sunOffsetY * inverseDistance * windStep;
        velocityX += sunOffsetX * inverseDistance * windStep;
        velocityY += sunOffsetY * inverseDistance * windStep;
      }
    }

    pool.positions[vectorOffset] = positionX;
    pool.positions[vectorOffset + 1] = positionY;
    pool.positions[vectorOffset + 2] = positionZ;

    pool.rotations[vectorOffset] += pool.spinRates[vectorOffset] * deltaSeconds;
    pool.rotations[vectorOffset + 1] += pool.spinRates[vectorOffset + 1] * deltaSeconds;
    pool.rotations[vectorOffset + 2] += pool.spinRates[vectorOffset + 2] * deltaSeconds;

    particleIndex++;
  }

  return pool.activeCount;
}

interface AnnihilationDebrisProps {
  /** Shared solar system ref where the imperative debris emitter is registered */
  systemRef: React.RefObject<SystemRefData>;
}

/**
 * Renders shared compacted InstancedMesh pools for Annihilation chunks and spark streaks
 *
 * Quality scales with settings.detailLevel (low renders spark streaks only; medium/high
 * render both tumbling 3D chunks and spark streaks). Idle pools early-out with zero GPU uploads.
 * @param props - Component props containing the shared systemRef
 */
export function AnnihilationDebris({ systemRef }: AnnihilationDebrisProps) {
  const detailLevel = useGameStore((state) => state.settings.detailLevel);
  const resetCounter = useGameStore((state) => state.resetCounter);
  const level = useGameStore((state) => state.level);

  const chunkMeshRef = useRef<InstancedMesh | null>(null);
  const sparkMeshRef = useRef<InstancedMesh | null>(null);

  const chunkPoolRef = useRef<DebrisPoolState>(
    createDebrisPoolState(ANNIHILATION_DEBRIS_CHUNK_POOL_SIZE),
  );
  const sparkPoolRef = useRef<DebrisPoolState>(
    createDebrisPoolState(ANNIHILATION_DEBRIS_SPARK_POOL_SIZE),
  );
  const wasChunkActiveRef = useRef(false);
  const wasSparkActiveRef = useRef(false);

  const emitAnnihilationDebris = useCallback<EmitAnnihilationDebrisFn>(
    (
      originX,
      originY,
      originZ,
      velocityX,
      velocityY,
      baseRadius,
      coneHalfAngle,
      primaryColorHex,
      secondaryColorHex,
      kind,
      impactSpeedScale = 1.0,
    ) => {
      const counts =
        ANNIHILATION_DEBRIS_BURST_COUNTS[detailLevel] ?? ANNIHILATION_DEBRIS_BURST_COUNTS.medium;

      if (kind === 'phase1-spark') {
        const phase1SpeedScale = ANNIHILATION_DEBRIS_PLANET_SPEED_FACTOR * 0.65 * impactSpeedScale;
        spawnDebrisBurst(sparkPoolRef.current, {
          count: counts.phase1Sparks,
          originX,
          originY,
          originZ,
          velocityX,
          velocityY,
          spawnJitterRadius: baseRadius * 0.5,
          coneHalfAngle: Math.PI,
          minSpeed: ANNIHILATION_DEBRIS_SPARK_SPEED_MIN * phase1SpeedScale,
          maxSpeed: ANNIHILATION_DEBRIS_SPARK_SPEED_MAX * phase1SpeedScale,
          minLifetime: ANNIHILATION_DEBRIS_SPARK_LIFETIME_MIN * 0.6,
          maxLifetime: ANNIHILATION_DEBRIS_SPARK_LIFETIME_MAX * 0.6,
          minScale: ANNIHILATION_DEBRIS_SPARK_LENGTH_MIN * 0.7,
          maxScale: ANNIHILATION_DEBRIS_SPARK_LENGTH_MAX * 0.7,
          maxSpinRate: 0,
          primaryColorHex,
          secondaryColorHex,
        });
        return;
      }

      // calm ejection speed for planets while keeping comet/spaceship bursts energetic
      const speedScale =
        (kind === 'planet' ? ANNIHILATION_DEBRIS_PLANET_SPEED_FACTOR : 1.0) * impactSpeedScale;

      const chunkCount =
        kind === 'planet'
          ? counts.planetChunks
          : kind === 'comet'
            ? counts.cometChunks
            : counts.spaceshipChunks;
      const sparkCount =
        kind === 'planet'
          ? counts.planetSparks
          : kind === 'comet'
            ? counts.cometSparks
            : counts.spaceshipSparks;

      if (chunkCount > 0 && detailLevel !== 'low') {
        spawnDebrisBurst(chunkPoolRef.current, {
          count: chunkCount,
          originX,
          originY,
          originZ,
          velocityX,
          velocityY,
          spawnJitterRadius: baseRadius * 0.35,
          coneHalfAngle,
          minSpeed: ANNIHILATION_DEBRIS_CHUNK_SPEED_MIN * speedScale,
          maxSpeed: ANNIHILATION_DEBRIS_CHUNK_SPEED_MAX * speedScale,
          minLifetime: ANNIHILATION_DEBRIS_CHUNK_LIFETIME_MIN,
          maxLifetime: ANNIHILATION_DEBRIS_CHUNK_LIFETIME_MAX,
          minScale: ANNIHILATION_DEBRIS_CHUNK_SCALE_MIN,
          maxScale: ANNIHILATION_DEBRIS_CHUNK_SCALE_MAX,
          maxSpinRate: ANNIHILATION_DEBRIS_CHUNK_SPIN_MAX,
          primaryColorHex,
          secondaryColorHex,
        });
      }

      if (sparkCount > 0) {
        spawnDebrisBurst(sparkPoolRef.current, {
          count: sparkCount,
          originX,
          originY,
          originZ,
          velocityX,
          velocityY,
          spawnJitterRadius: baseRadius * 0.25,
          coneHalfAngle,
          minSpeed: ANNIHILATION_DEBRIS_SPARK_SPEED_MIN * speedScale,
          maxSpeed: ANNIHILATION_DEBRIS_SPARK_SPEED_MAX * speedScale,
          minLifetime: ANNIHILATION_DEBRIS_SPARK_LIFETIME_MIN,
          maxLifetime: ANNIHILATION_DEBRIS_SPARK_LIFETIME_MAX,
          minScale: ANNIHILATION_DEBRIS_SPARK_LENGTH_MIN,
          maxScale: ANNIHILATION_DEBRIS_SPARK_LENGTH_MAX,
          maxSpinRate: 0,
          primaryColorHex,
          secondaryColorHex,
        });
      }
    },
    [detailLevel],
  );

  // reset debris pools and register emitter on level transitions or detail level changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally clear pools on level or resetCounter changes
  useEffect(() => {
    clearDebrisPoolState(chunkPoolRef.current);
    clearDebrisPoolState(sparkPoolRef.current);
    wasChunkActiveRef.current = false;
    wasSparkActiveRef.current = false;

    if (chunkMeshRef.current) {
      chunkMeshRef.current.count = 0;
      chunkMeshRef.current.visible = false;
    }
    if (sparkMeshRef.current) {
      sparkMeshRef.current.count = 0;
      sparkMeshRef.current.visible = false;
    }

    if (systemRef.current) {
      systemRef.current.emitAnnihilationDebris = emitAnnihilationDebris;
    }
  }, [systemRef, resetCounter, level, detailLevel, emitAnnihilationDebris]);

  useFrame((_state, delta) => {
    const gameStoreState = useGameStore.getState();
    if (
      gameStoreState.settingsMenuOpen ||
      gameStoreState.privacyMenuOpen ||
      gameStoreState.creditsMenuOpen ||
      gameStoreState.isLoadingLevel
    ) {
      return;
    }

    // re-attach emitter if systemRef.current was replaced after mount
    if (systemRef.current && systemRef.current.emitAnnihilationDebris !== emitAnnihilationDebris) {
      systemRef.current.emitAnnihilationDebris = emitAnnihilationDebris;
    }

    const clampedDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
    const sunStatus = gameStoreState.sunStatus;
    let solarWindSpeed = ANNIHILATION_DEBRIS_SOLAR_WIND_SPEED;
    if (sunStatus === 'supernova_expanding' || sunStatus === 'supernova_flash') {
      solarWindSpeed *= 3.0;
    } else if (sunStatus === 'remnant') {
      solarWindSpeed *= 0.1;
    }

    const chunkPool = chunkPoolRef.current;
    const chunkMesh = chunkMeshRef.current;
    const activeChunks = stepDebrisPool(chunkPool, clampedDelta, solarWindSpeed, 0);

    if (chunkMesh) {
      if (activeChunks === 0) {
        if (wasChunkActiveRef.current) {
          chunkMesh.count = 0;
          chunkMesh.visible = false;
          wasChunkActiveRef.current = false;
        }
      } else {
        for (let chunkIndex = 0; chunkIndex < activeChunks; chunkIndex++) {
          const vectorOffset = chunkIndex * 3;
          const ageRatio = chunkPool.ages[chunkIndex] / chunkPool.lifetimes[chunkIndex];
          const fadeAlpha = 1.0 - ageRatio;
          const chunkScale = chunkPool.baseScales[chunkIndex] * (1.0 - ageRatio * 0.75);

          scratchPosition.set(
            chunkPool.positions[vectorOffset],
            chunkPool.positions[vectorOffset + 1],
            chunkPool.positions[vectorOffset + 2],
          );
          scratchEuler.set(
            chunkPool.rotations[vectorOffset],
            chunkPool.rotations[vectorOffset + 1],
            chunkPool.rotations[vectorOffset + 2],
          );
          scratchQuaternion.setFromEuler(scratchEuler);
          scratchScale.set(chunkScale, chunkScale, chunkScale);
          scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale);
          chunkMesh.setMatrixAt(chunkIndex, scratchMatrix);

          scratchColor.setRGB(
            chunkPool.colors[vectorOffset] * fadeAlpha,
            chunkPool.colors[vectorOffset + 1] * fadeAlpha,
            chunkPool.colors[vectorOffset + 2] * fadeAlpha,
          );
          chunkMesh.setColorAt(chunkIndex, scratchColor);
        }

        chunkMesh.count = activeChunks;
        chunkMesh.instanceMatrix.needsUpdate = true;
        if (chunkMesh.instanceColor) {
          chunkMesh.instanceColor.needsUpdate = true;
        }
        chunkMesh.visible = true;
        wasChunkActiveRef.current = true;
      }
    }

    const sparkPool = sparkPoolRef.current;
    const sparkMesh = sparkMeshRef.current;
    const activeSparks = stepDebrisPool(
      sparkPool,
      clampedDelta,
      solarWindSpeed,
      ANNIHILATION_DEBRIS_SPARK_DRAG,
    );

    if (sparkMesh) {
      if (activeSparks === 0) {
        if (wasSparkActiveRef.current) {
          sparkMesh.count = 0;
          sparkMesh.visible = false;
          wasSparkActiveRef.current = false;
        }
      } else {
        for (let sparkIndex = 0; sparkIndex < activeSparks; sparkIndex++) {
          const vectorOffset = sparkIndex * 3;
          const ageRatio = sparkPool.ages[sparkIndex] / sparkPool.lifetimes[sparkIndex];
          const fadeAlpha = 1.0 - ageRatio;
          const sparkLength = sparkPool.baseScales[sparkIndex] * (1.0 - ageRatio * 0.5);
          const sparkWidth = ANNIHILATION_DEBRIS_SPARK_WIDTH * (1.0 - ageRatio * 0.6);

          scratchPosition.set(
            sparkPool.positions[vectorOffset],
            sparkPool.positions[vectorOffset + 1],
            sparkPool.positions[vectorOffset + 2],
          );
          const velocityHeading = Math.atan2(
            sparkPool.velocities[vectorOffset + 1],
            sparkPool.velocities[vectorOffset],
          );
          scratchEuler.set(0, 0, velocityHeading);
          scratchQuaternion.setFromEuler(scratchEuler);
          scratchScale.set(sparkLength, sparkWidth, 1);
          scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale);
          sparkMesh.setMatrixAt(sparkIndex, scratchMatrix);

          scratchColor.setRGB(
            sparkPool.colors[vectorOffset] * fadeAlpha,
            sparkPool.colors[vectorOffset + 1] * fadeAlpha,
            sparkPool.colors[vectorOffset + 2] * fadeAlpha,
          );
          sparkMesh.setColorAt(sparkIndex, scratchColor);
        }

        sparkMesh.count = activeSparks;
        sparkMesh.instanceMatrix.needsUpdate = true;
        if (sparkMesh.instanceColor) {
          sparkMesh.instanceColor.needsUpdate = true;
        }
        sparkMesh.visible = true;
        wasSparkActiveRef.current = true;
      }
    }
  });

  return (
    <group>
      {detailLevel !== 'low' && (
        <instancedMesh
          ref={chunkMeshRef}
          name="annihilation-debris-chunks"
          args={[sharedChunkGeometry, undefined, ANNIHILATION_DEBRIS_CHUNK_POOL_SIZE]}
          frustumCulled={false}
          visible={false}
          renderOrder={5}
          layers={1}
        >
          <meshBasicMaterial
            transparent
            vertexColors
            blending={NormalBlending}
            depthWrite={false}
            toneMapped={false}
          />
        </instancedMesh>
      )}
      <instancedMesh
        ref={sparkMeshRef}
        name="annihilation-debris-sparks"
        args={[sharedSparkGeometry, undefined, ANNIHILATION_DEBRIS_SPARK_POOL_SIZE]}
        frustumCulled={false}
        visible={false}
        renderOrder={6}
        layers={1}
      >
        <meshBasicMaterial
          transparent
          blending={AdditiveBlending}
          depthWrite={false}
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  );
}
