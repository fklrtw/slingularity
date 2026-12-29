import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  ORBITAL_DEBRIS_ARC_SEGMENTS,
  ORBITAL_DEBRIS_RADIUS_MAX,
  ORBITAL_DEBRIS_RADIUS_MIN,
  ORBITAL_DEBRIS_SPAWN_COUNT_MAX,
  ORBITAL_DEBRIS_SPAWN_COUNT_MIN,
} from '../entities/orbital-debris.config';
import type { CelestialBodyData } from '../entities/planet';
import { SOLAR_SYSTEM_VELOCITY_MAX } from '../entities/solar-system.config';
import { PHYSICS_SUN_MASS } from '../entities/sun.config';
import { seededRandom } from '../utils/random';
import {
  clearOrbitalDebrisPool,
  createOrbitalDebrisPool,
  createOrbitalDebrisStepEvents,
  findSpaceshipOrbitalDebrisCollision,
  predictOrbitalDebrisTrajectory,
  removeOrbitalDebrisChunk,
  spawnCollisionOrbitalDebris,
  stepOrbitalDebrisPool,
} from './orbital-debris-physics';
import { createCometGravitySources, populateCometGravitySources } from './solar-system-physics';

/**
 * Helper to create a minimal celestial body descriptor for orbital debris tests
 * @param overrides - fields overriding the default body values
 */
function createTestBody(overrides: Partial<CelestialBodyData>): CelestialBodyData {
  return {
    id: 'body',
    position: new Vector3(0, 0, 0),
    velocity: new Vector3(0, 0, 0),
    mass: 1000,
    radius: 10,
    atmosphereRadius: 20,
    crashRadius: 10.5,
    color: '#88aaff',
    ...overrides,
  };
}

