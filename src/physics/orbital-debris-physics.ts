/**
 * Orbital debris pool management, collision spawning, and Newtonian integration.
 * Made with the help of Gemini.
 */
import { Color, Vector3 } from 'three';
import { APP_SUN_POS } from '../app.config';
import {
  ORBITAL_DEBRIS_ASPECT_SCALE_MAX,
  ORBITAL_DEBRIS_ASPECT_SCALE_MIN,
  ORBITAL_DEBRIS_COLOR_BRIGHTNESS,
  ORBITAL_DEBRIS_COLOR_DESATURATION,
  ORBITAL_DEBRIS_CONCAVE_VARIANT_PROBABILITY,
  ORBITAL_DEBRIS_EJECTION_SPEED_FACTOR,
  ORBITAL_DEBRIS_ENERGY_SPEED_REFERENCE,
  ORBITAL_DEBRIS_HEAVY_CONE_HALF_ANGLE,
  ORBITAL_DEBRIS_LIGHT_CONE_HALF_ANGLE,
  ORBITAL_DEBRIS_MASS_FRACTION_MAX,
  ORBITAL_DEBRIS_MASS_FRACTION_MIN,
  ORBITAL_DEBRIS_MASS_IMPULSE_EXPONENT,
  ORBITAL_DEBRIS_MAX_COUNT,
  ORBITAL_DEBRIS_MIN_OPPONENT_SCATTER_WEIGHT,
  ORBITAL_DEBRIS_PARENT_RADIUS_CAP_RATIO,
  ORBITAL_DEBRIS_PARENT_RADIUS_SCALE,
  ORBITAL_DEBRIS_RADIUS_MAX,
  ORBITAL_DEBRIS_RADIUS_MIN,
  ORBITAL_DEBRIS_REFERENCE_COMBINED_RADIUS,
  ORBITAL_DEBRIS_SPAWN_COUNT_MAX,
  ORBITAL_DEBRIS_SPAWN_COUNT_MIN,
  ORBITAL_DEBRIS_SPAWN_RING_MARGIN,
  ORBITAL_DEBRIS_SPIN_MAX,
} from '../entities/orbital-debris.config';
import type { CelestialBodyData } from '../entities/planet';
import { SOLAR_SYSTEM_VELOCITY_MAX } from '../entities/solar-system.config';
import { PHYSICS_SUN_MASS } from '../entities/sun.config';
import {
  type CollisionImpactResult,
  type CometGravitySources,
  computeCollisionImpactKinematics,
  computeCometGravityAcceleration,
  getCometSunGravitationalParameter,
  predictCometTrajectory,
} from './solar-system-physics';

/**
 * Pre-allocated flat typed-array pool storing persistent orbiting debris chunks
 *
 * Keeps all active chunks contiguous in indices `0 .. activeCount - 1` using O(1)
 * swap-with-last removal so physics ticks and rendering incur zero heap allocations.
 */
export interface OrbitalDebrisPool {
  /** maximum number of simultaneous active debris chunks */
  capacity: number;
  /** number of contiguous active chunks currently simulated */
  activeCount: number;
  /** packed world XY positions (capacity * 2) */
  positions: Float64Array;
  /** packed previous-tick world XY positions for render interpolation (capacity * 2) */
  previousPositions: Float64Array;
  /** packed simulation XY velocities (capacity * 2) */
  velocities: Float64Array;
  /** per-chunk mass values used for Sun mass accumulation and momentum transfer */
  masses: Float64Array;
  /** per-chunk multiplier scaling the Sun's gravity so Planet remnants keep calm orbits */
  sunGravityScales: Float32Array;
  /** per-chunk visual and collision radii */
  radii: Float32Array;
  /** packed Euler XYZ tumble angles in radians (capacity * 3) */
  rotations: Float32Array;
  /** packed Euler XYZ angular velocities in radians per second (capacity * 3) */
  spinRates: Float32Array;
  /** packed linear RGB colors (capacity * 3) */
  colors: Float32Array;
  /** per-chunk procedural geometry variant index (0 convex, 1 cratered concave, 2 notched shard) */
  shapeVariants: Uint8Array;
  /** packed non-uniform XYZ aspect scale multipliers per chunk (capacity * 3) */
  scaleFactors: Float32Array;
  /** cached CSS hex color strings used when emitting AnnihilationDebris impact bursts */
  colorHexes: string[];
  /** monotonically increasing spawn order used to evict the oldest chunk at capacity */
  spawnSequence: Float64Array;
  /** sequence counter assigned to the next spawned chunk */
  nextSpawnSequence: number;
}

/**
 * Reusable container populated by stepOrbitalDebrisPool without heap allocations
 */
export interface OrbitalDebrisStepEvents {
  /** total mass of debris chunks consumed by the Sun during this step */
  sunConsumedMass: number;
  /** world X coordinates of chunks shattered by the Sun, a Planet, or a Comet */
  impactPositionsX: number[];
  /** world Y coordinates of chunks shattered by the Sun, a Planet, or a Comet */
  impactPositionsY: number[];
  /** simulation X velocities of shattered chunks */
  impactVelocitiesX: number[];
  /** simulation Y velocities of shattered chunks */
  impactVelocitiesY: number[];
  /** radii of shattered chunks */
  impactRadii: number[];
  /** hex colors of shattered chunks */
  impactColors: string[];
}

