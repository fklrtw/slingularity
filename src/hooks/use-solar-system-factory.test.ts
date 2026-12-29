import { renderHook } from '@testing-library/react';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { APP_SUN_POS } from '../app.config';
import { DIFFICULTY_PLANET_COUNT, type DifficultyPreset } from '../difficulty.config';
import {
  PLANETS_PLANET_CRASH_BUFFER,
  PLANETS_RING_MAX_ATMOSPHERE_COVERAGE,
} from '../entities/planet.config';
import { PORTALS_PORTAL_DIST_OFFSET } from '../entities/portal.config';
import {
  SOLAR_SYSTEM_COMET_ECCENTRICITY_MAX,
  SOLAR_SYSTEM_COMET_MIN_PERIAPSIS,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MIN,
  SOLAR_SYSTEM_PLANET_START_DIST,
  SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR,
} from '../entities/solar-system.config';
import { SUN_CORE_SIZE } from '../entities/sun.config';
import {
  applyAnnihilationBoost,
  calculateNewtonianNextState,
  calculateSimplifiedNextState,
  type SpaceshipMovementResult,
} from '../physics/spaceship-physics';
import { useGameStore } from '../store';
import {
  getAtmosphereColor,
  getRandomAtmosphereMultiplier,
  getRingColor,
  useSolarSystemFactory,
} from './use-solar-system-factory';