describe('orbital-debris-physics', () => {
  it('spawns 4 to 10 velocity- and mass-dependent chunks and conserves linear momentum', () => {
    const pool = createOrbitalDebrisPool(24);
    const planetBody = createTestBody({
      id: 'planet-1',
      position: new Vector3(120, 0, 0),
      velocity: new Vector3(0, 30, 0),
      mass: 3000,
      radius: 10,
      color: '#ff6644',
      isPlanet: true,
    });
    const cometBody = createTestBody({
      id: 'comet-1',
      position: new Vector3(132, 0, 0),
      velocity: new Vector3(-280, -40, 0),
      mass: 500,
      radius: 4,
      color: '#00ffff',
      isComet: true,
    });

    const spawnedCount = spawnCollisionOrbitalDebris(pool, planetBody, cometBody, seededRandom(42));
    expect(spawnedCount).toBeGreaterThanOrEqual(ORBITAL_DEBRIS_SPAWN_COUNT_MIN);
    expect(spawnedCount).toBeLessThanOrEqual(ORBITAL_DEBRIS_SPAWN_COUNT_MAX);
    expect(pool.activeCount).toBe(spawnedCount);

    // verify mix of convex/concave shape variants and non-uniform normalized aspect scales
    let concaveCount = 0;
    for (let chunkIndex = 0; chunkIndex < pool.activeCount; chunkIndex++) {
      const variant = pool.shapeVariants[chunkIndex];
      expect(variant).toBeGreaterThanOrEqual(0);
      expect(variant).toBeLessThanOrEqual(2);
      if (variant === 1 || variant === 2) {
        concaveCount++;
      }
      const scaleOffset = chunkIndex * 3;
      const product =
        pool.scaleFactors[scaleOffset] *
        pool.scaleFactors[scaleOffset + 1] *
        pool.scaleFactors[scaleOffset + 2];
      expect(product).toBeCloseTo(1, 3);
    }
    expect(concaveCount).toBeGreaterThan(0);

    // verify mass-weighted average velocity matches the real center-of-mass velocity
    const totalParentMass = planetBody.mass + cometBody.mass;
    const expectedCenterVelocityX =
      (planetBody.mass * planetBody.velocity.x + cometBody.mass * cometBody.velocity.x) /
      totalParentMass;
    const expectedCenterVelocityY =
      (planetBody.mass * planetBody.velocity.y + cometBody.mass * cometBody.velocity.y) /
      totalParentMass;

    let chunkMassSum = 0;
    let momentumSumX = 0;
    let momentumSumY = 0;
    for (let chunkIndex = 0; chunkIndex < pool.activeCount; chunkIndex++) {
      const twoOffset = chunkIndex * 2;
      const chunkMass = pool.masses[chunkIndex];
      const chunkRadius = pool.radii[chunkIndex];
      expect(chunkMass).toBeGreaterThan(0);
      expect(chunkRadius).toBeGreaterThanOrEqual(ORBITAL_DEBRIS_RADIUS_MIN - 1e-5);
      expect(chunkRadius).toBeLessThanOrEqual(ORBITAL_DEBRIS_RADIUS_MAX + 1e-5);
      expect(
        Math.hypot(pool.velocities[twoOffset], pool.velocities[twoOffset + 1]),
      ).toBeLessThanOrEqual(SOLAR_SYSTEM_VELOCITY_MAX + 1e-6);

      chunkMassSum += chunkMass;
      momentumSumX += chunkMass * pool.velocities[twoOffset];
      momentumSumY += chunkMass * pool.velocities[twoOffset + 1];
    }

    expect(momentumSumX / chunkMassSum).toBeCloseTo(expectedCenterVelocityX, 3);
    expect(momentumSumY / chunkMassSum).toBeCloseTo(expectedCenterVelocityY, 3);

    // lighter chunks should have larger average speed deviation from center-of-mass than heavier chunks
    let heaviestIndex = 0;
    let lightestIndex = 0;
    for (let chunkIndex = 1; chunkIndex < pool.activeCount; chunkIndex++) {
      if (pool.masses[chunkIndex] > pool.masses[heaviestIndex]) {
        heaviestIndex = chunkIndex;
      }
      if (pool.masses[chunkIndex] < pool.masses[lightestIndex]) {
        lightestIndex = chunkIndex;
      }
    }
    const heaviestSpeedOffset = Math.hypot(
      pool.velocities[heaviestIndex * 2] - expectedCenterVelocityX,
      pool.velocities[heaviestIndex * 2 + 1] - expectedCenterVelocityY,
    );
    const lightestSpeedOffset = Math.hypot(
      pool.velocities[lightestIndex * 2] - expectedCenterVelocityX,
      pool.velocities[lightestIndex * 2 + 1] - expectedCenterVelocityY,
    );
    expect(lightestSpeedOffset).toBeGreaterThan(heaviestSpeedOffset);
  });

  it('keeps debris chunks directionally coherent along both parent post-impact trajectories', () => {
    const pool = createOrbitalDebrisPool(24);
    const heavyComet = createTestBody({
      id: 'comet-heavy',
      position: new Vector3(120, 0, 0),
      velocity: new Vector3(0, 320, 0),
      mass: 800,
      radius: 4,
      color: '#00ffff',
      isComet: true,
    });
    const lightSpaceship = createTestBody({
      id: 'spaceship-light',
      position: new Vector3(124, -1, 0),
      velocity: new Vector3(-220, 80, 0),
      mass: 40,
      radius: 2,
      color: '#b85444',
    });

    const spawnedCount = spawnCollisionOrbitalDebris(
      pool,
      heavyComet,
      lightSpaceship,
      seededRandom(99),
    );
    expect(spawnedCount).toBeGreaterThanOrEqual(ORBITAL_DEBRIS_SPAWN_COUNT_MIN);

    // every chunk from the heavy Comet stream should keep traveling predominantly in +Y
    let cometAlignedCount = 0;
    for (let chunkIndex = 0; chunkIndex < pool.activeCount; chunkIndex++) {
      const twoOffset = chunkIndex * 2;
      const velocityX = pool.velocities[twoOffset];
      const velocityY = pool.velocities[twoOffset + 1];
      if (velocityY > 250 && Math.abs(velocityX) < 120) {
        cometAlignedCount++;
      }
      // no chunk should reverse wildly backward into -Y
      expect(velocityY).toBeGreaterThan(0);
    }
    expect(cometAlignedCount).toBeGreaterThan(0);
  });

  it('spawns fewer and smaller debris chunks for Spaceship-Comet than Comet-Planet impacts', () => {
    const planetCometPool = createOrbitalDebrisPool(24);
    const spaceshipCometPool = createOrbitalDebrisPool(24);

    const planetBody = createTestBody({
      id: 'planet',
      position: new Vector3(120, 0, 0),
      velocity: new Vector3(0, 40, 0),
      mass: 3200,
      radius: 10,
      color: '#ff6644',
      isPlanet: true,
    });
    const cometBody = createTestBody({
      id: 'comet',
      position: new Vector3(130, 0, 0),
      velocity: new Vector3(-280, 0, 0),
      mass: 440,
      radius: 3.5,
      color: '#00ffff',
      isComet: true,
    });
    const spaceshipBody = createTestBody({
      id: 'spaceship',
      position: new Vector3(134, 0, 0),
      velocity: new Vector3(40, 0, 0),
      mass: 60,
      radius: 2.0,
      color: '#b85444',
    });

    const planetCometCount = spawnCollisionOrbitalDebris(
      planetCometPool,
      planetBody,
      cometBody,
      seededRandom(77),
    );
    const spaceshipCometCount = spawnCollisionOrbitalDebris(
      spaceshipCometPool,
      cometBody,
      spaceshipBody,
      seededRandom(77),
    );

    expect(spaceshipCometCount).toBeLessThan(planetCometCount);

    let maxPlanetCometRadius = 0;
    for (let chunkIndex = 0; chunkIndex < planetCometPool.activeCount; chunkIndex++) {
      if (planetCometPool.radii[chunkIndex] > maxPlanetCometRadius) {
        maxPlanetCometRadius = planetCometPool.radii[chunkIndex];
      }
    }

    let maxSpaceshipCometRadius = 0;
    for (let chunkIndex = 0; chunkIndex < spaceshipCometPool.activeCount; chunkIndex++) {
      const chunkRadius = spaceshipCometPool.radii[chunkIndex];
      if (chunkRadius > maxSpaceshipCometRadius) {
        maxSpaceshipCometRadius = chunkRadius;
      }
      // every Spaceship–Comet chunk must remain strictly smaller than the Comet itself
      expect(chunkRadius).toBeLessThan(cometBody.radius);
    }

    expect(maxSpaceshipCometRadius).toBeLessThan(maxPlanetCometRadius);
  });

  it('keeps debris orbiting along the Planet path on prograde Comet-Planet impacts', () => {
    const pool = createOrbitalDebrisPool(24);
    const sunBody = createTestBody({
      id: 'sun',
      position: new Vector3(0, 0, 0),
      mass: PHYSICS_SUN_MASS,
      radius: 15,
      isSun: true,
    });
    const planetBody = createTestBody({
      id: 'planet',
      position: new Vector3(120, 0, 0),
      // slow analytical planet velocity (omega = 0.25 -> 30 units/s)
      velocity: new Vector3(0, 30, 0),
      mass: 3200,
      radius: 10,
      semiMajorAxis: 120,
      color: '#ff6644',
      isPlanet: true,
    });
    const progradeComet = createTestBody({
      id: 'comet',
      position: new Vector3(126, 0, 0),
      // traveling in roughly the same counter-clockwise (+Y) direction as the Planet
      velocity: new Vector3(-20, 360, 0),
      mass: 440,
      radius: 3.5,
      color: '#00ffff',
      isComet: true,
    });

    spawnCollisionOrbitalDebris(
      pool,
      planetBody,
      progradeComet,
      seededRandom(55),
      sunBody.position,
      sunBody.mass,
    );
    expect(pool.activeCount).toBeGreaterThanOrEqual(ORBITAL_DEBRIS_SPAWN_COUNT_MIN);

    // heavy Planet-stream chunks must stay calm rather than jumping to full Comet speed
    let calmPlanetChunkCount = 0;
    for (let chunkIndex = 0; chunkIndex < pool.activeCount; chunkIndex++) {
      const twoOffset = chunkIndex * 2;
      const chunkSpeed = Math.hypot(pool.velocities[twoOffset], pool.velocities[twoOffset + 1]);
      if (chunkSpeed < 120 && pool.sunGravityScales[chunkIndex] < 1.0) {
        calmPlanetChunkCount++;
      }
    }
    expect(calmPlanetChunkCount).toBeGreaterThan(0);

    // step debris forward under Sun gravity alone (both parent bodies annihilated)
    const stepEvents = createOrbitalDebrisStepEvents();
    const annihilatedSet = new Set<number>([1, 2]);
    const allBodies = [sunBody, planetBody, progradeComet];
    let totalSunConsumedMass = 0;
    for (let stepIndex = 0; stepIndex < 120; stepIndex++) {
      stepOrbitalDebrisPool(
        pool,
        sunBody.position,
        sunBody.radius,
        sunBody.mass,
        allBodies,
        annihilatedSet,
        undefined,
        650,
        1 / 60,
        stepEvents,
      );
      totalSunConsumedMass += stepEvents.sunConsumedMass;
    }

    // none of the prograde debris chunks should stall and plunge into the Sun
    expect(totalSunConsumedMass).toBe(0);
    expect(pool.activeCount).toBeGreaterThan(0);
  });

  it('evicts the oldest chunk when pool capacity is reached', () => {
    const pool = createOrbitalDebrisPool(6);
    const planetBody = createTestBody({
      id: 'planet',
      position: new Vector3(100, 0, 0),
      velocity: new Vector3(0, 20, 0),
      mass: 2500,
      isPlanet: true,
    });
    const cometBody = createTestBody({
      id: 'comet',
      position: new Vector3(110, 0, 0),
      velocity: new Vector3(-200, 0, 0),
      mass: 400,
      isComet: true,
    });

    spawnCollisionOrbitalDebris(pool, planetBody, cometBody, seededRandom(1));
    expect(pool.activeCount).toBe(6);

    const sequenceBefore = pool.nextSpawnSequence;
    spawnCollisionOrbitalDebris(pool, planetBody, cometBody, seededRandom(2));
    expect(pool.activeCount).toBe(6);
    expect(pool.nextSpawnSequence).toBeGreaterThan(sequenceBefore);

    // every retained chunk should belong to the newer burst sequence
    for (let chunkIndex = 0; chunkIndex < pool.activeCount; chunkIndex++) {
      expect(pool.spawnSequence[chunkIndex]).toBeGreaterThanOrEqual(sequenceBefore - 2);
    }
  });

  it('integrates curved orbits under Sun and active planet gravity and handles Sun consumption', () => {
    const pool = createOrbitalDebrisPool(8);
    const sunBody = createTestBody({
      id: 'sun',
      position: new Vector3(0, 0, 0),
      mass: 20000,
      radius: 15,
      isSun: true,
    });
    const activePlanet = createTestBody({
      id: 'p1',
      position: new Vector3(200, 0, 0),
      mass: 3000,
      radius: 10,
      isPlanet: true,
    });
    const allBodies = [sunBody, activePlanet];
    const annihilatedPlanets = new Set<number>();
    const gravitySources = createCometGravitySources(4);
    populateCometGravitySources(allBodies, annihilatedPlanets, gravitySources);
    const stepEvents = createOrbitalDebrisStepEvents();

    // chunk 0: orbiting safely around the Sun
    pool.activeCount = 2;
    pool.positions[0] = 100;
    pool.positions[1] = 0;
    pool.previousPositions[0] = 100;
    pool.previousPositions[1] = 0;
    pool.velocities[0] = 0;
    pool.velocities[1] = 350;
    pool.masses[0] = 150;
    pool.radii[0] = 2;
    pool.rotations[0] = 0;
    pool.spinRates[0] = 1;

    // chunk 1: plunging directly into the Sun
    pool.positions[2] = 16.5;
    pool.positions[3] = 0;
    pool.previousPositions[2] = 16.5;
    pool.previousPositions[3] = 0;
    pool.velocities[2] = -200;
    pool.velocities[3] = 0;
    pool.masses[1] = 225;
    pool.radii[1] = 2;
    pool.colorHexes[1] = '#ffcc88';

    stepOrbitalDebrisPool(
      pool,
      sunBody.position,
      sunBody.radius,
      sunBody.mass,
      allBodies,
      annihilatedPlanets,
      gravitySources,
      600,
      0.01,
      stepEvents,
    );

    // Sun-bound chunk consumed and swapped out; orbiting chunk remains and curves inward
    expect(pool.activeCount).toBe(1);
    expect(stepEvents.sunConsumedMass).toBeCloseTo(225, 5);
    expect(stepEvents.impactPositionsX.length).toBe(1);
    expect(pool.velocities[0]).toBeLessThan(0);
    expect(pool.rotations[0]).toBeCloseTo(0.01, 5);
  });

  it('shatters chunks hitting active planets and removes outbound escaped chunks', () => {
    const pool = createOrbitalDebrisPool(8);
    const sunBody = createTestBody({ id: 'sun', radius: 10, isSun: true });
    const activePlanet = createTestBody({
      id: 'p1',
      position: new Vector3(150, 0, 0),
      radius: 10,
      isPlanet: true,
    });
    const allBodies = [sunBody, activePlanet];
    const annihilatedPlanets = new Set<number>();
    const stepEvents = createOrbitalDebrisStepEvents();

    pool.activeCount = 2;
    // chunk 0: hits active planet
    pool.positions[0] = 140;
    pool.positions[1] = 0;
    pool.velocities[0] = 200;
    pool.velocities[1] = 0;
    pool.masses[0] = 100;
    pool.radii[0] = 2;

    // chunk 1: outbound past escape boundary
    pool.positions[2] = 650;
    pool.positions[3] = 0;
    pool.velocities[2] = 200;
    pool.velocities[3] = 0;
    pool.masses[1] = 50;
    pool.radii[1] = 1.5;

    stepOrbitalDebrisPool(
      pool,
      sunBody.position,
      sunBody.radius,
      sunBody.mass,
      allBodies,
      annihilatedPlanets,
      undefined,
      600,
      0.01,
      stepEvents,
    );

    expect(pool.activeCount).toBe(0);
    expect(stepEvents.sunConsumedMass).toBe(0);
    expect(stepEvents.impactPositionsX.length).toBe(1);
  });

  it('detects Spaceship collisions, predicts curved arcs, and clears cleanly', () => {
    const pool = createOrbitalDebrisPool(4);
    pool.activeCount = 1;
    pool.positions[0] = 100;
    pool.positions[1] = 0;
    pool.velocities[0] = 0;
    pool.velocities[1] = 250;
    pool.masses[0] = 120;
    pool.radii[0] = 2.0;

    expect(findSpaceshipOrbitalDebrisCollision(pool, new Vector3(102.2, 0, 0), 0.5)).toBe(0);
    expect(findSpaceshipOrbitalDebrisCollision(pool, new Vector3(105, 0, 0), 0.5)).toBe(-1);

    const sunBody = createTestBody({ id: 'sun', radius: 10, mass: 20000, isSun: true });
    const outPointsXY = new Float32Array((ORBITAL_DEBRIS_ARC_SEGMENTS + 1) * 2);
    const validSegments = predictOrbitalDebrisTrajectory(
      pool,
      0,
      [sunBody],
      new Set(),
      ORBITAL_DEBRIS_ARC_SEGMENTS,
      0.55,
      outPointsXY,
    );
    expect(validSegments).toBe(ORBITAL_DEBRIS_ARC_SEGMENTS);
    // trajectory should curve inward toward the Sun (X < 100)
    expect(outPointsXY[validSegments * 2]).toBeLessThan(100);

    removeOrbitalDebrisChunk(pool, 0);
    expect(pool.activeCount).toBe(0);

    pool.activeCount = 1;
    clearOrbitalDebrisPool(pool);
    expect(pool.activeCount).toBe(0);
    expect(pool.nextSpawnSequence).toBe(0);
  });
});