// module-scoped scratchpads hoisted out of hot loops to avoid allocations
const scratchAcceleration = new Vector3();
const scratchPlanetColor = new Color();
const scratchCometColor = new Color();
const scratchBlendedColor = new Color();
const scratchNeutralStoneColor = new Color('#8c8a86');
const scratchPostVelocityPrimary = new Vector3();
const scratchPostVelocitySecondary = new Vector3();
const scratchImpactResult: CollisionImpactResult = {
  impactSpeedScaleA: 1.0,
  impactSpeedScaleB: 1.0,
  relativeSpeed: 0,
};
const scratchChunkIsPrimary = new Uint8Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkBaseVelocityX = new Float64Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkBaseVelocityY = new Float64Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkMasses = new Float64Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkRadii = new Float32Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkAngles = new Float64Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkImpulseX = new Float64Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkImpulseY = new Float64Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchChunkColorBlend = new Float32Array(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
const scratchPredictionBody: CelestialBodyData = {
  id: 'orbital-debris-scratch',
  position: new Vector3(),
  velocity: new Vector3(),
  mass: 0,
  radius: 1,
  atmosphereRadius: 1,
  crashRadius: 1,
};

/**
 * Allocates a reusable pre-sized OrbitalDebrisPool
 * @param capacity - maximum number of simultaneous active debris chunks
 */
export function createOrbitalDebrisPool(
  capacity: number = ORBITAL_DEBRIS_MAX_COUNT,
): OrbitalDebrisPool {
  const safeCapacity = Math.max(1, Math.floor(capacity));
  const colorHexes = new Array<string>(safeCapacity);
  colorHexes.fill('#ffffff');

  return {
    capacity: safeCapacity,
    activeCount: 0,
    positions: new Float64Array(safeCapacity * 2),
    previousPositions: new Float64Array(safeCapacity * 2),
    velocities: new Float64Array(safeCapacity * 2),
    masses: new Float64Array(safeCapacity),
    sunGravityScales: new Float32Array(safeCapacity).fill(1.0),
    radii: new Float32Array(safeCapacity),
    rotations: new Float32Array(safeCapacity * 3),
    spinRates: new Float32Array(safeCapacity * 3),
    colors: new Float32Array(safeCapacity * 3),
    shapeVariants: new Uint8Array(safeCapacity),
    scaleFactors: new Float32Array(safeCapacity * 3).fill(1.0),
    colorHexes,
    spawnSequence: new Float64Array(safeCapacity),
    nextSpawnSequence: 0,
  };
}

/**
 * Resets an OrbitalDebrisPool to empty in O(1) without reallocating typed arrays
 * @param pool - target orbital debris pool
 */
export function clearOrbitalDebrisPool(pool: OrbitalDebrisPool): void {
  pool.activeCount = 0;
  pool.nextSpawnSequence = 0;
}

/**
 * Allocates a reusable OrbitalDebrisStepEvents container
 */
export function createOrbitalDebrisStepEvents(): OrbitalDebrisStepEvents {
  return {
    sunConsumedMass: 0,
    impactPositionsX: [],
    impactPositionsY: [],
    impactVelocitiesX: [],
    impactVelocitiesY: [],
    impactRadii: [],
    impactColors: [],
  };
}

/**
 * Copies all per-chunk attributes from sourceIndex into targetIndex for O(1) swap compaction
 * @param pool - target orbital debris pool
 * @param targetIndex - destination chunk slot index
 * @param sourceIndex - source chunk slot index
 */
function copyChunkSlot(pool: OrbitalDebrisPool, targetIndex: number, sourceIndex: number): void {
  const targetTwoOffset = targetIndex * 2;
  const sourceTwoOffset = sourceIndex * 2;
  pool.positions[targetTwoOffset] = pool.positions[sourceTwoOffset];
  pool.positions[targetTwoOffset + 1] = pool.positions[sourceTwoOffset + 1];
  pool.previousPositions[targetTwoOffset] = pool.previousPositions[sourceTwoOffset];
  pool.previousPositions[targetTwoOffset + 1] = pool.previousPositions[sourceTwoOffset + 1];
  pool.velocities[targetTwoOffset] = pool.velocities[sourceTwoOffset];
  pool.velocities[targetTwoOffset + 1] = pool.velocities[sourceTwoOffset + 1];

  const targetThreeOffset = targetIndex * 3;
  const sourceThreeOffset = sourceIndex * 3;
  pool.rotations[targetThreeOffset] = pool.rotations[sourceThreeOffset];
  pool.rotations[targetThreeOffset + 1] = pool.rotations[sourceThreeOffset + 1];
  pool.rotations[targetThreeOffset + 2] = pool.rotations[sourceThreeOffset + 2];
  pool.spinRates[targetThreeOffset] = pool.spinRates[sourceThreeOffset];
  pool.spinRates[targetThreeOffset + 1] = pool.spinRates[sourceThreeOffset + 1];
  pool.spinRates[targetThreeOffset + 2] = pool.spinRates[sourceThreeOffset + 2];
  pool.colors[targetThreeOffset] = pool.colors[sourceThreeOffset];
  pool.colors[targetThreeOffset + 1] = pool.colors[sourceThreeOffset + 1];
  pool.colors[targetThreeOffset + 2] = pool.colors[sourceThreeOffset + 2];
  pool.scaleFactors[targetThreeOffset] = pool.scaleFactors[sourceThreeOffset];
  pool.scaleFactors[targetThreeOffset + 1] = pool.scaleFactors[sourceThreeOffset + 1];
  pool.scaleFactors[targetThreeOffset + 2] = pool.scaleFactors[sourceThreeOffset + 2];

  pool.masses[targetIndex] = pool.masses[sourceIndex];
  pool.sunGravityScales[targetIndex] = pool.sunGravityScales[sourceIndex];
  pool.radii[targetIndex] = pool.radii[sourceIndex];
  pool.shapeVariants[targetIndex] = pool.shapeVariants[sourceIndex];
  pool.colorHexes[targetIndex] = pool.colorHexes[sourceIndex];
  pool.spawnSequence[targetIndex] = pool.spawnSequence[sourceIndex];
}

/**
 * Removes an active debris chunk in O(1) using swap-with-last compaction
 * @param pool - target orbital debris pool
 * @param chunkIndex - index of the active chunk to remove
 */
export function removeOrbitalDebrisChunk(pool: OrbitalDebrisPool, chunkIndex: number): void {
  if (chunkIndex < 0 || chunkIndex >= pool.activeCount) {
    return;
  }
  const lastIndex = pool.activeCount - 1;
  if (chunkIndex !== lastIndex) {
    copyChunkSlot(pool, chunkIndex, lastIndex);
  }
  pool.activeCount = lastIndex;
}

/**
 * Reserves a slot in the pool, evicting the oldest chunk when at capacity
 * @param pool - target orbital debris pool
 */
function reserveChunkSlot(pool: OrbitalDebrisPool): number {
  if (pool.activeCount < pool.capacity) {
    const slotIndex = pool.activeCount;
    pool.activeCount++;
    return slotIndex;
  }

  // locate the chunk with the smallest spawnSequence so the oldest remnant is evicted first
  let oldestSlotIndex = 0;
  let oldestSequence = pool.spawnSequence[0];
  for (let candidateIndex = 1; candidateIndex < pool.activeCount; candidateIndex++) {
    if (pool.spawnSequence[candidateIndex] < oldestSequence) {
      oldestSequence = pool.spawnSequence[candidateIndex];
      oldestSlotIndex = candidateIndex;
    }
  }
  return oldestSlotIndex;
}

/**
 * Computes a per-chunk Sun gravity multiplier for a colliding parent body
 *
 * Analytical Planets move at simplified constant angular velocity (much slower than Newtonian
 * circular orbital speed), so their debris stream uses a calibrated Sun gravity scale matching
 * the Planet's actual calm orbital speed. That lets Planet remnants glide along the Planet's
 * orbit without speeding up artificially or stalling straight into the Sun. Comets and the
 * Spaceship always use full Newtonian gravity (`1.0`).
 * @param body - colliding celestial body or Spaceship descriptor
 * @param sunPosition - world position of the Sun
 * @param sunMass - current mass of the Sun
 */
export function computeBodySunGravityScale(
  body: CelestialBodyData,
  sunPosition: Vector3,
  sunMass: number,
): number {
  if (!body.isPlanet || body.isComet) {
    return 1.0;
  }

  const relativeX = body.position.x - sunPosition.x;
  const relativeY = body.position.y - sunPosition.y;
  const radiusFromSun = Math.max(1.0, Math.hypot(relativeX, relativeY));
  const planetSpeed = Math.max(1.0, Math.hypot(body.velocity.x, body.velocity.y));
  const referenceSpeed = planetSpeed * 1.25;
  const gravitationalParameter = getCometSunGravitationalParameter(sunMass);
  if (gravitationalParameter <= 0) {
    return 1.0;
  }

  return Math.max(
    1e-4,
    Math.min(1.0, (referenceSpeed * referenceSpeed * radiusFromSun) / gravitationalParameter),
  );
}

/**
 * Spawns velocity- and mass-dependent orbiting debris chunks from any two colliding bodies
 *
 * Uses both colliding bodies' real pre-impact velocities (so heavy Planet chunks never speed
 * up artificially to Newtonian Comet speeds), splits the burst into two momentum-conserving
 * directional streams, and calibrates each stream's Sun gravity multiplier so Planet remnants
 * glide calmly along the Planet's orbit instead of stalling into the Sun.
 * @param pool - target orbital debris pool
 * @param primaryBody - first colliding body (pre-impact position, velocity, mass, and color)
 * @param secondaryBody - second colliding body (pre-impact position, velocity, mass, and color)
 * @param randomFunction - optional deterministic RNG returning values in [0, 1)
 * @param sunPosition - optional world position of the Sun for calibrated Planet gravity
 * @param sunMass - optional current mass of the Sun for calibrated Planet gravity
 */
export function spawnCollisionOrbitalDebris(
  pool: OrbitalDebrisPool,
  primaryBody: CelestialBodyData,
  secondaryBody: CelestialBodyData,
  randomFunction: () => number = Math.random,
  sunPosition: Vector3 = APP_SUN_POS,
  sunMass: number = PHYSICS_SUN_MASS,
): number {
  if (pool.capacity <= 0) {
    return 0;
  }

  const primaryMass =
    Number.isFinite(primaryBody.mass) && primaryBody.mass > 0 ? primaryBody.mass : 1;
  const secondaryMass =
    Number.isFinite(secondaryBody.mass) && secondaryBody.mass > 0 ? secondaryBody.mass : 1;
  const totalMass = primaryMass + secondaryMass;
  const primaryMassFraction = primaryMass / totalMass;
  const secondaryMassFraction = secondaryMass / totalMass;

  // compute per-stream Sun gravity scaling so Planet chunks stay bound at their calm real speed
  const primarySunGravityScale = computeBodySunGravityScale(primaryBody, sunPosition, sunMass);
  const secondarySunGravityScale = computeBodySunGravityScale(secondaryBody, sunPosition, sunMass);

  // resolve exact momentum-conserving post-impact velocities from both bodies' real velocities
  computeCollisionImpactKinematics(
    primaryBody.position,
    primaryBody.velocity,
    primaryMass,
    secondaryBody.position,
    secondaryBody.velocity,
    secondaryMass,
    scratchPostVelocityPrimary,
    scratchPostVelocitySecondary,
    scratchImpactResult,
  );

  // compute mass-weighted center-of-mass velocity as fallback heading
  const centerOfMassVelocityX =
    (primaryMass * primaryBody.velocity.x + secondaryMass * secondaryBody.velocity.x) / totalMass;
  const centerOfMassVelocityY =
    (primaryMass * primaryBody.velocity.y + secondaryMass * secondaryBody.velocity.y) / totalMass;

  const relativeVelocityX = secondaryBody.velocity.x - primaryBody.velocity.x;
  const relativeVelocityY = secondaryBody.velocity.y - primaryBody.velocity.y;
  const relativeSpeed = scratchImpactResult.relativeSpeed;
  const normalizedImpactEnergy = Math.max(
    0,
    Math.min(1, relativeSpeed / ORBITAL_DEBRIS_ENERGY_SPEED_REFERENCE),
  );

  // compute apparent combined radius so small impacts spawn fewer chunks than Planet impacts
  const primaryRadius = Math.max(0.5, primaryBody.radius);
  const secondaryRadius = Math.max(0.5, secondaryBody.radius);
  const combinedRadius = Math.cbrt(primaryRadius ** 3 + secondaryRadius ** 3);
  const sizeFactor = Math.max(
    0.2,
    Math.min(1.15, combinedRadius / ORBITAL_DEBRIS_REFERENCE_COMBINED_RADIUS),
  );

  const spawnCountSpan = ORBITAL_DEBRIS_SPAWN_COUNT_MAX - ORBITAL_DEBRIS_SPAWN_COUNT_MIN;
  const countDrive = Math.max(0, Math.min(1, sizeFactor * (0.65 + 0.35 * normalizedImpactEnergy)));
  const chunkCount = Math.min(
    ORBITAL_DEBRIS_SPAWN_COUNT_MAX,
    Math.max(
      ORBITAL_DEBRIS_SPAWN_COUNT_MIN,
      Math.round(ORBITAL_DEBRIS_SPAWN_COUNT_MIN + spawnCountSpan * countDrive),
    ),
  );

  // split chunks between both colliding bodies so each always contributes at least one fragment
  const primaryChunkCount = Math.max(
    1,
    Math.min(chunkCount - 1, Math.round(chunkCount * (0.35 + 0.3 * primaryMassFraction))),
  );
  const secondaryChunkCount = chunkCount - primaryChunkCount;

  // compute the impact origin between the bodies weighted by their radii
  const radiusSum = primaryRadius + secondaryRadius;
  const impactWeight = primaryRadius / radiusSum;
  const impactOriginX =
    primaryBody.position.x + (secondaryBody.position.x - primaryBody.position.x) * impactWeight;
  const impactOriginY =
    primaryBody.position.y + (secondaryBody.position.y - primaryBody.position.y) * impactWeight;

  const fallbackHeading =
    Math.hypot(centerOfMassVelocityX, centerOfMassVelocityY) > 1e-4
      ? Math.atan2(centerOfMassVelocityY, centerOfMassVelocityX)
      : relativeSpeed > 1e-4
        ? Math.atan2(relativeVelocityY, relativeVelocityX)
        : randomFunction() * Math.PI * 2;

  const primaryStreamHeading =
    Math.hypot(scratchPostVelocityPrimary.x, scratchPostVelocityPrimary.y) > 1e-4
      ? Math.atan2(scratchPostVelocityPrimary.y, scratchPostVelocityPrimary.x)
      : fallbackHeading;
  const secondaryStreamHeading =
    Math.hypot(scratchPostVelocitySecondary.x, scratchPostVelocitySecondary.y) > 1e-4
      ? Math.atan2(scratchPostVelocitySecondary.y, scratchPostVelocitySecondary.x)
      : fallbackHeading;

  const spawnRingRadius =
    Math.min(radiusSum * 0.5, Math.max(primaryRadius, secondaryRadius)) *
    ORBITAL_DEBRIS_SPAWN_RING_MARGIN;

  // allocate total burst mass proportional to each parent's mass fraction so momentum is exact
  const averageChunkFraction =
    (ORBITAL_DEBRIS_MASS_FRACTION_MIN + ORBITAL_DEBRIS_MASS_FRACTION_MAX) * 0.5;
  const totalBurstMass = totalMass * averageChunkFraction * chunkCount;
  const primaryStreamTargetMass = totalBurstMass * primaryMassFraction;
  const secondaryStreamTargetMass = totalBurstMass * secondaryMassFraction;

  // draw unnormalized chunk weights per stream and normalize to each stream's target mass
  let primaryRawWeightSum = 0;
  let secondaryRawWeightSum = 0;
  for (let burstIndex = 0; burstIndex < chunkCount; burstIndex++) {
    const isPrimaryStream = burstIndex < primaryChunkCount;
    scratchChunkIsPrimary[burstIndex] = isPrimaryStream ? 1 : 0;
    const rawWeight = 0.45 + randomFunction() * 1.1;
    scratchChunkMasses[burstIndex] = rawWeight;
    if (isPrimaryStream) {
      primaryRawWeightSum += rawWeight;
    } else {
      secondaryRawWeightSum += rawWeight;
    }
  }

  let minimumChunkMass = Infinity;
  let maximumChunkMass = 0;
  for (let burstIndex = 0; burstIndex < chunkCount; burstIndex++) {
    const isPrimaryStream = scratchChunkIsPrimary[burstIndex] === 1;
    const normalizedMass = isPrimaryStream
      ? (scratchChunkMasses[burstIndex] / primaryRawWeightSum) * primaryStreamTargetMass
      : (scratchChunkMasses[burstIndex] / secondaryRawWeightSum) * secondaryStreamTargetMass;
    scratchChunkMasses[burstIndex] = normalizedMass;
    if (normalizedMass < minimumChunkMass) {
      minimumChunkMass = normalizedMass;
    }
    if (normalizedMass > maximumChunkMass) {
      maximumChunkMass = normalizedMass;
    }
  }

  const cubeRootMinMass = Math.cbrt(minimumChunkMass);
  const cubeRootMaxMass = Math.cbrt(maximumChunkMass);
  const cubeRootSpan = Math.max(1e-6, cubeRootMaxMass - cubeRootMinMass);
  const coneSpan = ORBITAL_DEBRIS_LIGHT_CONE_HALF_ANGLE - ORBITAL_DEBRIS_HEAVY_CONE_HALF_ANGLE;

  scratchPlanetColor.set(primaryBody.color || '#cccccc');
  scratchCometColor.set(secondaryBody.color || '#88eeff');

  const baseImpulseSpeed = Math.max(20, relativeSpeed) * ORBITAL_DEBRIS_EJECTION_SPEED_FACTOR;
  const primaryScatterWeight = Math.max(
    ORBITAL_DEBRIS_MIN_OPPONENT_SCATTER_WEIGHT,
    secondaryMassFraction,
  );
  const secondaryScatterWeight = Math.max(
    ORBITAL_DEBRIS_MIN_OPPONENT_SCATTER_WEIGHT,
    primaryMassFraction,
  );

  let primaryMassSum = 0;
  let primaryImpulseSumX = 0;
  let primaryImpulseSumY = 0;
  let secondaryMassSum = 0;
  let secondaryImpulseSumX = 0;
  let secondaryImpulseSumY = 0;

  for (let burstIndex = 0; burstIndex < chunkCount; burstIndex++) {
    const isPrimaryStream = scratchChunkIsPrimary[burstIndex] === 1;
    const streamIndex = isPrimaryStream ? burstIndex : burstIndex - primaryChunkCount;
    const streamCount = isPrimaryStream ? primaryChunkCount : secondaryChunkCount;
    const streamHeading = isPrimaryStream ? primaryStreamHeading : secondaryStreamHeading;
    const streamScatterWeight = isPrimaryStream ? primaryScatterWeight : secondaryScatterWeight;

    scratchChunkBaseVelocityX[burstIndex] = isPrimaryStream
      ? scratchPostVelocityPrimary.x
      : scratchPostVelocitySecondary.x;
    scratchChunkBaseVelocityY[burstIndex] = isPrimaryStream
      ? scratchPostVelocityPrimary.y
      : scratchPostVelocitySecondary.y;

    const chunkMass = scratchChunkMasses[burstIndex];
    const massRatio = maximumChunkMass > 0 ? chunkMass / maximumChunkMass : 1;
    const coneWeight = Math.max(
      0,
      Math.min(1, (Math.cbrt(chunkMass) - cubeRootMinMass) / cubeRootSpan),
    );

    // derive each chunk's radius from its parent body's radius and stream mass share
    const parentRadius = isPrimaryStream ? primaryRadius : secondaryRadius;
    const streamTargetMass = isPrimaryStream ? primaryStreamTargetMass : secondaryStreamTargetMass;
    const streamMassShare = streamTargetMass > 0 ? chunkMass / streamTargetMass : 1 / streamCount;
    const rawChunkRadius =
      parentRadius * Math.cbrt(streamMassShare) * ORBITAL_DEBRIS_PARENT_RADIUS_SCALE;
    const maxAllowedParentRadius = Math.min(
      ORBITAL_DEBRIS_RADIUS_MAX,
      Math.max(ORBITAL_DEBRIS_RADIUS_MIN, parentRadius * ORBITAL_DEBRIS_PARENT_RADIUS_CAP_RATIO),
    );
    const chunkRadius = Math.max(
      ORBITAL_DEBRIS_RADIUS_MIN,
      Math.min(maxAllowedParentRadius, rawChunkRadius),
    );

    // heavier chunks stay in tighter forward cones; lighter shards fan out slightly wider
    const coneHalfAngle = ORBITAL_DEBRIS_HEAVY_CONE_HALF_ANGLE + (1.0 - coneWeight) * coneSpan;
    const normalizedSpread = streamCount > 1 ? (streamIndex / (streamCount - 1)) * 2 - 1 : 0;
    const angleJitter = (randomFunction() * 2 - 1) * (coneHalfAngle / Math.max(1, streamCount));
    const ejectionAngle = streamHeading + normalizedSpread * coneHalfAngle * 0.85 + angleJitter;

    // scale scatter gently by opponent mass ratio and inverse chunk mass
    const massImpulseScale =
      1.0 / Math.max(0.25, massRatio) ** ORBITAL_DEBRIS_MASS_IMPULSE_EXPONENT;
    const speedVariation = 0.75 + randomFunction() * 0.5;
    const scatterSpeed = baseImpulseSpeed * streamScatterWeight * massImpulseScale * speedVariation;
    const impulseX = Math.cos(ejectionAngle) * scatterSpeed;
    const impulseY = Math.sin(ejectionAngle) * scatterSpeed;

    scratchChunkRadii[burstIndex] = chunkRadius;
    scratchChunkAngles[burstIndex] = ejectionAngle;
    scratchChunkImpulseX[burstIndex] = impulseX;
    scratchChunkImpulseY[burstIndex] = impulseY;

    // tint each chunk primarily after its parent body with subtle cross-contamination
    scratchChunkColorBlend[burstIndex] = isPrimaryStream
      ? randomFunction() * 0.22
      : 0.78 + randomFunction() * 0.22;

    if (isPrimaryStream) {
      primaryMassSum += chunkMass;
      primaryImpulseSumX += chunkMass * impulseX;
      primaryImpulseSumY += chunkMass * impulseY;
    } else {
      secondaryMassSum += chunkMass;
      secondaryImpulseSumX += chunkMass * impulseX;
      secondaryImpulseSumY += chunkMass * impulseY;
    }
  }

  // subtract each stream's own mass-weighted mean scatter so total momentum is strictly conserved
  const meanPrimaryImpulseX = primaryMassSum > 0 ? primaryImpulseSumX / primaryMassSum : 0;
  const meanPrimaryImpulseY = primaryMassSum > 0 ? primaryImpulseSumY / primaryMassSum : 0;
  const meanSecondaryImpulseX = secondaryMassSum > 0 ? secondaryImpulseSumX / secondaryMassSum : 0;
  const meanSecondaryImpulseY = secondaryMassSum > 0 ? secondaryImpulseSumY / secondaryMassSum : 0;
  const maxSpeedSquared = SOLAR_SYSTEM_VELOCITY_MAX * SOLAR_SYSTEM_VELOCITY_MAX;

  for (let burstIndex = 0; burstIndex < chunkCount; burstIndex++) {
    const isPrimaryStream = scratchChunkIsPrimary[burstIndex] === 1;
    const slotIndex = reserveChunkSlot(pool);
    const twoOffset = slotIndex * 2;
    const threeOffset = slotIndex * 3;
    const ejectionAngle = scratchChunkAngles[burstIndex];
    const radialJitter = spawnRingRadius * (0.55 + randomFunction() * 0.65);

    const spawnPositionX = impactOriginX + Math.cos(ejectionAngle) * radialJitter;
    const spawnPositionY = impactOriginY + Math.sin(ejectionAngle) * radialJitter;

    const meanImpulseX = isPrimaryStream ? meanPrimaryImpulseX : meanSecondaryImpulseX;
    const meanImpulseY = isPrimaryStream ? meanPrimaryImpulseY : meanSecondaryImpulseY;
    let finalVelocityX =
      scratchChunkBaseVelocityX[burstIndex] + scratchChunkImpulseX[burstIndex] - meanImpulseX;
    let finalVelocityY =
      scratchChunkBaseVelocityY[burstIndex] + scratchChunkImpulseY[burstIndex] - meanImpulseY;

    // enforce global velocity cap matching Comets and the Spaceship
    const speedSquared = finalVelocityX * finalVelocityX + finalVelocityY * finalVelocityY;
    if (speedSquared > maxSpeedSquared) {
      const speedScale = SOLAR_SYSTEM_VELOCITY_MAX / Math.sqrt(speedSquared);
      finalVelocityX *= speedScale;
      finalVelocityY *= speedScale;
    }

    pool.positions[twoOffset] = spawnPositionX;
    pool.positions[twoOffset + 1] = spawnPositionY;
    pool.previousPositions[twoOffset] = spawnPositionX;
    pool.previousPositions[twoOffset + 1] = spawnPositionY;
    pool.velocities[twoOffset] = finalVelocityX;
    pool.velocities[twoOffset + 1] = finalVelocityY;
    pool.masses[slotIndex] = scratchChunkMasses[burstIndex];
    pool.sunGravityScales[slotIndex] = isPrimaryStream
      ? primarySunGravityScale
      : secondarySunGravityScale;
    pool.radii[slotIndex] = scratchChunkRadii[burstIndex];

    pool.rotations[threeOffset] = randomFunction() * Math.PI * 2;
    pool.rotations[threeOffset + 1] = randomFunction() * Math.PI * 2;
    pool.rotations[threeOffset + 2] = randomFunction() * Math.PI * 2;
    pool.spinRates[threeOffset] = (randomFunction() * 2 - 1) * ORBITAL_DEBRIS_SPIN_MAX;
    pool.spinRates[threeOffset + 1] = (randomFunction() * 2 - 1) * ORBITAL_DEBRIS_SPIN_MAX;
    pool.spinRates[threeOffset + 2] = (randomFunction() * 2 - 1) * ORBITAL_DEBRIS_SPIN_MAX;

    scratchBlendedColor
      .copy(scratchPlanetColor)
      .lerp(scratchCometColor, scratchChunkColorBlend[burstIndex])
      // desaturate slightly toward natural stone grey so lit rocky chunks look grounded
      .lerp(scratchNeutralStoneColor, ORBITAL_DEBRIS_COLOR_DESATURATION)
      .multiplyScalar(ORBITAL_DEBRIS_COLOR_BRIGHTNESS);
    pool.colors[threeOffset] = scratchBlendedColor.r;
    pool.colors[threeOffset + 1] = scratchBlendedColor.g;
    pool.colors[threeOffset + 2] = scratchBlendedColor.b;
    pool.colorHexes[slotIndex] = `#${scratchBlendedColor.getHexString()}`;

    // bias shape selection so most chunks use concave cratered or notched silhouettes
    const shapeRoll = randomFunction();
    if (shapeRoll < ORBITAL_DEBRIS_CONCAVE_VARIANT_PROBABILITY) {
      pool.shapeVariants[slotIndex] =
        shapeRoll < ORBITAL_DEBRIS_CONCAVE_VARIANT_PROBABILITY * 0.5 ? 1 : 2;
    } else {
      pool.shapeVariants[slotIndex] = 0;
    }

    // assign normalized non-uniform aspect ratios so chunks never look like uniform clones
    const aspectSpan = ORBITAL_DEBRIS_ASPECT_SCALE_MAX - ORBITAL_DEBRIS_ASPECT_SCALE_MIN;
    const rawScaleX = ORBITAL_DEBRIS_ASPECT_SCALE_MIN + randomFunction() * aspectSpan;
    const rawScaleY = ORBITAL_DEBRIS_ASPECT_SCALE_MIN + randomFunction() * aspectSpan;
    const rawScaleZ = ORBITAL_DEBRIS_ASPECT_SCALE_MIN + randomFunction() * aspectSpan;
    const geometricMean = Math.cbrt(rawScaleX * rawScaleY * rawScaleZ) || 1;
    pool.scaleFactors[threeOffset] = rawScaleX / geometricMean;
    pool.scaleFactors[threeOffset + 1] = rawScaleY / geometricMean;
    pool.scaleFactors[threeOffset + 2] = rawScaleZ / geometricMean;

    pool.spawnSequence[slotIndex] = pool.nextSpawnSequence;
    pool.nextSpawnSequence++;
  }

  return chunkCount;
}

/**
 * Advances all active orbital debris chunks under Newtonian Sun and active planet gravity
 *
 * Uses symplectic Euler integration matching Comets, consumes chunks hitting the Sun (summing
 * their mass into outEvents.sunConsumedMass), shatters chunks hitting active Planets or Comets
 * without damaging the struck body, and removes outbound chunks past escapeBoundaryRadius.
 * @param pool - target orbital debris pool
 * @param sunPosition - world position of the Sun
 * @param sunRadius - current physical radius of the Sun
 * @param sunMass - current mass of the Sun
 * @param allBodies - full celestial body array for collision checks and fallback gravity
 * @param annihilatedPlanets - set of already Annihilated body indices
 * @param gravitySources - pre-packed active planet gravity sources buffer
 * @param escapeBoundaryRadius - outer radial distance beyond which outbound chunks are removed
 * @param deltaSeconds - fixed physics step duration in seconds
 * @param outEvents - reusable event output container mutated in place
 */
export function stepOrbitalDebrisPool(
  pool: OrbitalDebrisPool,
  sunPosition: Vector3,
  sunRadius: number,
  sunMass: number,
  allBodies: CelestialBodyData[],
  annihilatedPlanets: Set<number>,
  gravitySources: CometGravitySources | undefined,
  escapeBoundaryRadius: number,
  deltaSeconds: number,
  outEvents: OrbitalDebrisStepEvents,
): void {
  outEvents.sunConsumedMass = 0;
  outEvents.impactPositionsX.length = 0;
  outEvents.impactPositionsY.length = 0;
  outEvents.impactVelocitiesX.length = 0;
  outEvents.impactVelocitiesY.length = 0;
  outEvents.impactRadii.length = 0;
  outEvents.impactColors.length = 0;

  if (pool.activeCount === 0 || deltaSeconds <= 0) {
    return;
  }

  const maxSpeedSquared = SOLAR_SYSTEM_VELOCITY_MAX * SOLAR_SYSTEM_VELOCITY_MAX;
  const escapeBoundaryRadiusSquared = escapeBoundaryRadius * escapeBoundaryRadius;
  let chunkIndex = 0;

  while (chunkIndex < pool.activeCount) {
    const twoOffset = chunkIndex * 2;
    const threeOffset = chunkIndex * 3;
    const currentPositionX = pool.positions[twoOffset];
    const currentPositionY = pool.positions[twoOffset + 1];

    // preserve previous tick position for smooth render interpolation
    pool.previousPositions[twoOffset] = currentPositionX;
    pool.previousPositions[twoOffset + 1] = currentPositionY;

    computeCometGravityAcceleration(
      currentPositionX,
      currentPositionY,
      sunPosition,
      sunMass * pool.sunGravityScales[chunkIndex],
      allBodies,
      annihilatedPlanets,
      scratchAcceleration,
      gravitySources,
    );

    let nextVelocityX = pool.velocities[twoOffset] + scratchAcceleration.x * deltaSeconds;
    let nextVelocityY = pool.velocities[twoOffset + 1] + scratchAcceleration.y * deltaSeconds;

    // clamp speed to the global simulation cap
    const speedSquared = nextVelocityX * nextVelocityX + nextVelocityY * nextVelocityY;
    if (speedSquared > maxSpeedSquared) {
      const speedScale = SOLAR_SYSTEM_VELOCITY_MAX / Math.sqrt(speedSquared);
      nextVelocityX *= speedScale;
      nextVelocityY *= speedScale;
    }

    const nextPositionX = currentPositionX + nextVelocityX * deltaSeconds;
    const nextPositionY = currentPositionY + nextVelocityY * deltaSeconds;
    const chunkRadius = pool.radii[chunkIndex];

    // check Sun consumption first and accumulate swallowed mass
    const sunDeltaX = nextPositionX - sunPosition.x;
    const sunDeltaY = nextPositionY - sunPosition.y;
    const sunDistanceSquared = sunDeltaX * sunDeltaX + sunDeltaY * sunDeltaY;
    const sunCollisionRadius = sunRadius + chunkRadius;
    if (sunDistanceSquared <= sunCollisionRadius * sunCollisionRadius) {
      outEvents.sunConsumedMass += pool.masses[chunkIndex];
      outEvents.impactPositionsX.push(nextPositionX);
      outEvents.impactPositionsY.push(nextPositionY);
      outEvents.impactVelocitiesX.push(nextVelocityX);
      outEvents.impactVelocitiesY.push(nextVelocityY);
      outEvents.impactRadii.push(chunkRadius);
      outEvents.impactColors.push(pool.colorHexes[chunkIndex]);
      removeOrbitalDebrisChunk(pool, chunkIndex);
      continue;
    }

    // check collisions against active Planets and Comets (shattering only the debris chunk)
    let shatteredAgainstBody = false;
    for (let bodyIndex = 1; bodyIndex < allBodies.length; bodyIndex++) {
      const body = allBodies[bodyIndex];
      if (body.isSun || body.isDormant || annihilatedPlanets.has(bodyIndex)) {
        continue;
      }
      const bodyDeltaX = nextPositionX - body.position.x;
      const bodyDeltaY = nextPositionY - body.position.y;
      const collisionRadius = body.radius + chunkRadius;
      if (bodyDeltaX * bodyDeltaX + bodyDeltaY * bodyDeltaY <= collisionRadius * collisionRadius) {
        outEvents.impactPositionsX.push(nextPositionX);
        outEvents.impactPositionsY.push(nextPositionY);
        outEvents.impactVelocitiesX.push(nextVelocityX);
        outEvents.impactVelocitiesY.push(nextVelocityY);
        outEvents.impactRadii.push(chunkRadius);
        outEvents.impactColors.push(pool.colorHexes[chunkIndex]);
        removeOrbitalDebrisChunk(pool, chunkIndex);
        shatteredAgainstBody = true;
        break;
      }
    }
    if (shatteredAgainstBody) {
      continue;
    }

    // remove outbound chunks once they escape past the outer boundary
    const radialDot = sunDeltaX * nextVelocityX + sunDeltaY * nextVelocityY;
    if (sunDistanceSquared > escapeBoundaryRadiusSquared && radialDot > 0) {
      removeOrbitalDebrisChunk(pool, chunkIndex);
      continue;
    }

    pool.positions[twoOffset] = nextPositionX;
    pool.positions[twoOffset + 1] = nextPositionY;
    pool.velocities[twoOffset] = nextVelocityX;
    pool.velocities[twoOffset + 1] = nextVelocityY;

    pool.rotations[threeOffset] += pool.spinRates[threeOffset] * deltaSeconds;
    pool.rotations[threeOffset + 1] += pool.spinRates[threeOffset + 1] * deltaSeconds;
    pool.rotations[threeOffset + 2] += pool.spinRates[threeOffset + 2] * deltaSeconds;

    chunkIndex++;
  }
}

/**
 * Predicts a single orbital debris chunk's short forward trajectory relative to the Sun
 *
 * Reuses predictCometTrajectory through a hoisted scratch body descriptor to avoid duplicate math.
 * @param pool - target orbital debris pool
 * @param chunkIndex - index of the active chunk to predict
 * @param allBodies - full celestial body array containing the Sun and active planets
 * @param annihilatedPlanets - set of already Annihilated body indices
 * @param segmentCount - maximum number of forward segments to integrate
 * @param durationSeconds - total physics lookahead duration in seconds
 * @param outPointsXY - pre-allocated Float32Array of length >= (segmentCount + 1) * 2
 */
export function predictOrbitalDebrisTrajectory(
  pool: OrbitalDebrisPool,
  chunkIndex: number,
  allBodies: CelestialBodyData[],
  annihilatedPlanets: Set<number> | undefined,
  segmentCount: number,
  durationSeconds: number,
  outPointsXY: Float32Array,
): number {
  if (chunkIndex < 0 || chunkIndex >= pool.activeCount) {
    return 0;
  }
  const twoOffset = chunkIndex * 2;
  scratchPredictionBody.position.set(pool.positions[twoOffset], pool.positions[twoOffset + 1], 0);
  scratchPredictionBody.velocity.set(pool.velocities[twoOffset], pool.velocities[twoOffset + 1], 0);
  scratchPredictionBody.radius = pool.radii[chunkIndex];
  scratchPredictionBody.atmosphereRadius = pool.radii[chunkIndex];
  scratchPredictionBody.crashRadius = pool.radii[chunkIndex];

  return predictCometTrajectory(
    scratchPredictionBody,
    allBodies,
    annihilatedPlanets,
    segmentCount,
    durationSeconds,
    outPointsXY,
    pool.sunGravityScales[chunkIndex],
  );
}

/**
 * Finds the first active orbital debris chunk colliding with the Spaceship
 * @param pool - target orbital debris pool
 * @param spaceshipPosition - current world position of the Spaceship
 * @param crashBuffer - additional surface crash buffer added to each chunk radius
 */
export function findSpaceshipOrbitalDebrisCollision(
  pool: OrbitalDebrisPool,
  spaceshipPosition: Vector3,
  crashBuffer: number,
): number {
  for (let chunkIndex = 0; chunkIndex < pool.activeCount; chunkIndex++) {
    const twoOffset = chunkIndex * 2;
    const deltaX = spaceshipPosition.x - pool.positions[twoOffset];
    const deltaY = spaceshipPosition.y - pool.positions[twoOffset + 1];
    const collisionRadius = pool.radii[chunkIndex] + crashBuffer;
    if (deltaX * deltaX + deltaY * deltaY <= collisionRadius * collisionRadius) {
      return chunkIndex;
    }
  }
  return -1;
}