describe('useSolarSystemFactory', () => {
  describe('Utility Functions', () => {
    it('getRingColor should return a hex color string based on input color', () => {
      const color = '#ff0000';
      const ringColor = getRingColor(color);
      expect(ringColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(ringColor).not.toBe(color);
    });

    it('getAtmosphereColor should return a hex color string based on input color', () => {
      const color = '#00ff00';
      const atmosphereColor = getAtmosphereColor(color);
      expect(atmosphereColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(atmosphereColor).not.toBe(color);
    });

    it('getRandomAtmosphereMultiplier should return a multiplier within expected range', () => {
      const mult = getRandomAtmosphereMultiplier(1, () => 0.5);
      // DIFFICULTY_ATMOSPHERE.minFactor = 4.5
      // DIFFICULTY_ATMOSPHERE.maxFactorStart = 9.0
      expect(mult).toBeGreaterThanOrEqual(4.5);
      expect(mult).toBeLessThanOrEqual(9.0);
    });

    it('getRandomAtmosphereMultiplier should return lower max multipliers at high levels', () => {
      // At very high levels, max factor approaches maxFactorLimit (6.0)
      const mult = getRandomAtmosphereMultiplier(100, () => 0.5);
      expect(mult).toBeGreaterThanOrEqual(4.5);
      expect(mult).toBeLessThanOrEqual(6.0); // Rough upper bound for level 100
    });
  });

  describe('useSolarSystemFactory Hook', () => {
    it('should initialize with the sun as the first element', () => {
      const { result } = renderHook(() => useSolarSystemFactory(1, 0));
      const { planets } = result.current;

      expect(planets[0].id).toBe('sun');
      expect(planets[0].isSun).toBe(true);
      expect(planets[0].radius).toBe(SUN_CORE_SIZE);
      expect(planets[0].position.equals(APP_SUN_POS)).toBe(true);
      expect(planets[0].crashRadius).toBe(SUN_CORE_SIZE);
    });

    it('should generate a deterministic set of planets for the same level and counter', () => {
      const { result: res1 } = renderHook(() => useSolarSystemFactory(1, 10));
      const { result: res2 } = renderHook(() => useSolarSystemFactory(1, 10));

      expect(res1.current.planets.length).toBe(res2.current.planets.length);

      res1.current.planets.forEach((p, i) => {
        expect(p.id).toBe(res2.current.planets[i].id);
        expect(p.position.distanceTo(res2.current.planets[i].position)).toBe(0);
      });

      expect(res1.current.portalPosition.distanceTo(res2.current.portalPosition)).toBe(0);
      expect(res1.current.shipParams.pos.distanceTo(res2.current.shipParams.pos)).toBe(0);
    });

    it('should generate different systems for different reset counters', () => {
      const { result: res1 } = renderHook(() => useSolarSystemFactory(1, 10));
      const { result: res2 } = renderHook(() => useSolarSystemFactory(1, 11));

      // they might have the same planet count, but properties should differ
      const p1 = res1.current.planets[1];
      const p2 = res2.current.planets[1];

      expect(p1.position.distanceTo(p2.position)).toBeGreaterThan(0);
    });

    it('should increase planet count asymptotically for higher levels', () => {
      const { result: resL1 } = renderHook(() => useSolarSystemFactory(1, 0));
      const { result: resL5 } = renderHook(() => useSolarSystemFactory(5, 0));
      const { result: resL15 } = renderHook(() => useSolarSystemFactory(15, 0));
      const { result: resL100 } = renderHook(() => useSolarSystemFactory(100, 0));

      const planetsL1 = resL1.current.planets.filter((p) => p.isPlanet || p.isSun);
      const planetsL5 = resL5.current.planets.filter((p) => p.isPlanet || p.isSun);
      const planetsL15 = resL15.current.planets.filter((p) => p.isPlanet);
      const planetsL100 = resL100.current.planets.filter((p) => p.isPlanet);

      // level 1: 1 planet + sun = 2 total
      // level 5: 8 planets + sun = 9 total
      expect(planetsL1.length).toBe(2);
      expect(planetsL5.length).toBe(9);
      // level 15: 15 planets, and very high levels stay bounded by DIFFICULTY_PLANET_COUNT.limit
      expect(planetsL15.length).toBe(15);
      expect(planetsL100.length).toBeLessThanOrEqual(DIFFICULTY_PLANET_COUNT.limit);

      // also ensure at least one comet is added
      expect(resL1.current.planets.some((p) => p.isComet)).toBe(true);
    });

    it('should enforce ring constraints relative to atmosphere', () => {
      const { result } = renderHook(() => useSolarSystemFactory(3, 123));
      const { planets } = result.current;

      planets.forEach((p) => {
        if (p.hasRings && !p.isSun) {
          const atmosphereWidth = p.atmosphereRadius - p.radius;
          const ringWidth = (p.ringOuterRadius || 0) - (p.ringInnerRadius || 0);

          // Epsilon for float math
          expect(ringWidth / atmosphereWidth).toBeLessThanOrEqual(
            PLANETS_RING_MAX_ATMOSPHERE_COVERAGE + 0.001,
          );
          expect(p.ringInnerRadius).toBeGreaterThan(p.radius);
          expect(p.ringOuterRadius).toBeLessThanOrEqual(p.atmosphereRadius);
        }
      });
    });

    it('should correctly calculate crashRadius for all bodies', () => {
      const { result } = renderHook(() => useSolarSystemFactory(1, 0));
      const { planets } = result.current;

      planets.forEach((p) => {
        if (p.isSun) {
          expect(p.crashRadius).toBe(p.radius);
        } else {
          expect(p.crashRadius).toBe(p.radius + PLANETS_PLANET_CRASH_BUFFER);
        }
      });
    });

    it('should calculate valid shipParams', () => {
      const { result } = renderHook(() => useSolarSystemFactory(1, 0));
      const { shipParams, planets } = result.current;
      // p[0] is sun, p[1] is first planet
      const p1 = planets.find((p) => p.isPlanet)!;

      expect(shipParams.pos).toBeInstanceOf(Vector3);
      expect(shipParams.vel).toBeInstanceOf(Vector3);
      expect(Math.abs(shipParams.dir)).toBe(1);

      // Ship should start just inside the edge of the first planet's atmosphere
      const distToP1 = shipParams.pos.distanceTo(p1.position);
      expect(distToP1).toBeCloseTo(p1.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR, 2);
    });

    it('should calculate valid portalPosition outside the last planet Atmosphere', () => {
      const { result } = renderHook(() => useSolarSystemFactory(1, 0));
      const { portalPosition, portalDist, planets } = result.current;
      const lastPlanet = planets.filter((planet) => planet.isPlanet).pop()!;

      expect(portalPosition).toBeInstanceOf(Vector3);

      const expectedOffset = lastPlanet.atmosphereRadius + PORTALS_PORTAL_DIST_OFFSET;
      const distanceToLastPlanet = portalPosition.distanceTo(lastPlanet.position);
      const distanceToSun = portalPosition.distanceTo(APP_SUN_POS);
      const lastPlanetDistanceToSun = lastPlanet.position.distanceTo(APP_SUN_POS);

      // portal stays at a fixed offset outside the last planet's Atmosphere edge
      expect(distanceToLastPlanet).toBeCloseTo(expectedOffset, 4);
      // portal lies radially outward along the sun to last-planet line
      expect(distanceToSun).toBeCloseTo(lastPlanetDistanceToSun + expectedOffset, 4);
      // initial portalDist matches the portal's actual distance from the sun
      expect(portalDist).toBeCloseTo(distanceToSun, 4);
    });

    it('should prevent atmospheric overlap between consecutive planets', () => {
      const { result } = renderHook(() => useSolarSystemFactory(10, 0));
      const planetsOnly = result.current.planets.filter((p) => p.isPlanet);

      for (let i = 0; i < planetsOnly.length - 1; i++) {
        const pCurrent = planetsOnly[i];
        const pNext = planetsOnly[i + 1];

        // We check semi-major axis distance since that's what's used for layout
        const radialGap = (pNext.semiMajorAxis || 0) - (pCurrent.semiMajorAxis || 0);

        // The atmosphere of the next planet shouldn't touch the previous planet's atmosphere
        // We use the overlap prevention logic from the hook:
        // radialGap * 0.9 - prevPlanet.atmosphereRadius should be the max allowed atmosphere
        expect(pNext.atmosphereRadius).toBeLessThan(radialGap);
      }
    });

    it('should guarantee zero elliptical Atmosphere overlap across levels and difficulty presets', () => {
      const presets: Exclude<DifficultyPreset, 'custom'>[] = ['easy', 'normal', 'hard'];
      const originalPreset = useGameStore.getState().settings.difficultyPreset;

      for (const preset of presets) {
        useGameStore.getState().setDifficultyPreset(preset);
        for (let level = 1; level <= 5; level++) {
          const { result } = renderHook(() => useSolarSystemFactory(level, level * 7));
          const planetsOnly = result.current.planets.filter((body) => body.isPlanet);

          for (let index = 0; index < planetsOnly.length - 1; index++) {
            const currentPlanet = planetsOnly[index];
            const nextPlanet = planetsOnly[index + 1];
            const currentApoapsis =
              (currentPlanet.semiMajorAxis || 0) + (currentPlanet.focusOffset || 0);
            const nextPeriapsis = (nextPlanet.semiMajorAxis || 0) - (nextPlanet.focusOffset || 0);

            expect(nextPeriapsis - nextPlanet.atmosphereRadius).toBeGreaterThanOrEqual(
              currentApoapsis + currentPlanet.atmosphereRadius,
            );
          }
        }
      }

      useGameStore.getState().setDifficultyPreset(originalPreset);
    });

    it('should keep the starting Spaceship bound inside Planet 1 Atmosphere across presets', () => {
      const presets: Exclude<DifficultyPreset, 'custom'>[] = ['easy', 'normal', 'hard'];
      const originalPreset = useGameStore.getState().settings.difficultyPreset;

      for (const preset of presets) {
        useGameStore.getState().setDifficultyPreset(preset);
        const { result } = renderHook(() => useSolarSystemFactory(1, 3));
        const { planets, shipParams } = result.current;
        const currentPos = shipParams.pos.clone();
        const currentVel = shipParams.vel.clone();
        const difficulty = useGameStore.getState().settings.difficultyParams;

        let state: SpaceshipMovementResult = {
          orbitAngle: null,
          orbitDirection: shipParams.dir,
          capturedSpeed: null,
          currentOrbitRadius: null,
          steeringPlanetIndex: null,
          orbitingPlanetIndex: 1,
          crashedIntoPlanet: false,
          crashedPlanetIndex: null,
        };

        for (let step = 0; step < 200; step++) {
          planets[1].position.addScaledVector(planets[1].velocity, 0.002);
          state = calculateSimplifiedNextState({
            currentPos,
            currentVel,
            dt: 0.002,
            planets,
            orbitingPlanetIndex: 1,
            level: 1,
            orbitAngle: state.orbitAngle,
            orbitDirection: state.orbitDirection,
            capturedSpeed: state.capturedSpeed,
            currentOrbitRadius: state.currentOrbitRadius,
            steeringPlanetIndex: null,
            entrySpeed: state.entrySpeed,
            entryRadius: state.entryRadius,
            difficulty,
          });
          expect(state.orbitingPlanetIndex).toBe(1);
          expect(state.crashedIntoPlanet).toBe(false);
        }
      }

      useGameStore.getState().setDifficultyPreset(originalPreset);
    });

    it('should allow releasing from Planet 1 to reach the target portal across presets', () => {
      const presets: Exclude<DifficultyPreset, 'custom'>[] = ['easy', 'normal', 'hard'];
      const originalPreset = useGameStore.getState().settings.difficultyPreset;

      for (const preset of presets) {
        useGameStore.getState().setDifficultyPreset(preset);
        const { result } = renderHook(() => useSolarSystemFactory(1, 5));
        const { planets, shipParams, portalPosition, portalDist } = result.current;
        const difficulty = useGameStore.getState().settings.difficultyParams;

        // release from planet 1 aimed directly outward toward the portal
        const currentPos = shipParams.pos.clone();
        const outwardDir = portalPosition.clone().sub(currentPos).normalize();
        const currentVel = outwardDir.multiplyScalar(shipParams.vel.length());
        applyAnnihilationBoost(
          currentPos,
          currentVel,
          0.002,
          difficulty.annihilationBoostMultiplier,
        );

        let maxDistFromSun = currentPos.distanceTo(APP_SUN_POS);
        for (let step = 0; step < 400; step++) {
          calculateNewtonianNextState({
            currentPos,
            currentVel,
            dt: 0.005,
            planets: [planets[0]],
            orbitingPlanetIndex: null,
            level: 1,
            orbitAngle: null,
            orbitDirection: 1,
            capturedSpeed: null,
            currentOrbitRadius: null,
            steeringPlanetIndex: null,
            difficulty,
          });
          const distFromSun = currentPos.distanceTo(APP_SUN_POS);
          maxDistFromSun = Math.max(maxDistFromSun, distFromSun);
          if (distFromSun >= portalDist) {
            break;
          }
        }

        expect(maxDistFromSun).toBeGreaterThanOrEqual(portalDist);
      }

      useGameStore.getState().setDifficultyPreset(originalPreset);
    });

    it('should generate varied comet rotations, directions, eccentricities, and inner-biased sizes', () => {
      const seenQuadrants = new Set<number>();
      let counterClockwiseCount = 0;
      let clockwiseCount = 0;
      const normalizedSemiMajorAxes: number[] = [];

      for (let seed = 0; seed < 30; seed++) {
        const { result } = renderHook(() => useSolarSystemFactory(15, seed));
        const planets = result.current.planets.filter((body) => body.isPlanet);
        const comets = result.current.planets.filter(
          (body) => body.isComet && !body.isInterstellar,
        );
        const maxPlanetDistance = Math.max(...planets.map((planet) => planet.semiMajorAxis ?? 0));

        // regular planets must remain unrotated with default direction
        for (const planet of planets) {
          expect(planet.orbitRotation).toBeUndefined();
          expect(planet.orbitDirection).toBeUndefined();
        }

        for (const comet of comets) {
          const rotation = comet.orbitRotation ?? -1;
          expect(rotation).toBeGreaterThanOrEqual(0);
          expect(rotation).toBeLessThan(Math.PI * 2);
          seenQuadrants.add(Math.floor((rotation / (Math.PI * 2)) * 4));

          if (comet.orbitDirection === 1) {
            counterClockwiseCount++;
          } else if (comet.orbitDirection === -1) {
            clockwiseCount++;
          } else {
            throw new Error(`unexpected comet orbitDirection: ${comet.orbitDirection}`);
          }

          const semiMajorAxis = comet.semiMajorAxis ?? 0;
          const focusOffset = comet.focusOffset ?? 0;
          const eccentricity = focusOffset / semiMajorAxis;
          const periapsis = semiMajorAxis - focusOffset;

          expect(eccentricity).toBeGreaterThanOrEqual(0.1 - 1e-6);
          expect(eccentricity).toBeLessThanOrEqual(SOLAR_SYSTEM_COMET_ECCENTRICITY_MAX + 1e-6);
          expect(periapsis).toBeGreaterThanOrEqual(SOLAR_SYSTEM_COMET_MIN_PERIAPSIS - 1e-6);

          const normalizedAxis =
            (semiMajorAxis - SOLAR_SYSTEM_PLANET_START_DIST) /
            (maxPlanetDistance - SOLAR_SYSTEM_PLANET_START_DIST);
          normalizedSemiMajorAxes.push(normalizedAxis);
        }
      }

      // rotations should cover all four quadrants across seeds
      expect(seenQuadrants.size).toBe(4);
      // both orbital directions should be represented
      expect(counterClockwiseCount).toBeGreaterThan(0);
      expect(clockwiseCount).toBeGreaterThan(0);
      // mean normalized semi-major axis should fall below the uniform 0.5 midpoint
      const meanNormalizedAxis =
        normalizedSemiMajorAxes.reduce((sum, value) => sum + value, 0) /
        normalizedSemiMajorAxes.length;
      expect(meanNormalizedAxis).toBeLessThan(0.5);
    });

    it('should always spawn at least one hyperbolic interstellar Comet on every level', () => {
      for (const level of [1, 5, 15]) {
        const { result } = renderHook(() => useSolarSystemFactory(level, 7));
        const interstellarComets = result.current.planets.filter((body) => body.isInterstellar);

        expect(interstellarComets.length).toBeGreaterThanOrEqual(1);
        for (const comet of interstellarComets) {
          const semiMajorAxis = comet.semiMajorAxis ?? 0;
          const focusOffset = comet.focusOffset ?? 0;
          const eccentricity = focusOffset / semiMajorAxis;
          const periapsis = semiMajorAxis * (eccentricity - 1);

          expect(comet.isComet).toBe(true);
          expect(comet.isDormant).toBe(false);
          expect(comet.hyperbolicBound ?? 0).toBeGreaterThan(0);
          expect(comet.interstellarBoundaryRadius ?? 0).toBeGreaterThan(0);
          expect(comet.velocity.length()).toBeGreaterThan(0);
          expect(eccentricity).toBeGreaterThanOrEqual(
            SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MIN - 1e-6,
          );
          expect(periapsis).toBeGreaterThanOrEqual(SOLAR_SYSTEM_COMET_MIN_PERIAPSIS - 1e-6);
        }
      }
    });
  });
});
