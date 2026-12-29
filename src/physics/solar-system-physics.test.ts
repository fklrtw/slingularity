import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { CelestialBodyData } from '../entities/planet';
import {
  SOLAR_SYSTEM_COMET_MIN_PERIAPSIS,
  SOLAR_SYSTEM_COMET_OMEGA,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN,
  SOLAR_SYSTEM_PLANET_OMEGA,
} from '../entities/solar-system.config';
import { PHYSICS_SUN_MASS } from '../entities/sun.config';
import {
  type AnnihilationResult,
  advancePhysicsAccumulator,
  type CollisionImpactResult,
  calculatePlanetNextState,
  checkAnnihilationCollisions,
  computeCollisionConeVelocity,
  computeCollisionImpactKinematics,
  computeCometGravityAcceleration,
  configureInterstellarCometPass,
  createCometGravitySources,
  getCometEllipticalInitialState,
  getCometSunGravitationalParameter,
  getHyperbolicOrbitState,
  getPlanetOrbitState,
  populateCometGravitySources,
  predictCometTrajectory,
} from './solar-system-physics';

function checkAnnihilationCollisionsHelper(
  planets: CelestialBodyData[],
  annihilatedPlanets: Set<number>,
  annihilatedRings: Set<number>,
) {
  const result: AnnihilationResult = { annihilatedPlanets: [], annihilatedRings: [] };
  checkAnnihilationCollisions(planets, annihilatedPlanets, annihilatedRings, result);
  return result;
}
describe('Celestial Physics (via solar-system-physics)', () => {
  describe('calculatePlanetNextState', () => {
    it('should follow elliptical parameters and use simplified constant speed', () => {
      const expectedOmega = SOLAR_SYSTEM_PLANET_OMEGA;
      const planet: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(),
        velocity: new Vector3(),
        currentAngle: 0,
        semiMajorAxis: 100,
        semiMinorAxis: 100,
        focusOffset: 0,
        radius: 10,
        mass: 1,
        atmosphereRadius: 30,
        crashRadius: 10,
      };

      const nextAngle = calculatePlanetNextState(planet, new Vector3(0, 0, 0), 1.0);
      expect(nextAngle).toBeCloseTo(expectedOmega, 5);
    });

    it('should correctly handle focusOffset in elliptical orbits', () => {
      const planet: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(),
        velocity: new Vector3(),
        currentAngle: 0,
        semiMajorAxis: 100,
        semiMinorAxis: 100,
        focusOffset: 20,
        radius: 10,
        mass: 1,
        atmosphereRadius: 30,
        crashRadius: 10,
      };
      calculatePlanetNextState(planet, new Vector3(0, 0, 0), 0);
      expect(planet.position.x).toBe(80);
    });

    it('should preserve periapsis, aphelion, and orientation across orbit rotations', () => {
      const semiMajorAxis = 200;
      const eccentricity = 0.75;
      const semiMinorAxis = semiMajorAxis * Math.sqrt(1 - eccentricity * eccentricity);
      const focusOffset = semiMajorAxis * eccentricity;
      const sunPosition = new Vector3(15, -25, 0);
      const rotations = [0, Math.PI / 2, Math.PI, 1.35 * Math.PI];

      const position = new Vector3();
      const velocity = new Vector3();

      for (const orbitRotation of rotations) {
        getPlanetOrbitState(
          0,
          semiMajorAxis,
          semiMinorAxis,
          focusOffset,
          sunPosition,
          position,
          velocity,
          SOLAR_SYSTEM_COMET_OMEGA,
          orbitRotation,
        );
        const periapsisOffset = position.clone().sub(sunPosition);
        expect(periapsisOffset.length()).toBeCloseTo(semiMajorAxis * (1 - eccentricity), 5);
        expect(periapsisOffset.x / periapsisOffset.length()).toBeCloseTo(
          Math.cos(orbitRotation),
          5,
        );
        expect(periapsisOffset.y / periapsisOffset.length()).toBeCloseTo(
          Math.sin(orbitRotation),
          5,
        );

        getPlanetOrbitState(
          Math.PI,
          semiMajorAxis,
          semiMinorAxis,
          focusOffset,
          sunPosition,
          position,
          velocity,
          SOLAR_SYSTEM_COMET_OMEGA,
          orbitRotation,
        );
        expect(position.distanceTo(sunPosition)).toBeCloseTo(semiMajorAxis * (1 + eccentricity), 5);
      }
    });

    it('should keep analytical velocity consistent with position derivative for both directions', () => {
      const semiMajorAxis = 180;
      const eccentricity = 0.65;
      const semiMinorAxis = semiMajorAxis * Math.sqrt(1 - eccentricity * eccentricity);
      const focusOffset = semiMajorAxis * eccentricity;
      const sunPosition = new Vector3(-10, 30, 0);
      const baseAngle = 0.85;
      const epsilonTime = 1e-5;
      const rotations = [0, Math.PI / 3, 1.6 * Math.PI];
      const directions: Array<1 | -1> = [1, -1];

      const positionCenter = new Vector3();
      const positionBefore = new Vector3();
      const positionAfter = new Vector3();
      const velocityCenter = new Vector3();
      const unusedVelocity = new Vector3();

      for (const orbitRotation of rotations) {
        for (const orbitDirection of directions) {
          const signedOmega = SOLAR_SYSTEM_COMET_OMEGA * orbitDirection;
          getPlanetOrbitState(
            baseAngle,
            semiMajorAxis,
            semiMinorAxis,
            focusOffset,
            sunPosition,
            positionCenter,
            velocityCenter,
            signedOmega,
            orbitRotation,
          );
          getPlanetOrbitState(
            baseAngle - epsilonTime * signedOmega,
            semiMajorAxis,
            semiMinorAxis,
            focusOffset,
            sunPosition,
            positionBefore,
            unusedVelocity,
            signedOmega,
            orbitRotation,
          );
          getPlanetOrbitState(
            baseAngle + epsilonTime * signedOmega,
            semiMajorAxis,
            semiMinorAxis,
            focusOffset,
            sunPosition,
            positionAfter,
            unusedVelocity,
            signedOmega,
            orbitRotation,
          );

          const numericalVelocity = positionAfter
            .clone()
            .sub(positionBefore)
            .divideScalar(2 * epsilonTime);
          expect(velocityCenter.x).toBeCloseTo(numericalVelocity.x, 3);
          expect(velocityCenter.y).toBeCloseTo(numericalVelocity.y, 3);
          expect(velocityCenter.z).toBeCloseTo(0, 5);
        }
      }
    });

    it('should initialize elliptical Comets with exact vis-viva velocity and integrate under Sun gravity', () => {
      const sunPosition = new Vector3(0, 0, 0);
      const semiMajorAxis = 200;
      const eccentricity = 0.6;
      const semiMinorAxis = semiMajorAxis * Math.sqrt(1 - eccentricity * eccentricity);
      const focusOffset = semiMajorAxis * eccentricity;
      const orbitRotation = Math.PI / 4;
      const sunMass = PHYSICS_SUN_MASS;
      const gravitationalParameter = getCometSunGravitationalParameter(sunMass);

      const counterClockwisePosition = new Vector3();
      const counterClockwiseVelocity = new Vector3();
      const clockwisePosition = new Vector3();
      const clockwiseVelocity = new Vector3();

      getCometEllipticalInitialState(
        1.0,
        semiMajorAxis,
        semiMinorAxis,
        focusOffset,
        sunPosition,
        counterClockwisePosition,
        counterClockwiseVelocity,
        1,
        orbitRotation,
        sunMass,
      );
      getCometEllipticalInitialState(
        1.0,
        semiMajorAxis,
        semiMinorAxis,
        focusOffset,
        sunPosition,
        clockwisePosition,
        clockwiseVelocity,
        -1,
        orbitRotation,
        sunMass,
      );

      // opposite orbit directions must invert initial velocity at identical position
      expect(clockwisePosition.distanceTo(counterClockwisePosition)).toBeCloseTo(0, 5);
      expect(clockwiseVelocity.x).toBeCloseTo(-counterClockwiseVelocity.x, 5);
      expect(clockwiseVelocity.y).toBeCloseTo(-counterClockwiseVelocity.y, 5);

      // initial speed must match the exact vis-viva equation v = sqrt(mu * (2/r - 1/a))
      const initialRadius = counterClockwisePosition.distanceTo(sunPosition);
      const expectedVisVivaSpeed = Math.sqrt(
        gravitationalParameter * (2 / initialRadius - 1 / semiMajorAxis),
      );
      expect(counterClockwiseVelocity.length()).toBeCloseTo(expectedVisVivaSpeed, 3);

      // integrating unperturbed under Sun gravity preserves specific orbital energy
      const comet: CelestialBodyData = {
        id: 'c1',
        isComet: true,
        position: counterClockwisePosition.clone(),
        velocity: counterClockwiseVelocity.clone(),
        currentAngle: 1.0,
        semiMajorAxis,
        semiMinorAxis,
        focusOffset,
        orbitRotation,
        orbitDirection: 1,
        radius: 2.5,
        mass: 440,
        atmosphereRadius: 5,
        crashRadius: 3,
      };
      const initialEnergy =
        0.5 * comet.velocity.lengthSq() -
        gravitationalParameter / comet.position.distanceTo(sunPosition);
      const stepDelta = 1 / 600;
      for (let step = 0; step < 300; step++) {
        calculatePlanetNextState(comet, sunPosition, stepDelta, false);
      }
      const finalEnergy =
        0.5 * comet.velocity.lengthSq() -
        gravitationalParameter / comet.position.distanceTo(sunPosition);
      // symplectic Euler over 300 steps preserves specific orbital energy within 1%
      expect(Math.abs(finalEnergy - initialEnergy) / Math.abs(initialEnergy)).toBeLessThan(0.01);
    });

    it('should deflect both regular and interstellar Comets via active planet gravity', () => {
      const sun: CelestialBodyData = {
        id: 'sun',
        isSun: true,
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(),
        radius: 15,
        mass: PHYSICS_SUN_MASS,
        atmosphereRadius: 15,
        crashRadius: 15,
      };
      const planet: CelestialBodyData = {
        id: 'p1',
        isPlanet: true,
        position: new Vector3(160, 20, 0),
        velocity: new Vector3(),
        radius: 8,
        mass: 4000,
        atmosphereRadius: 40,
        crashRadius: 8.5,
      };

      const makeComet = (id: string, isInterstellar: boolean): CelestialBodyData => ({
        id,
        isComet: true,
        isInterstellar,
        position: new Vector3(150, 0, 0),
        velocity: new Vector3(0, 300, 0),
        radius: 2.5,
        mass: 440,
        atmosphereRadius: 5,
        crashRadius: 3,
        interstellarBoundaryRadius: 800,
      });

      for (const isInterstellar of [false, true]) {
        const unperturbedComet = makeComet('unperturbed', isInterstellar);
        const deflectedComet = makeComet('deflected', isInterstellar);
        const annihilatedComet = makeComet('annihilated-planet', isInterstellar);
        const annihilatedSet = new Set([1]);

        for (let step = 0; step < 30; step++) {
          calculatePlanetNextState(unperturbedComet, sun.position, 1 / 600, false, [sun]);
          calculatePlanetNextState(deflectedComet, sun.position, 1 / 600, false, [sun, planet]);
          calculatePlanetNextState(
            annihilatedComet,
            sun.position,
            1 / 600,
            false,
            [sun, planet],
            annihilatedSet,
          );
        }

        // active planet gravity must pull the Comet toward the planet (+X)
        expect(deflectedComet.position.x).toBeGreaterThan(unperturbedComet.position.x);
        // annihilated planets must exert zero gravitational pull on Comets
        expect(annihilatedComet.position.distanceTo(unperturbedComet.position)).toBeCloseTo(0, 6);
      }
    });

    it('should scale Comet gravitational pull when Sun mass increases', () => {
      const sunPosition = new Vector3(0, 0, 0);
      const baseAcceleration = new Vector3();
      const heavyAcceleration = new Vector3();

      computeCometGravityAcceleration(
        200,
        0,
        sunPosition,
        PHYSICS_SUN_MASS,
        undefined,
        undefined,
        baseAcceleration,
      );
      computeCometGravityAcceleration(
        200,
        0,
        sunPosition,
        PHYSICS_SUN_MASS * 2,
        undefined,
        undefined,
        heavyAcceleration,
      );

      expect(heavyAcceleration.x).toBeCloseTo(baseAcceleration.x * 2, 4);
      expect(heavyAcceleration.y).toBeCloseTo(0, 6);
    });
  });

  describe('interstellar hyperbolic comets', () => {
    it('should satisfy hyperbolic radius, orientation, and periapsis speed peak', () => {
      const periapsis = 120;
      const eccentricity = 1.6;
      const semiMajorAxis = periapsis / (eccentricity - 1);
      const semiMinorAxis = semiMajorAxis * Math.sqrt(eccentricity * eccentricity - 1);
      const focusOffset = semiMajorAxis * eccentricity;
      const sunPosition = new Vector3(12, -18, 0);
      const asymptoticOmega = SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN / semiMajorAxis;
      const rotations = [0, Math.PI / 2, 1.2 * Math.PI];

      const position = new Vector3();
      const velocityPeriapsis = new Vector3();
      const velocityFar = new Vector3();

      for (const orbitRotation of rotations) {
        getHyperbolicOrbitState(
          0,
          semiMajorAxis,
          semiMinorAxis,
          focusOffset,
          sunPosition,
          position,
          velocityPeriapsis,
          asymptoticOmega,
          orbitRotation,
        );
        const offsetFromSun = position.clone().sub(sunPosition);
        expect(offsetFromSun.length()).toBeCloseTo(periapsis, 4);
        expect(offsetFromSun.x / offsetFromSun.length()).toBeCloseTo(Math.cos(orbitRotation), 4);
        expect(offsetFromSun.y / offsetFromSun.length()).toBeCloseTo(Math.sin(orbitRotation), 4);

        const farAnomaly = 1.8;
        getHyperbolicOrbitState(
          farAnomaly,
          semiMajorAxis,
          semiMinorAxis,
          focusOffset,
          sunPosition,
          position,
          velocityFar,
          asymptoticOmega,
          orbitRotation,
        );
        expect(position.distanceTo(sunPosition)).toBeCloseTo(
          semiMajorAxis * (eccentricity * Math.cosh(farAnomaly) - 1),
          4,
        );
        // Keplerian rate scaling guarantees peak speed at periapsis
        expect(velocityPeriapsis.length()).toBeGreaterThan(velocityFar.length());
      }
    });

    it('should match finite-difference velocity across rotations and directions', () => {
      const semiMajorAxis = 200;
      const eccentricity = 1.5;
      const semiMinorAxis = semiMajorAxis * Math.sqrt(eccentricity * eccentricity - 1);
      const focusOffset = semiMajorAxis * eccentricity;
      const sunPosition = new Vector3(-5, 10, 0);
      const anomaly = 0.7;
      const epsilonTime = 1e-4;
      const rotations = [0, Math.PI / 3, 1.45 * Math.PI];
      const directions: Array<1 | -1> = [1, -1];

      const centerPosition = new Vector3();
      const beforePosition = new Vector3();
      const afterPosition = new Vector3();
      const centerVelocity = new Vector3();
      const unusedVelocity = new Vector3();

      for (const orbitRotation of rotations) {
        for (const orbitDirection of directions) {
          const asymptoticOmega =
            (SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN / semiMajorAxis) * orbitDirection;
          const keplerDenominator = eccentricity * Math.cosh(anomaly) - 1;
          const anomalyStep = (epsilonTime * asymptoticOmega) / keplerDenominator;

          getHyperbolicOrbitState(
            anomaly,
            semiMajorAxis,
            semiMinorAxis,
            focusOffset,
            sunPosition,
            centerPosition,
            centerVelocity,
            asymptoticOmega,
            orbitRotation,
          );
          getHyperbolicOrbitState(
            anomaly - anomalyStep,
            semiMajorAxis,
            semiMinorAxis,
            focusOffset,
            sunPosition,
            beforePosition,
            unusedVelocity,
            asymptoticOmega,
            orbitRotation,
          );
          getHyperbolicOrbitState(
            anomaly + anomalyStep,
            semiMajorAxis,
            semiMinorAxis,
            focusOffset,
            sunPosition,
            afterPosition,
            unusedVelocity,
            asymptoticOmega,
            orbitRotation,
          );

          const numericalVelocity = afterPosition
            .clone()
            .sub(beforePosition)
            .divideScalar(2 * epsilonTime);
          expect(centerVelocity.x).toBeCloseTo(numericalVelocity.x, 2);
          expect(centerVelocity.y).toBeCloseTo(numericalVelocity.y, 2);
          expect(centerVelocity.z).toBeCloseTo(0, 5);
        }
      }
    });

    it('should transition through dormant cooldown and respawn on a fresh pass', () => {
      const sunPosition = new Vector3(0, 0, 0);
      const comet: CelestialBodyData = {
        id: 'ic1',
        position: new Vector3(),
        velocity: new Vector3(),
        mass: 440,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        isComet: true,
        isInterstellar: true,
        interstellarSeed: 4242,
        interstellarSystemRadius: 400,
      };
      configureInterstellarCometPass(comet, sunPosition, 0);
      expect(comet.isDormant).toBe(false);
      expect(comet.orbitVersion).toBe(1);
      expect(comet.interstellarPassIndex).toBe(0);
      expect(
        (comet.semiMajorAxis ?? 0) * ((comet.focusOffset ?? 0) / (comet.semiMajorAxis ?? 1) - 1),
      ).toBeGreaterThanOrEqual(SOLAR_SYSTEM_COMET_MIN_PERIAPSIS - 1e-4);

      // jump outside the outer boundary moving outward so the next step enters dormancy
      const boundaryRadius = comet.interstellarBoundaryRadius ?? 800;
      comet.position.set(boundaryRadius + 20, 0, 0);
      comet.velocity.set(180, 0, 0);
      calculatePlanetNextState(comet, sunPosition, 0.1);
      expect(comet.isDormant).toBe(true);
      expect(comet.interstellarCooldownRemaining ?? 0).toBeGreaterThan(0);
      expect(comet.velocity.length()).toBe(0);

      // advance through the entire cooldown to trigger pass 1
      const remaining = comet.interstellarCooldownRemaining ?? 0;
      calculatePlanetNextState(comet, sunPosition, remaining + 0.01);
      expect(comet.isDormant).toBe(false);
      expect(comet.interstellarPassIndex).toBe(1);
      expect(comet.orbitVersion).toBe(2);
      expect(comet.currentAngle).toBeCloseTo(
        -(comet.orbitDirection ?? 1) * (comet.hyperbolicBound ?? 0),
        5,
      );
      // freshly spawned interstellar Comet moves inward (negative radial dot product)
      expect(
        comet.position.x * comet.velocity.x + comet.position.y * comet.velocity.y,
      ).toBeLessThan(0);

      // annihilated interstellar Comet must never respawn even after cooldown expires
      comet.isDormant = true;
      comet.interstellarCooldownRemaining = 0.01;
      calculatePlanetNextState(comet, sunPosition, 1.0, true);
      expect(comet.isDormant).toBe(true);
      expect(comet.orbitVersion).toBe(2);
    });

    it('should predict curved Comet trajectories and stop early on Sun impact', () => {
      const sun: CelestialBodyData = {
        id: 'sun',
        isSun: true,
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(),
        radius: 15,
        mass: PHYSICS_SUN_MASS,
        atmosphereRadius: 15,
        crashRadius: 15,
      };
      const comet: CelestialBodyData = {
        id: 'c1',
        isComet: true,
        position: new Vector3(60, 0, 0),
        velocity: new Vector3(-200, 0, 0),
        radius: 2.5,
        mass: 440,
        atmosphereRadius: 5,
        crashRadius: 3,
      };
      const outPointsXY = new Float32Array((32 + 1) * 2);
      const validSegments = predictCometTrajectory(
        comet,
        [sun, comet],
        new Set(),
        32,
        1.0,
        outPointsXY,
      );

      expect(validSegments).toBeGreaterThan(0);
      expect(validSegments).toBeLessThan(32);
      expect(outPointsXY[0]).toBeCloseTo(60, 4);
      expect(outPointsXY[1]).toBeCloseTo(0, 4);
    });

    it('should skip dormant interstellar Comets during collision checks', () => {
      const sun: CelestialBodyData = {
        id: 'sun',
        position: new Vector3(0, 0, 0),
        radius: 100,
        mass: 1,
        isSun: true,
        velocity: new Vector3(),
        atmosphereRadius: 100,
        crashRadius: 100,
      };
      const dormantComet: CelestialBodyData = {
        id: 'ic1',
        position: new Vector3(10, 0, 0),
        radius: 5,
        mass: 1,
        isComet: true,
        isInterstellar: true,
        isDormant: true,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 6,
      };
      const result = checkAnnihilationCollisionsHelper([sun, dormantComet], new Set(), new Set());
      expect(result.annihilatedPlanets).toHaveLength(0);
    });
  });

  describe('checkAnnihilationCollisions', () => {
    it('should detect planet-planet collisions', () => {
      const p1: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(0, 0, 0),
        radius: 10,
        mass: 1,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 10,
      };
      const p2: CelestialBodyData = {
        id: 'p2',
        position: new Vector3(15, 0, 0),
        radius: 10,
        mass: 1,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 10,
      };
      const result = checkAnnihilationCollisionsHelper([p1, p2], new Set(), new Set());
      expect(result.annihilatedPlanets).toContain(0);
      expect(result.annihilatedPlanets).toContain(1);
    });

    it('should allow sun to disintegrate planets', () => {
      const sun: CelestialBodyData = {
        id: 'sun',
        position: new Vector3(0, 0, 0),
        radius: 100, // Sync sun radius directly
        mass: 1,
        isSun: true,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 100,
      };
      const p1: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(15, 0, 0),
        radius: 10,
        mass: 1,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 12,
      };
      const result = checkAnnihilationCollisionsHelper([sun, p1], new Set(), new Set());
      expect(result.annihilatedPlanets).toContain(1);
      expect(result.annihilatedPlanets).not.toContain(0);
    });

    it('should respect sun growth in planet-sun collisions', () => {
      const sun: CelestialBodyData = {
        id: 'sun',
        position: new Vector3(0, 0, 0),
        radius: 10,
        mass: 1,
        isSun: true,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 10,
      };
      const p1: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(50, 0, 0),
        radius: 5,
        mass: 1,
        velocity: new Vector3(),
        atmosphereRadius: 5,
        crashRadius: 5,
      };

      // No collision yet
      let result = checkAnnihilationCollisionsHelper([sun, p1], new Set(), new Set());
      expect(result.annihilatedPlanets).not.toContain(1);

      // Grow sun
      sun.radius = 46;
      result = checkAnnihilationCollisionsHelper([sun, p1], new Set(), new Set());
      expect(result.annihilatedPlanets).toContain(1);
    });

    it('should detect planet-ring collisions', () => {
      const p1: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(0, 0, 0),
        radius: 10,
        mass: 1,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 10,
      };
      const p2: CelestialBodyData = {
        id: 'p2',
        position: new Vector3(30, 0, 0),
        radius: 10,
        mass: 1,
        velocity: new Vector3(),
        hasRings: true,
        ringOuterRadius: 25,
        atmosphereRadius: 10,
        crashRadius: 10,
      };
      const result = checkAnnihilationCollisionsHelper([p1, p2], new Set(), new Set());
      expect(result.annihilatedRings).toContain(1);
      expect(result.annihilatedPlanets).toContain(0);
    });
  });

  describe('advancePhysicsAccumulator', () => {
    const step = 1 / 600;
    const maxSteps = 6;

    it('handles normal 60 Hz frame', () => {
      const result = advancePhysicsAccumulator(0, 1 / 600, step, maxSteps);
      expect(result.stepCount).toBe(1);
      expect(result.remainingAccumulator).toBeCloseTo(0, 12);
    });

    it('accumulates sub-step deltas at 144 Hz without ticking', () => {
      const subStepDelta = (1 / 144) * 0.1;
      const result = advancePhysicsAccumulator(0, subStepDelta, step, maxSteps);
      expect(result.stepCount).toBe(0);
      expect(result.remainingAccumulator).toBeCloseTo(subStepDelta, 12);
    });

    it('caps ticks and drops backlog after a 500 ms hitch so the next frame recovers cleanly', () => {
      const hitchFrameDelta = 0.5 * 0.1;
      const hitchResult = advancePhysicsAccumulator(0, hitchFrameDelta, step, maxSteps);
      expect(hitchResult.stepCount).toBe(maxSteps);
      expect(hitchResult.remainingAccumulator).toBe(0);

      // following normal 60 Hz frame runs 1 tick with no lingering backlog
      const recoveryResult = advancePhysicsAccumulator(
        hitchResult.remainingAccumulator,
        step,
        step,
        maxSteps,
      );
      expect(recoveryResult.stepCount).toBe(1);
      expect(recoveryResult.remainingAccumulator).toBeCloseTo(0, 12);
    });

    it('keeps sub-step remainder when exactly hitting maxSteps without excess backlog', () => {
      const result = advancePhysicsAccumulator(0, step * maxSteps + step * 0.25, step, maxSteps);
      expect(result.stepCount).toBe(maxSteps);
      expect(result.remainingAccumulator).toBeCloseTo(step * 0.25, 12);
    });

    it('handles exact multiples and zero, negative, or non-finite deltas', () => {
      const exactResult = advancePhysicsAccumulator(0, step * 3, step, maxSteps);
      expect(exactResult.stepCount).toBe(3);
      expect(exactResult.remainingAccumulator).toBeCloseTo(0, 12);

      const zeroResult = advancePhysicsAccumulator(step * 0.5, 0, step, maxSteps);
      expect(zeroResult.stepCount).toBe(0);
      expect(zeroResult.remainingAccumulator).toBeCloseTo(step * 0.5, 12);

      const negativeResult = advancePhysicsAccumulator(step * 0.5, -1, step, maxSteps);
      expect(negativeResult.stepCount).toBe(0);
      expect(negativeResult.remainingAccumulator).toBeCloseTo(step * 0.5, 12);

      const nanResult = advancePhysicsAccumulator(Number.NaN, Number.NaN, step, maxSteps);
      expect(nanResult.stepCount).toBe(0);
      expect(nanResult.remainingAccumulator).toBe(0);
    });
  });

  describe('CometGravitySources', () => {
    it('produces bit-identical acceleration to scanning allBodies with annihilatedPlanets Set', () => {
      const sunPosition = new Vector3(0, 0, 0);
      const bodies: CelestialBodyData[] = [
        {
          id: 'sun',
          position: sunPosition.clone(),
          velocity: new Vector3(),
          mass: PHYSICS_SUN_MASS,
          radius: 15,
          atmosphereRadius: 15,
          crashRadius: 15,
          isSun: true,
        },
        {
          id: 'p1',
          position: new Vector3(120, 40, 0),
          velocity: new Vector3(),
          mass: 2600,
          radius: 8,
          atmosphereRadius: 40,
          crashRadius: 9,
          isPlanet: true,
        },
        {
          id: 'p2-annihilated',
          position: new Vector3(200, -30, 0),
          velocity: new Vector3(),
          mass: 3200,
          radius: 9,
          atmosphereRadius: 45,
          crashRadius: 10,
          isPlanet: true,
        },
        {
          id: 'p3-dormant',
          position: new Vector3(160, 120, 0),
          velocity: new Vector3(),
          mass: 3500,
          radius: 7,
          atmosphereRadius: 35,
          crashRadius: 8,
          isPlanet: true,
          isDormant: true,
        },
        {
          id: 'p4',
          position: new Vector3(-190, 95, 0),
          velocity: new Vector3(),
          mass: 3900,
          radius: 10,
          atmosphereRadius: 50,
          crashRadius: 11,
          isPlanet: true,
        },
        {
          id: 'c1',
          position: new Vector3(95, 110, 0),
          velocity: new Vector3(),
          mass: 440,
          radius: 2.5,
          atmosphereRadius: 5,
          crashRadius: 3.5,
          isComet: true,
        },
      ];
      const annihilated = new Set([2]);
      const gravitySources = createCometGravitySources(2);
      populateCometGravitySources(bodies, annihilated, gravitySources);
      // only p1 and p4 remain active gravity sources
      expect(gravitySources.count).toBe(2);

      const legacyAcceleration = new Vector3();
      const packedAcceleration = new Vector3();
      for (let sampleIndex = 0; sampleIndex < 20; sampleIndex++) {
        const cometX = -150 + sampleIndex * 23.5;
        const cometY = 140 - sampleIndex * 14.2;
        computeCometGravityAcceleration(
          cometX,
          cometY,
          sunPosition,
          PHYSICS_SUN_MASS,
          bodies,
          annihilated,
          legacyAcceleration,
        );
        computeCometGravityAcceleration(
          cometX,
          cometY,
          sunPosition,
          PHYSICS_SUN_MASS,
          bodies,
          annihilated,
          packedAcceleration,
          gravitySources,
        );
        expect(packedAcceleration.x).toBe(legacyAcceleration.x);
        expect(packedAcceleration.y).toBe(legacyAcceleration.y);
        expect(packedAcceleration.z).toBe(legacyAcceleration.z);
      }
    });
  });

  describe('computeCollisionImpactKinematics', () => {
    it('conserves linear momentum for head-on and glancing impacts', () => {
      const positionA = new Vector3(0, 0, 0);
      const velocityA = new Vector3(320, 40, 0);
      const massA = 150;
      const positionB = new Vector3(10, 6, 0);
      const velocityB = new Vector3(-130, -10, 0);
      const massB = 440;

      const outVelocityA = new Vector3();
      const outVelocityB = new Vector3();
      const result: CollisionImpactResult = {
        impactSpeedScaleA: 1,
        impactSpeedScaleB: 1,
        relativeSpeed: 0,
      };

      computeCollisionImpactKinematics(
        positionA,
        velocityA,
        massA,
        positionB,
        velocityB,
        massB,
        outVelocityA,
        outVelocityB,
        result,
      );

      // total linear momentum must be strictly conserved in both axes
      const initialMomentumX = massA * velocityA.x + massB * velocityB.x;
      const initialMomentumY = massA * velocityA.y + massB * velocityB.y;
      const finalMomentumX = massA * outVelocityA.x + massB * outVelocityB.x;
      const finalMomentumY = massA * outVelocityA.y + massB * outVelocityB.y;
      expect(finalMomentumX).toBeCloseTo(initialMomentumX, 6);
      expect(finalMomentumY).toBeCloseTo(initialMomentumY, 6);
      // lighter body A scales debris energy higher than heavier body B
      expect(result.impactSpeedScaleA).toBeGreaterThan(result.impactSpeedScaleB);
    });

    it('records direct body-body collision pairs in checkAnnihilationCollisions', () => {
      const bodyA: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(0, 0, 0),
        radius: 10,
        mass: 2200,
        velocity: new Vector3(10, 0, 0),
        atmosphereRadius: 15,
        crashRadius: 10,
      };
      const bodyB: CelestialBodyData = {
        id: 'c1',
        position: new Vector3(14, 0, 0),
        radius: 6,
        mass: 440,
        velocity: new Vector3(-100, 0, 0),
        atmosphereRadius: 12,
        crashRadius: 6,
        isComet: true,
      };
      const outResult: AnnihilationResult = {
        annihilatedPlanets: [],
        annihilatedRings: [],
        collisionPairsA: [],
        collisionPairsB: [],
      };

      checkAnnihilationCollisions([bodyA, bodyB], new Set(), new Set(), outResult);
      expect(outResult.collisionPairsA).toEqual([0]);
      expect(outResult.collisionPairsB).toEqual([1]);
      expect(outResult.annihilatedPlanets).toContain(0);
      expect(outResult.annihilatedPlanets).toContain(1);
    });

    it('handles zero total mass without NaN values', () => {
      const outVelocityA = new Vector3();
      const outVelocityB = new Vector3();
      const result: CollisionImpactResult = {
        impactSpeedScaleA: 0,
        impactSpeedScaleB: 0,
        relativeSpeed: 0,
      };

      computeCollisionImpactKinematics(
        new Vector3(0, 0, 0),
        new Vector3(25, -10, 0),
        0,
        new Vector3(5, 0, 0),
        new Vector3(-5, 10, 0),
        0,
        outVelocityA,
        outVelocityB,
        result,
      );

      expect(outVelocityA.x).toBe(25);
      expect(outVelocityB.x).toBe(-5);
      expect(result.impactSpeedScaleA).toBe(1.0);
      expect(result.impactSpeedScaleB).toBe(1.0);
    });

    it('preserves pre-collision speed and heading against immovable heavy bodies', () => {
      const coneVelocity = new Vector3();
      computeCollisionConeVelocity(new Vector3(0, 600, 0), new Vector3(0, 0, 0), 600, coneVelocity);
      expect(coneVelocity.x).toBeCloseTo(0, 5);
      expect(coneVelocity.y).toBeGreaterThan(600);
    });

    it('blends cone heading toward deflected post-impact velocity', () => {
      const coneVelocity = new Vector3();
      computeCollisionConeVelocity(
        new Vector3(0, 400, 0),
        new Vector3(400, 0, 0),
        565,
        coneVelocity,
      );
      expect(coneVelocity.x).toBeGreaterThan(0);
      expect(coneVelocity.y).toBeGreaterThan(0);
      expect(coneVelocity.length()).toBeGreaterThan(400);
    });
  });
});
