import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { CelestialBodyData } from '../entities/planet';
import {
  SOLAR_SYSTEM_COMET_MIN_PERIAPSIS,
  SOLAR_SYSTEM_COMET_OMEGA,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN,
  SOLAR_SYSTEM_PLANET_OMEGA,
} from '../entities/solar-system.config';
import {
  type AnnihilationResult,
  calculatePlanetNextState,
  checkAnnihilationCollisions,
  configureInterstellarCometPass,
  getHyperbolicOrbitState,
  getPlanetOrbitState,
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

    it('should decrement angle and invert velocity for clockwise comets', () => {
      const sunPosition = new Vector3(0, 0, 0);
      const deltaTime = 0.5;
      const orbitRotation = Math.PI / 4;
      const counterClockwiseComet: CelestialBodyData = {
        id: 'c1',
        isComet: true,
        position: new Vector3(),
        velocity: new Vector3(),
        currentAngle: 1.0,
        semiMajorAxis: 200,
        semiMinorAxis: 120,
        focusOffset: 160,
        orbitRotation,
        orbitDirection: 1,
        radius: 5,
        mass: 1,
        atmosphereRadius: 10,
        crashRadius: 6,
      };
      const clockwiseComet: CelestialBodyData = {
        ...counterClockwiseComet,
        id: 'c2',
        position: new Vector3(),
        velocity: new Vector3(),
        orbitDirection: -1,
      };

      const nextCounterClockwiseAngle = calculatePlanetNextState(
        counterClockwiseComet,
        sunPosition,
        deltaTime,
      );
      const nextClockwiseAngle = calculatePlanetNextState(clockwiseComet, sunPosition, deltaTime);

      expect(nextCounterClockwiseAngle).toBeCloseTo(1.0 + deltaTime * SOLAR_SYSTEM_COMET_OMEGA, 5);
      expect(nextClockwiseAngle).toBeCloseTo(1.0 - deltaTime * SOLAR_SYSTEM_COMET_OMEGA, 5);

      // compare velocity at identical angle for opposite directions
      calculatePlanetNextState(counterClockwiseComet, sunPosition, 0);
      clockwiseComet.currentAngle = counterClockwiseComet.currentAngle;
      calculatePlanetNextState(clockwiseComet, sunPosition, 0);
      expect(clockwiseComet.velocity.x).toBeCloseTo(-counterClockwiseComet.velocity.x, 5);
      expect(clockwiseComet.velocity.y).toBeCloseTo(-counterClockwiseComet.velocity.y, 5);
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

      // jump near the exit boundary so the next step exits into dormancy
      const direction = comet.orbitDirection ?? 1;
      comet.currentAngle = direction * ((comet.hyperbolicBound ?? 2) + 0.05);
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

      // annihilated interstellar Comet must never respawn even after cooldown expires
      comet.isDormant = true;
      comet.interstellarCooldownRemaining = 0.01;
      calculatePlanetNextState(comet, sunPosition, 1.0, true);
      expect(comet.isDormant).toBe(true);
      expect(comet.orbitVersion).toBe(2);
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
});
