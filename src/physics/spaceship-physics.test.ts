import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DIFFICULTY_PRESETS } from '../difficulty.config';
import type { CelestialBodyData } from '../entities/planet';
import {
  SOLAR_SYSTEM_ANNIHILATION_BOOST_MULTIPLIER,
  SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT,
  SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR,
  SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR,
  SOLAR_SYSTEM_SUN_GRAVITY_FACTOR,
  SOLAR_SYSTEM_VELOCITY_MAX,
} from '../entities/solar-system.config';
import { SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR } from '../entities/spaceship.config';
import {
  applyAnnihilationBoost,
  calculateNewtonianNextState,
  calculateNextState,
  calculateSimplifiedNextState,
  checkOrbitCapture,
  computeOrbitOverspeedFactor,
  computeOrbitReleaseHintFactor,
  computeSoftenedGravity,
  convertVelocityToPlanetFrame,
  type SpaceshipMovementResult,
} from './spaceship-physics';

describe('Spaceship Physics', () => {
  const mockPlanet: CelestialBodyData = {
    id: 'p1',
    position: new Vector3(0, 0, 0),
    velocity: new Vector3(0, 0, 0),
    radius: 10,
    mass: 2500,
    isSun: false,
    atmosphereRadius: 40,
    crashRadius: 11,
  };

  const dt = 0.01;

  describe('computeSoftenedGravity', () => {
    it('should apply softened gravity formula for planets and sun', () => {
      const planet: CelestialBodyData = { ...mockPlanet, mass: 100, radius: 10 };
      const sun: CelestialBodyData = {
        ...mockPlanet,
        id: 'sun',
        isSun: true,
        mass: 100,
        radius: 10,
      };
      const distSq = 100 * 100;
      const softening = 10 * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
      const expectedDenom = distSq + softening * softening;

      const planetAcc = computeSoftenedGravity(planet, distSq, DIFFICULTY_PRESETS.normal);
      const expectedPlanetAcc =
        (SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT * 100 * SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR) /
        expectedDenom;
      expect(planetAcc).toBeCloseTo(expectedPlanetAcc, 6);

      const sunAcc = computeSoftenedGravity(sun, distSq, DIFFICULTY_PRESETS.normal);
      const expectedSunAcc =
        (SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT * 100 * SOLAR_SYSTEM_SUN_GRAVITY_FACTOR) /
        expectedDenom;
      expect(sunAcc).toBeCloseTo(expectedSunAcc, 6);
    });
  });

  describe('calculateNextState (unified continuous physics)', () => {
    it('should use softened gravity parameters from config in Hard mode (no funnel)', () => {
      const currentPos = new Vector3(100, 0, 0);
      const currentVel = new Vector3(0, 0, 0);
      const stepDt = 1.0;
      const body: CelestialBodyData = {
        id: 'p1',
        position: new Vector3(0, 0, 0),
        mass: 1,
        radius: 1,
        velocity: new Vector3(),
        atmosphereRadius: 5,
        crashRadius: 1.1,
      };
      const expectedAcc = computeSoftenedGravity(body, 100 * 100, DIFFICULTY_PRESETS.hard);

      calculateNextState({
        currentPos,
        currentVel,
        dt: stepDt,
        planets: [body],
        orbitingPlanetIndex: null,
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        difficulty: DIFFICULTY_PRESETS.hard,
      });

      expect(Math.abs(currentVel.x)).toBeCloseTo(expectedAcc * stepDt, 5);
    });

    it('should curve shallow approaches INWARD and never steer away from the planet', () => {
      const posEasy = new Vector3(52, -30, 0);
      const velBefore = new Vector3(-200, 350, 0);
      const velEasy = velBefore.clone();
      const initialPos = posEasy.clone();

      calculateNextState({
        currentPos: posEasy,
        currentVel: velEasy,
        dt: 0.01,
        planets: [mockPlanet],
        orbitingPlanetIndex: null,
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      const deltaVel = velEasy.clone().sub(velBefore);
      // velocity change must have a strictly inward radial component (negative dot with position)
      expect(initialPos.dot(deltaVel)).toBeLessThan(0);
    });

    it('should apply stronger outer gravity funnel in Easy than Normal, and none in Hard', () => {
      const runSample = (preset: keyof typeof DIFFICULTY_PRESETS) => {
        const position = new Vector3(48, 0, 0);
        const velocity = new Vector3(0, 350, 0);
        calculateNextState({
          currentPos: position,
          currentVel: velocity,
          dt: 0.01,
          planets: [mockPlanet],
          orbitingPlanetIndex: null,
          level: 1,
          orbitAngle: null,
          orbitDirection: 1,
          capturedSpeed: null,
          currentOrbitRadius: null,
          steeringPlanetIndex: null,
          difficulty: {
            ...DIFFICULTY_PRESETS[preset],
            planetGravityMultiplier: 1.0,
          },
        });
        return -velocity.x;
      };

      const pullEasy = runSample('easy');
      const pullNormal = runSample('normal');
      const pullHard = runSample('hard');

      expect(pullEasy).toBeGreaterThan(pullNormal);
      expect(pullNormal).toBeGreaterThan(pullHard);
    });

    it('should apply drag and reduce radius in stabilized orbit', () => {
      const currentPos = new Vector3(40, 0, 0);
      const currentVel = new Vector3(0, 300, 0);
      const orbitRadius = 40;

      const state = calculateNextState({
        currentPos,
        currentVel,
        dt: 0.01,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: 300,
        currentOrbitRadius: orbitRadius,
        steeringPlanetIndex: null,
        entrySpeed: 300,
        entryRadius: 40,
        entryPhase: 'orbiting',
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      expect(state.capturedSpeed).toBeLessThan(300);
      expect(state.currentOrbitRadius).toBeLessThanOrEqual(orbitRadius);
    });

    it('should smoothly curve steep off-center entries around the core in Easy without crashing', () => {
      const currentPos = new Vector3(40, 0, 0);
      const currentVel = new Vector3(-280, 120, 0);
      let state: SpaceshipMovementResult = {
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        orbitingPlanetIndex: 0,
        crashedIntoPlanet: false,
        crashedPlanetIndex: null,
        entryPhase: null,
        entrySpeed: null,
        entryRadius: null,
      };

      for (let step = 0; step < 120; step++) {
        state = calculateSimplifiedNextState({
          currentPos,
          currentVel,
          dt: 0.005,
          planets: [mockPlanet],
          orbitingPlanetIndex: 0,
          level: 1,
          orbitAngle: state.orbitAngle,
          orbitDirection: state.orbitDirection,
          capturedSpeed: state.capturedSpeed,
          currentOrbitRadius: state.currentOrbitRadius,
          steeringPlanetIndex: null,
          entryPhase: state.entryPhase,
          entrySpeed: state.entrySpeed,
          entryRadius: state.entryRadius,
          difficulty: DIFFICULTY_PRESETS.easy,
        });
        expect(state.crashedIntoPlanet).toBe(false);
        expect(state.orbitingPlanetIndex).toBe(0);
      }

      // Spaceship remains safely inside the Atmosphere without bouncing out
      expect(currentPos.length()).toBeLessThanOrEqual(mockPlanet.atmosphereRadius * 1.02);
    });

    it('should allow dead-center core impacts to crash even in Easy mode', () => {
      const currentPos = new Vector3(40, 0, 0);
      const currentVel = new Vector3(-350, 0, 0);
      let crashed = false;
      let state: SpaceshipMovementResult = {
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        orbitingPlanetIndex: 0,
        crashedIntoPlanet: false,
        crashedPlanetIndex: null,
        entryPhase: null,
        entrySpeed: null,
        entryRadius: null,
      };

      for (let step = 0; step < 200; step++) {
        state = calculateSimplifiedNextState({
          currentPos,
          currentVel,
          dt: 0.005,
          planets: [mockPlanet],
          orbitingPlanetIndex: 0,
          level: 1,
          orbitAngle: state.orbitAngle,
          orbitDirection: state.orbitDirection,
          capturedSpeed: state.capturedSpeed,
          currentOrbitRadius: state.currentOrbitRadius,
          steeringPlanetIndex: null,
          entryPhase: state.entryPhase,
          entrySpeed: state.entrySpeed,
          entryRadius: state.entryRadius,
          difficulty: DIFFICULTY_PRESETS.easy,
        });
        if (state.crashedIntoPlanet) {
          crashed = true;
          break;
        }
      }

      expect(crashed).toBe(true);
    });

    it('should allow fast unstabilized trajectories to exit the Atmosphere naturally in Hard mode', () => {
      const currentPos = new Vector3(39, 0, 0);
      const currentVel = new Vector3(150, 900, 0);

      const state = calculateSimplifiedNextState({
        currentPos,
        currentVel,
        dt: 0.02,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: currentVel.length(),
        currentOrbitRadius: 39,
        steeringPlanetIndex: null,
        entrySpeed: currentVel.length(),
        entryRadius: 39,
        difficulty: DIFFICULTY_PRESETS.hard,
      });

      expect(state.orbitingPlanetIndex).toBeNull();
    });

    it('should apply annihilation boost preserving continuous world velocity', () => {
      const pVel = new Vector3(10, 0, 0);
      const relVel = new Vector3(0, 20, 0);
      const currentVel = relVel.clone();
      const p: CelestialBodyData = { ...mockPlanet, velocity: pVel };

      calculateNextState({
        currentPos: new Vector3(40, 0, 0),
        currentVel,
        dt: 0.1,
        planets: [p],
        orbitingPlanetIndex: 0,
        annihilatedPlanets: new Set([0]),
        lastAnnihilatedPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: 20,
        currentOrbitRadius: 40,
        steeringPlanetIndex: null,
        difficulty: DIFFICULTY_PRESETS.normal,
      });

      expect(currentVel.x).toBeCloseTo(10 * SOLAR_SYSTEM_ANNIHILATION_BOOST_MULTIPLIER, 5);
      expect(currentVel.y).toBeCloseTo(20 * SOLAR_SYSTEM_ANNIHILATION_BOOST_MULTIPLIER, 5);
    });

    it('should cap annihilation boost at SOLAR_SYSTEM_VELOCITY_MAX', () => {
      const currentVel = new Vector3(0, 1000, 0);
      const p: CelestialBodyData = { ...mockPlanet, velocity: new Vector3() };

      calculateNextState({
        currentPos: new Vector3(40, 0, 0),
        currentVel,
        dt: 0.1,
        planets: [p],
        orbitingPlanetIndex: 0,
        annihilatedPlanets: new Set([0]),
        lastAnnihilatedPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: 1000,
        currentOrbitRadius: 40,
        steeringPlanetIndex: null,
      });

      expect(currentVel.length()).toBe(SOLAR_SYSTEM_VELOCITY_MAX);
    });

    it('should NOT apply annihilation boost if lastAnnihilatedPlanetIndex is null', () => {
      const p: CelestialBodyData = { ...mockPlanet, position: new Vector3(0, 0, 0) };
      const currentVel = new Vector3(0, 100, 0);

      calculateNextState({
        currentPos: new Vector3(0, 20, 0),
        currentVel,
        dt: 0.01,
        planets: [p],
        orbitingPlanetIndex: null,
        annihilatedPlanets: new Set([0]),
        lastAnnihilatedPlanetIndex: null,
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
      });

      expect(currentVel.length()).toBeCloseTo(100, 2);
    });

    it('should keep orbiting Spaceship centered relative to a moving planet', () => {
      const movingPlanet: CelestialBodyData = {
        ...mockPlanet,
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(0, 50, 0),
      };
      const currentPos = new Vector3(40, 0, 0);
      const currentVel = new Vector3(0, 300, 0);

      calculateSimplifiedNextState({
        currentPos,
        currentVel,
        dt: 0.01,
        planets: [movingPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: 300,
        currentOrbitRadius: 40,
        steeringPlanetIndex: null,
        entrySpeed: 300,
        entryRadius: 40,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      // planet moves by (0, 0.5, 0) during dt=0.01; spaceship position includes that displacement
      expect(currentPos.y).toBeGreaterThan(3.4);
    });

    it('should immediately capture at any angle when touching atmosphere (via checkOrbitCapture)', () => {
      const currentPos = new Vector3(20, 0, 0);
      const currentVel = new Vector3(-100, 0, 0);

      const capturedIndex = checkOrbitCapture(currentPos, currentVel, [mockPlanet], new Set());

      expect(capturedIndex).toBe(0);
    });

    it('should detect collision with OTHER planets while in orbit', () => {
      const p2: CelestialBodyData = {
        id: 'p2',
        position: new Vector3(12, 0, 0),
        radius: 5,
        mass: 100,
        velocity: new Vector3(),
        atmosphereRadius: 10,
        crashRadius: 6,
      };

      const state = calculateSimplifiedNextState({
        currentPos: new Vector3(12, 0, 0),
        currentVel: new Vector3(0, 100, 0),
        dt,
        planets: [mockPlanet, p2],
        orbitingPlanetIndex: 0,
        level: 1,
        capturedSpeed: 100,
        currentOrbitRadius: 12,
        orbitAngle: 0,
        orbitDirection: 1,
        steeringPlanetIndex: null,
        entryPhase: 'orbiting',
        entrySpeed: 100,
        entryRadius: 40,
      });

      expect(state.crashedIntoPlanet).toBe(true);
    });

    it('should respect velocity cap', () => {
      const currentPos = new Vector3(500, 500, 0);
      const currentVel = new Vector3(2000, 0, 0);
      calculateNextState({
        currentPos,
        currentVel,
        dt: 0.1,
        planets: [],
        orbitingPlanetIndex: null,
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
      });
      expect(currentVel.length()).toBeLessThanOrEqual(SOLAR_SYSTEM_VELOCITY_MAX);
    });

    it('should apply outer gravity funnel perpendicularly without adding speed boost', () => {
      const positionBase = new Vector3(44, -25, 0);
      const velocityNoFunnel = new Vector3(-200, 350, 0);
      const velocityWithFunnel = velocityNoFunnel.clone();

      calculateNextState({
        currentPos: positionBase.clone(),
        currentVel: velocityNoFunnel,
        dt: 0.005,
        planets: [mockPlanet],
        orbitingPlanetIndex: null,
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        difficulty: {
          ...DIFFICULTY_PRESETS.easy,
          outerFunnelStrength: 0,
        },
      });

      calculateNextState({
        currentPos: positionBase.clone(),
        currentVel: velocityWithFunnel,
        dt: 0.005,
        planets: [mockPlanet],
        orbitingPlanetIndex: null,
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      // perpendicular funnel curves trajectory inward without inflating speed vs no-funnel baseline
      expect(velocityWithFunnel.length()).toBeLessThan(velocityNoFunnel.length() * 1.01);
      const deltaVelFunnel = velocityWithFunnel.clone().sub(velocityNoFunnel);
      expect(positionBase.dot(deltaVelFunnel)).toBeLessThan(0);
    });

    it('should cap secondary-body gravity while orbiting so a close comet cannot spike velocity', () => {
      const closeComet: CelestialBodyData = {
        id: 'c1',
        position: new Vector3(45, 0, 0),
        velocity: new Vector3(0, 0, 0),
        radius: 2.5,
        mass: 2000,
        isSun: false,
        isComet: true,
        atmosphereRadius: 5,
        crashRadius: 3,
      };
      const currentPos = new Vector3(40, 0, 0);
      const currentVel = new Vector3(0, 300, 0);

      calculateSimplifiedNextState({
        currentPos,
        currentVel,
        dt: 0.01,
        planets: [mockPlanet, closeComet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: 300,
        currentOrbitRadius: 40,
        steeringPlanetIndex: null,
        entrySpeed: 300,
        entryRadius: 40,
        difficulty: DIFFICULTY_PRESETS.hard,
      });

      // speed remains close to initial orbital speed even with a massive comet only 5 units away
      expect(currentVel.length()).toBeLessThan(315);
    });

    it('should attenuate unnatural dive speed boost on approach in Easy compared to Hard', () => {
      const simulateApproach = (preset: keyof typeof DIFFICULTY_PRESETS) => {
        const position = new Vector3(110, 0, 0);
        const velocity = new Vector3(-300, 120, 0);
        const startSpeed = velocity.length();

        for (let step = 0; step < 40; step++) {
          calculateNextState({
            currentPos: position,
            currentVel: velocity,
            dt: 0.005,
            planets: [mockPlanet],
            orbitingPlanetIndex: null,
            level: 1,
            orbitAngle: null,
            orbitDirection: 1,
            capturedSpeed: null,
            currentOrbitRadius: null,
            steeringPlanetIndex: null,
            difficulty: {
              ...DIFFICULTY_PRESETS[preset],
              planetGravityMultiplier: 1.0,
              outerFunnelStrength: 0,
            },
          });
        }

        return velocity.length() / startSpeed;
      };

      const easySpeedRatio = simulateApproach('easy');
      const hardSpeedRatio = simulateApproach('hard');

      expect(easySpeedRatio).toBeLessThan(1.15);
      expect(hardSpeedRatio).toBeGreaterThan(easySpeedRatio);
    });

    it('should preserve speed while smoothly settling steep 60-degree entries into orbit in Easy', () => {
      const currentPos = new Vector3(40, 0, 0);
      // 60-degree entry angle: radial = -346.4, tangential = 200, total speed = 400
      const currentVel = new Vector3(-346.4, 200, 0);
      let state: SpaceshipMovementResult = {
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        orbitingPlanetIndex: 0,
        crashedIntoPlanet: false,
        crashedPlanetIndex: null,
      };

      for (let step = 0; step < 60; step++) {
        state = calculateSimplifiedNextState({
          currentPos,
          currentVel,
          dt: 0.005,
          planets: [mockPlanet],
          orbitingPlanetIndex: 0,
          level: 1,
          orbitAngle: state.orbitAngle,
          orbitDirection: state.orbitDirection,
          capturedSpeed: state.capturedSpeed,
          currentOrbitRadius: state.currentOrbitRadius,
          steeringPlanetIndex: null,
          entrySpeed: state.entrySpeed,
          entryRadius: state.entryRadius,
          difficulty: DIFFICULTY_PRESETS.easy,
        });
        expect(state.crashedIntoPlanet).toBe(false);
        expect(state.orbitingPlanetIndex).toBe(0);
      }

      // radial momentum is redirected into orbital speed instead of dropped (should stay > 340)
      expect(currentVel.length()).toBeGreaterThan(340);
    });
  });

  describe('computeOrbitOverspeedFactor', () => {
    it('should return 0 when orbit stabilization locks the orbit inside the Atmosphere', () => {
      const factor = computeOrbitOverspeedFactor(mockPlanet, 2000, DIFFICULTY_PRESETS.easy);
      expect(factor).toBe(0);
    });

    it('should return 0 in Normal and Hard when speed is at or below the start threshold', () => {
      const atmosphereRadius = mockPlanet.atmosphereRadius;
      const normalGravity = computeSoftenedGravity(
        mockPlanet,
        atmosphereRadius * atmosphereRadius,
        DIFFICULTY_PRESETS.normal,
      );
      const maxBoundSpeed = Math.sqrt(normalGravity * atmosphereRadius);

      expect(
        computeOrbitOverspeedFactor(mockPlanet, maxBoundSpeed * 0.9, DIFFICULTY_PRESETS.normal),
      ).toBe(0);
      expect(
        computeOrbitOverspeedFactor(mockPlanet, maxBoundSpeed * 1.02, DIFFICULTY_PRESETS.normal),
      ).toBe(0);
      expect(
        computeOrbitOverspeedFactor(mockPlanet, maxBoundSpeed * 1.05, DIFFICULTY_PRESETS.normal),
      ).toBe(0);
      expect(
        computeOrbitOverspeedFactor(mockPlanet, maxBoundSpeed * 0.9, DIFFICULTY_PRESETS.hard),
      ).toBe(0);
    });

    it('should scale smoothly from 0 to 1 between start and full ratios in Normal and Hard', () => {
      const atmosphereRadius = mockPlanet.atmosphereRadius;
      const normalGravity = computeSoftenedGravity(
        mockPlanet,
        atmosphereRadius * atmosphereRadius,
        DIFFICULTY_PRESETS.normal,
      );
      const maxBoundSpeed = Math.sqrt(normalGravity * atmosphereRadius);

      const slightOverspeedFactor = computeOrbitOverspeedFactor(
        mockPlanet,
        maxBoundSpeed * 1.2,
        DIFFICULTY_PRESETS.normal,
      );
      const heavyOverspeedFactor = computeOrbitOverspeedFactor(
        mockPlanet,
        maxBoundSpeed * 1.35,
        DIFFICULTY_PRESETS.normal,
      );
      const hardOverspeedFactor = computeOrbitOverspeedFactor(
        mockPlanet,
        maxBoundSpeed * 1.35,
        DIFFICULTY_PRESETS.hard,
      );

      expect(slightOverspeedFactor).toBeCloseTo(0.5, 5);
      expect(heavyOverspeedFactor).toBe(1);
      expect(hardOverspeedFactor).toBeGreaterThan(0);
    });

    it('should report consistent overspeed factor across different orbital distances for the same speed', () => {
      const atmosphereRadius = mockPlanet.atmosphereRadius;
      const normalGravity = computeSoftenedGravity(
        mockPlanet,
        atmosphereRadius * atmosphereRadius,
        DIFFICULTY_PRESETS.normal,
      );
      const maxBoundSpeed = Math.sqrt(normalGravity * atmosphereRadius);
      const testSpeed = maxBoundSpeed * 1.25;

      const innerState = calculateSimplifiedNextState({
        currentPos: new Vector3(22, 0, 0),
        currentVel: new Vector3(0, testSpeed, 0),
        dt: 0.005,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: testSpeed,
        currentOrbitRadius: 22,
        steeringPlanetIndex: null,
        entrySpeed: testSpeed,
        entryRadius: 22,
        difficulty: DIFFICULTY_PRESETS.normal,
      });
      const outerState = calculateSimplifiedNextState({
        currentPos: new Vector3(38, 0, 0),
        currentVel: new Vector3(0, testSpeed, 0),
        dt: 0.005,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: testSpeed,
        currentOrbitRadius: 38,
        steeringPlanetIndex: null,
        entrySpeed: testSpeed,
        entryRadius: 38,
        difficulty: DIFFICULTY_PRESETS.normal,
      });

      expect(innerState.orbitOverspeedFactor).toBeGreaterThan(0);
      expect(outerState.orbitOverspeedFactor).toBeGreaterThan(0);
      expect(innerState.orbitOverspeedFactor).toBeCloseTo(outerState.orbitOverspeedFactor ?? 0, 1);
    });

    it('should report orbitOverspeedFactor > 0 for overspeed orbit in Normal and 0 for bound/easy/exited', () => {
      const atmosphereRadius = mockPlanet.atmosphereRadius;
      const normalGravity = computeSoftenedGravity(
        mockPlanet,
        atmosphereRadius * atmosphereRadius,
        DIFFICULTY_PRESETS.normal,
      );
      const maxBoundSpeed = Math.sqrt(normalGravity * atmosphereRadius);
      const orbitalDistance = 35;

      // overspeed orbit in Normal
      const overspeedState = calculateSimplifiedNextState({
        currentPos: new Vector3(orbitalDistance, 0, 0),
        currentVel: new Vector3(0, maxBoundSpeed * 1.4, 0),
        dt: 0.005,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: maxBoundSpeed * 1.4,
        currentOrbitRadius: orbitalDistance,
        steeringPlanetIndex: null,
        entrySpeed: maxBoundSpeed * 1.4,
        entryRadius: orbitalDistance,
        difficulty: DIFFICULTY_PRESETS.normal,
      });
      expect(overspeedState.orbitOverspeedFactor).toBeGreaterThan(0);

      // bound orbit in Normal
      const boundState = calculateSimplifiedNextState({
        currentPos: new Vector3(orbitalDistance, 0, 0),
        currentVel: new Vector3(0, maxBoundSpeed * 0.85, 0),
        dt: 0.005,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: maxBoundSpeed * 0.85,
        currentOrbitRadius: orbitalDistance,
        steeringPlanetIndex: null,
        entrySpeed: maxBoundSpeed * 0.85,
        entryRadius: orbitalDistance,
        difficulty: DIFFICULTY_PRESETS.normal,
      });
      expect(boundState.orbitOverspeedFactor).toBe(0);

      // Easy mode always returns 0
      const easyState = calculateSimplifiedNextState({
        currentPos: new Vector3(orbitalDistance, 0, 0),
        currentVel: new Vector3(0, maxBoundSpeed * 2.0, 0),
        dt: 0.005,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: maxBoundSpeed * 2.0,
        currentOrbitRadius: orbitalDistance,
        steeringPlanetIndex: null,
        entrySpeed: maxBoundSpeed * 2.0,
        entryRadius: orbitalDistance,
        difficulty: DIFFICULTY_PRESETS.easy,
      });
      expect(easyState.orbitOverspeedFactor).toBe(0);

      // exited Atmosphere returns 0
      const exitedState = calculateSimplifiedNextState({
        currentPos: new Vector3(mockPlanet.atmosphereRadius * 1.05, 0, 0),
        currentVel: new Vector3(200, 300, 0),
        dt: 0.01,
        planets: [mockPlanet],
        orbitingPlanetIndex: 0,
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: 360,
        currentOrbitRadius: mockPlanet.atmosphereRadius * 1.05,
        steeringPlanetIndex: null,
        entrySpeed: 360,
        entryRadius: mockPlanet.atmosphereRadius,
        difficulty: DIFFICULTY_PRESETS.normal,
      });
      expect(exitedState.orbitingPlanetIndex).toBeNull();
      expect(exitedState.orbitOverspeedFactor).toBe(0);
    });

    it('should ignore dormant interstellar Comets for gravity, capture, and crashes', () => {
      const dormantComet: CelestialBodyData = {
        id: 'ic1',
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(),
        mass: 10000,
        radius: 10,
        atmosphereRadius: 50,
        crashRadius: 12,
        isComet: true,
        isInterstellar: true,
        isDormant: true,
      };

      const capturedIndex = checkOrbitCapture(
        new Vector3(0, 0, 0),
        new Vector3(100, 0, 0),
        [dormantComet],
        new Set(),
      );
      expect(capturedIndex).toBeNull();

      const currentPos = new Vector3(5, 0, 0);
      const currentVel = new Vector3(100, 0, 0);
      const newtonianResult = calculateNewtonianNextState({
        currentPos,
        currentVel,
        dt: 0.016,
        planets: [dormantComet],
        orbitingPlanetIndex: null,
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        difficulty: DIFFICULTY_PRESETS.hard,
      });
      expect(newtonianResult.crashedIntoPlanet).toBe(false);
      // velocity stays completely unchanged with zero gravity pull
      expect(currentVel.x).toBeCloseTo(100, 5);
      expect(currentVel.y).toBeCloseTo(0, 5);
    });
  });

  describe('continuous world-velocity frame handoff', () => {
    it('preserves exact world velocity and heading when capturing into a moving planet Atmosphere', () => {
      const movingPlanet: CelestialBodyData = {
        ...mockPlanet,
        position: new Vector3(0, 200, 0),
        velocity: new Vector3(-180, -35, 0),
      };
      const incomingWorldVelocity = new Vector3(120, 820, 0);
      const localVelocity = incomingWorldVelocity.clone();

      convertVelocityToPlanetFrame(localVelocity, movingPlanet.velocity);

      // local + planet velocity must equal the exact incoming world velocity (0 deg kink)
      const effectiveWorldVelocity = localVelocity.clone().add(movingPlanet.velocity);
      expect(effectiveWorldVelocity.x).toBeCloseTo(incomingWorldVelocity.x, 6);
      expect(effectiveWorldVelocity.y).toBeCloseTo(incomingWorldVelocity.y, 6);
    });

    it('preserves exact world heading and applies boost on annihilation of a moving planet', () => {
      const movingPlanet: CelestialBodyData = {
        ...mockPlanet,
        position: new Vector3(0, 200, 0),
        velocity: new Vector3(-180, -35, 0),
      };
      const worldPos = new Vector3(30, 200, 0);
      const localVel = new Vector3(100, 400, 0);
      const worldVelBefore = localVel.clone().add(movingPlanet.velocity);
      const headingBefore = Math.atan2(worldVelBefore.y, worldVelBefore.x);
      const speedBefore = worldVelBefore.length();
      const boostMultiplier = 1.15;

      const result = calculateSimplifiedNextState({
        currentPos: worldPos,
        currentVel: localVel,
        dt: 0.005,
        planets: [movingPlanet],
        orbitingPlanetIndex: 0,
        annihilatedPlanets: new Set([0]),
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: localVel.length(),
        currentOrbitRadius: 30,
        steeringPlanetIndex: null,
        entrySpeed: localVel.length(),
        entryRadius: 30,
        difficulty: { ...DIFFICULTY_PRESETS.hard, annihilationBoostMultiplier: boostMultiplier },
      });

      const headingAfter = Math.atan2(localVel.y, localVel.x);
      expect(result.orbitingPlanetIndex).toBeNull();
      expect(headingAfter).toBeCloseTo(headingBefore, 5);
      expect(localVel.length()).toBeCloseTo(
        Math.min(speedBefore * boostMultiplier, SOLAR_SYSTEM_VELOCITY_MAX),
        3,
      );
    });

    it('converts velocity back to world space on natural Atmosphere exit from a moving planet', () => {
      const movingPlanet: CelestialBodyData = {
        ...mockPlanet,
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(-150, 25, 0),
        atmosphereRadius: 40,
      };
      const position = new Vector3(40.7, 0, 0);
      const localVelocity = new Vector3(600, 200, 0);
      const expectedWorldVelocityBeforeStep = localVelocity.clone().add(movingPlanet.velocity);
      const dt = 0.001;

      const result = calculateSimplifiedNextState({
        currentPos: position,
        currentVel: localVelocity,
        dt,
        planets: [movingPlanet],
        orbitingPlanetIndex: 0,
        annihilatedPlanets: new Set(),
        level: 1,
        orbitAngle: 0,
        orbitDirection: 1,
        capturedSpeed: localVelocity.length(),
        currentOrbitRadius: 40.7,
        steeringPlanetIndex: null,
        entrySpeed: localVelocity.length(),
        entryRadius: 40,
        difficulty: DIFFICULTY_PRESETS.hard,
      });

      expect(result.orbitingPlanetIndex).toBeNull();
      const headingBefore = Math.atan2(
        expectedWorldVelocityBeforeStep.y,
        expectedWorldVelocityBeforeStep.x,
      );
      const headingAfter = Math.atan2(localVelocity.y, localVelocity.x);
      // only tiny gravity deflection over dt = 0.001, zero frame-jump discontinuity
      expect(Math.abs(headingAfter - headingBefore)).toBeLessThan(0.01);
    });

    it('supports applyAnnihilationBoost directly with optional planetVelocity', () => {
      const pos = new Vector3(0, 0, 0);
      const vel = new Vector3(0, 300, 0);
      const planetVel = new Vector3(-100, 0, 0);

      applyAnnihilationBoost(pos, vel, 0.01, 1.2, planetVel);

      // expected world velocity before boost: (-100, 300), scaled by 1.2 -> (-120, 360)
      expect(vel.x).toBeCloseTo(-120, 4);
      expect(vel.y).toBeCloseTo(360, 4);
    });
  });

  describe('computeOrbitReleaseHintFactor', () => {
    const createSunBody = (): CelestialBodyData => ({
      id: 'sun',
      position: new Vector3(0, 0, 0),
      velocity: new Vector3(0, 0, 0),
      mass: 1000000,
      radius: 20,
      atmosphereRadius: 20,
      crashRadius: 20,
      isSun: true,
    });

    const createPlanetBody = (
      id: string,
      positionX: number,
      positionY: number,
      atmosphereRadius: number,
    ): CelestialBodyData => ({
      id,
      position: new Vector3(positionX, positionY, 0),
      velocity: new Vector3(0, 0, 0),
      mass: 10000,
      radius: 10,
      atmosphereRadius,
      crashRadius: 11,
      isPlanet: true,
    });

    it('should return high value when aimed directly at the next planet', () => {
      const planets = [
        createSunBody(),
        createPlanetBody('p1', 0, 300, 40),
        createPlanetBody('p2', 220, 300, 50),
      ];

      const factor = computeOrbitReleaseHintFactor({
        spaceshipPosition: new Vector3(0, 340, 0),
        spaceshipVelocity: new Vector3(450, 0, 0),
        planets,
        orbitingPlanetIndex: 1,
        totalPlanets: 2,
        annihilatedPlanets: new Set(),
        portalPosition: new Vector3(400, 300, 0),
        sunRadius: 20,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      expect(factor).toBeGreaterThanOrEqual(SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR);
      expect(factor).toBeLessThanOrEqual(1);
    });

    it('should return an intermediate value when aimed slightly off the next planet', () => {
      const planets = [
        createSunBody(),
        createPlanetBody('p1', 0, 300, 40),
        createPlanetBody('p2', 220, 300, 50),
      ];

      const bullseyeFactor = computeOrbitReleaseHintFactor({
        spaceshipPosition: new Vector3(0, 340, 0),
        spaceshipVelocity: new Vector3(450, 0, 0),
        planets,
        orbitingPlanetIndex: 1,
        totalPlanets: 2,
        annihilatedPlanets: new Set(),
        portalPosition: new Vector3(400, 300, 0),
        sunRadius: 20,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      const angledFactor = computeOrbitReleaseHintFactor({
        spaceshipPosition: new Vector3(0, 340, 0),
        spaceshipVelocity: new Vector3(450, -150, 0),
        planets,
        orbitingPlanetIndex: 1,
        totalPlanets: 2,
        annihilatedPlanets: new Set(),
        portalPosition: new Vector3(400, 300, 0),
        sunRadius: 20,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      expect(angledFactor).toBeGreaterThan(0);
      expect(angledFactor).toBeLessThan(bullseyeFactor);
    });

    it('should return 0 when aimed away from the next planet even when close', () => {
      const planets = [
        createSunBody(),
        createPlanetBody('p1', 0, 300, 40),
        createPlanetBody('p2', 120, 300, 50),
      ];

      const factor = computeOrbitReleaseHintFactor({
        spaceshipPosition: new Vector3(0, 340, 0),
        spaceshipVelocity: new Vector3(-450, 0, 0),
        planets,
        orbitingPlanetIndex: 1,
        totalPlanets: 2,
        annihilatedPlanets: new Set(),
        portalPosition: new Vector3(400, 300, 0),
        sunRadius: 20,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      expect(factor).toBe(0);
    });

    it('should return 0 when the release trajectory crashes into the Sun', () => {
      const planets = [
        createSunBody(),
        createPlanetBody('p1', 0, 250, 40),
        createPlanetBody('p2', 0, -250, 50),
      ];

      const factor = computeOrbitReleaseHintFactor({
        spaceshipPosition: new Vector3(0, 210, 0),
        spaceshipVelocity: new Vector3(0, -500, 0),
        planets,
        orbitingPlanetIndex: 1,
        totalPlanets: 2,
        annihilatedPlanets: new Set(),
        portalPosition: new Vector3(0, -400, 0),
        sunRadius: 40,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      expect(factor).toBe(0);
    });

    it('should return high value when on the outermost planet aimed at the Target Portal', () => {
      const planets = [createSunBody(), createPlanetBody('p1', 0, 300, 40)];

      const factor = computeOrbitReleaseHintFactor({
        spaceshipPosition: new Vector3(0, 340, 0),
        spaceshipVelocity: new Vector3(0, 450, 0),
        planets,
        orbitingPlanetIndex: 1,
        totalPlanets: 1,
        annihilatedPlanets: new Set(),
        portalPosition: new Vector3(0, 480, 0),
        sunRadius: 20,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      expect(factor).toBeGreaterThanOrEqual(SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR);
    });

    it('should return 0 when orbiting a Comet instead of a planet', () => {
      const cometBody: CelestialBodyData = {
        id: 'c1',
        position: new Vector3(0, 300, 0),
        velocity: new Vector3(0, 0, 0),
        mass: 5000,
        radius: 6,
        atmosphereRadius: 30,
        crashRadius: 7,
        isComet: true,
        isPlanet: false,
      };
      const planets = [createSunBody(), createPlanetBody('p1', 0, 150, 35), cometBody];

      const factor = computeOrbitReleaseHintFactor({
        spaceshipPosition: new Vector3(0, 330, 0),
        spaceshipVelocity: new Vector3(0, 450, 0),
        planets,
        orbitingPlanetIndex: 2,
        totalPlanets: 1,
        annihilatedPlanets: new Set(),
        portalPosition: new Vector3(0, 450, 0),
        sunRadius: 20,
        difficulty: DIFFICULTY_PRESETS.easy,
      });

      expect(factor).toBe(0);
    });
  });

  describe('crashedPlanetIndex detection', () => {
    const createSunFixture = (): CelestialBodyData => ({
      id: 'sun',
      position: new Vector3(0, 0, 0),
      velocity: new Vector3(0, 0, 0),
      mass: 20000,
      radius: 10,
      atmosphereRadius: 10,
      crashRadius: 10,
      isSun: true,
    });

    it('returns the exact Comet index when a high-speed grazing hit exits crashRadius after integration', () => {
      const cometBody: CelestialBodyData = {
        id: 'c1',
        position: new Vector3(100, 0, 0),
        velocity: new Vector3(0, 0, 0),
        mass: 440,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3.0,
        isComet: true,
        isPlanet: false,
      };
      const planets = [createSunFixture(), cometBody];
      const currentPos = new Vector3(100, -2.5, 0);
      const currentVel = new Vector3(0, 600, 0);

      const result = calculateNextState({
        currentPos,
        currentVel,
        dt: 0.02,
        planets,
        orbitingPlanetIndex: null,
        annihilatedPlanets: new Set(),
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        difficulty: DIFFICULTY_PRESETS.hard,
      });

      // post-integration position has moved far outside crashRadius
      expect(currentPos.distanceTo(cometBody.position)).toBeGreaterThan(cometBody.crashRadius);
      expect(result.crashedIntoPlanet).toBe(true);
      expect(result.crashedPlanetIndex).toBe(1);
    });

    it('detects a hit when post-integration position enters a body crashRadius', () => {
      const cometBody: CelestialBodyData = {
        id: 'c1',
        position: new Vector3(100, 0, 0),
        velocity: new Vector3(0, 0, 0),
        mass: 440,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3.0,
        isComet: true,
        isPlanet: false,
      };
      const planets = [createSunFixture(), cometBody];
      const currentPos = new Vector3(100, -3.2, 0);
      const currentVel = new Vector3(0, 200, 0);

      const result = calculateNextState({
        currentPos,
        currentVel,
        dt: 0.005,
        planets,
        orbitingPlanetIndex: null,
        annihilatedPlanets: new Set(),
        level: 1,
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        steeringPlanetIndex: null,
        difficulty: DIFFICULTY_PRESETS.hard,
      });

      expect(result.crashedIntoPlanet).toBe(true);
      expect(result.crashedPlanetIndex).toBe(1);
    });
  });
});
