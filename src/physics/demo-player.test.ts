import { renderHook } from '@testing-library/react';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  DIFFICULTY_INITIAL_ORBIT_SPEED,
  DIFFICULTY_PRESETS,
  DIFFICULTY_SUN_GROWTH,
} from '../difficulty.config';
import type { CelestialBodyData } from '../entities/planet';
import { PORTALS_PORTAL_DIST_OFFSET, PORTALS_PORTAL_SIZE } from '../entities/portal.config';
import {
  SOLAR_SYSTEM_COMET_OMEGA,
  SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
  SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT,
  SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR,
  SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR,
  SOLAR_SYSTEM_PLANET_OMEGA,
  SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR,
  SOLAR_SYSTEM_START_PLANET_GRAVITY_MARGIN,
} from '../entities/solar-system.config';
import { PHYSICS_SUN_MASS, SUN_CORE_SIZE } from '../entities/sun.config';
import { useSolarSystemFactory } from '../hooks/use-solar-system-factory';
import { scaleAsymptotic } from '../utils/difficulty';
import { downsampleTrajectoryBuffer, planDemoPlayerRelease } from './demo-player';
import {
  DEMO_PLAYER_COMET_IMPACT_MARGIN,
  DEMO_PLAYER_DEFAULT_SETTINGS,
  DEMO_PLAYER_FINE_SIM_STEP,
  DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS,
  DEMO_PLAYER_PRERELEASE_REFINE_WINDOW,
  DEMO_PLAYER_TRAJECTORY_MAX_POINTS,
} from './demo-player.config';
import { calculatePlanetNextState, getPlanetOrbitState } from './solar-system-physics';
import {
  calculateNextState,
  checkOrbitCapture,
  convertVelocityToPlanetFrame,
} from './spaceship-physics';

// extended timeout for headless multi-hop simulation tests under coverage instrumentation
const DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS = 30_000;

/**
 * Creates a deterministic sun body at the origin for planner tests
 */
function createTestSun(): CelestialBodyData {
  return {
    id: 'Sun',
    position: new Vector3(0, 0, 0),
    velocity: new Vector3(0, 0, 0),
    radius: 10,
    atmosphereRadius: 10,
    crashRadius: 10,
    mass: PHYSICS_SUN_MASS,
    color: '#ffcc00',
    isSun: true,
    isPlanet: false,
    isComet: false,
    hasRings: false,
    currentAngle: 0,
    semiMajorAxis: 0,
    semiMinorAxis: 0,
    focusOffset: 0,
    orbitRotation: 0,
    orbitDirection: 1,
    rotationSpeed: 0,
  };
}

/**
 * Creates a deterministic circularly orbiting planet aligned along +Y
 */
function createTestPlanet(options: {
  name: string;
  orbitRadius: number;
  planetRadius: number;
  atmosphereRadius: number;
  mass?: number;
  angle?: number;
}): CelestialBodyData {
  const angle = options.angle ?? Math.PI / 2;
  const positionX = Math.cos(angle) * options.orbitRadius;
  const positionY = Math.sin(angle) * options.orbitRadius;
  const velocityX = -Math.sin(angle) * options.orbitRadius * SOLAR_SYSTEM_PLANET_OMEGA;
  const velocityY = Math.cos(angle) * options.orbitRadius * SOLAR_SYSTEM_PLANET_OMEGA;

  return {
    id: options.name,
    position: new Vector3(positionX, positionY, 0),
    velocity: new Vector3(velocityX, velocityY, 0),
    radius: options.planetRadius,
    atmosphereRadius: options.atmosphereRadius,
    crashRadius: options.planetRadius + 1,
    mass: options.mass ?? 2600,
    color: '#44aaff',
    isSun: false,
    isPlanet: true,
    isComet: false,
    hasRings: false,
    currentAngle: angle,
    semiMajorAxis: options.orbitRadius,
    semiMinorAxis: options.orbitRadius,
    focusOffset: 0,
    orbitRotation: 0,
    orbitDirection: 1,
    rotationSpeed: 0,
  };
}

/**
 * Creates a test Comet body crossing between the inner planet and target portal
 */
function createTestComet(positionX: number, positionY: number): CelestialBodyData {
  return {
    id: 'Comet',
    position: new Vector3(positionX, positionY, 0),
    velocity: new Vector3(0, 0, 0),
    radius: 3,
    atmosphereRadius: 16,
    crashRadius: 4,
    mass: 60,
    color: '#88eeff',
    isSun: false,
    isPlanet: false,
    isComet: true,
    hasRings: false,
    currentAngle: 0,
    semiMajorAxis: 140,
    semiMinorAxis: 140,
    focusOffset: 0,
    orbitRotation: 0,
    orbitDirection: 1,
    rotationSpeed: 0,
  };
}

/**
 * Runs a closed-loop headless simulation using the Demo Player planner until portal reach or limit
 */
function simulateLevelWithDemoPlayer(options: {
  planets: CelestialBodyData[];
  totalPlanets: number;
  difficultyKey: 'easy' | 'normal' | 'hard';
  skipStrategy?: 'off' | 'opportunistic' | 'aggressive';
  avoidFullOrbits?: boolean;
  useComets?: boolean;
  liveStepDeltaTime?: number;
  /** level number passed to the planner and physics (defaults to 1) */
  level?: number;
  /** initial sun radius (defaults to 10) */
  initialSunRadius?: number;
  /** exponential sun growth rate per physics second (defaults to 0.02) */
  sunGrowthRate?: number;
}) {
  const simulationLevel = options.level ?? 1;
  const liveStepDeltaTime = options.liveStepDeltaTime ?? (1 / 60) * 0.1;
  const maxSimulationSteps = Math.ceil(10 / liveStepDeltaTime);
  const difficulty = DIFFICULTY_PRESETS[options.difficultyKey];
  const planets = options.planets.map((body) => ({
    ...body,
    position: body.position.clone(),
    velocity: body.velocity.clone(),
  }));
  const firstPlanet = planets[1];
  const startRadius = firstPlanet.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;
  const initialSpeed = DIFFICULTY_INITIAL_ORBIT_SPEED.start * difficulty.initialSpeedMultiplier;
  // match useSolarSystemFactory so planet 1 holds a bound circular orbit on all difficulties
  const softeningRadius = firstPlanet.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
  const effectivePlanetGravityFactor =
    SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
    SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR *
    Math.max(0.1, difficulty.planetGravityMultiplier);
  const minCircularMass =
    (initialSpeed *
      initialSpeed *
      (startRadius * startRadius + softeningRadius * softeningRadius)) /
    (effectivePlanetGravityFactor * startRadius);
  firstPlanet.mass = Math.max(
    firstPlanet.mass,
    minCircularMass * SOLAR_SYSTEM_START_PLANET_GRAVITY_MARGIN,
  );
  const spaceshipPosition = new Vector3(
    firstPlanet.position.x + startRadius,
    firstPlanet.position.y,
    0,
  );
  const spaceshipVelocity = new Vector3(0, -initialSpeed, 0);
  const annihilatedPlanets = new Set<number>();

  let orbitingPlanetIndex: number | null = 1;
  let orbitAngle: number | null = 0;
  let orbitDirection = -1;
  let capturedSpeed: number | null = initialSpeed;
  let currentOrbitRadius: number | null = startRadius;
  let entrySpeed: number | null = initialSpeed;
  let entryRadius: number | null = startRadius;
  let sunRadius = options.initialSunRadius ?? 10;
  let portalOrbitAngle = planets[options.totalPlanets].currentAngle ?? Math.PI / 2;
  const sunGrowthRate = options.sunGrowthRate ?? 0.02;
  const demoSettings = {
    ...DEMO_PLAYER_DEFAULT_SETTINGS,
    enabled: true,
    skipStrategy: options.skipStrategy ?? 'opportunistic',
    avoidFullOrbits: options.avoidFullOrbits ?? true,
    useComets: options.useComets ?? true,
  };

  const plansByPlanet = new Map<number, { targetType: string; targetPlanetIndex: number | null }>();
  let activePlan = planDemoPlayerRelease({
    spaceshipPosition,
    spaceshipVelocity,
    orbitAngle,
    orbitDirection,
    capturedSpeed,
    currentOrbitRadius,
    entrySpeed,
    entryRadius,
    sourcePlanetIndex: 1,
    totalPlanets: options.totalPlanets,
    planets,
    annihilatedPlanets,
    sunRadius,
    sunMass: planets[0].mass,
    sunGrowthRate,
    fineSimulationStep: liveStepDeltaTime,
    level: simulationLevel,
    difficulty,
    demoSettings,
  });
  plansByPlanet.set(1, {
    targetType: activePlan.targetType,
    targetPlanetIndex: activePlan.targetPlanetIndex,
  });

  // check immediate release before stepping the simulation loop
  if (!activePlan.hasReleased && activePlan.releaseDelay === 0) {
    activePlan.hasReleased = true;
    annihilatedPlanets.add(1);
  }

  for (let stepIndex = 0; stepIndex < maxSimulationSteps; stepIndex++) {
    const sunPosition = planets[0].position;
    for (let bodyIndex = 1; bodyIndex < planets.length; bodyIndex++) {
      planets[bodyIndex].currentAngle = calculatePlanetNextState(
        planets[bodyIndex],
        sunPosition,
        liveStepDeltaTime,
        annihilatedPlanets.has(bodyIndex),
      );
    }
    sunRadius *= (1 + sunGrowthRate) ** liveStepDeltaTime;
    planets[0].radius = sunRadius;
    planets[0].atmosphereRadius = sunRadius;
    planets[0].crashRadius = sunRadius;

    // compute live portal position from outermost planet using frozen ghost orbit when annihilated
    const lastPlanet = planets[options.totalPlanets];
    const portalAnchorPosition = lastPlanet.position.clone();
    const portalAnchorVelocity = new Vector3();
    if (annihilatedPlanets.has(options.totalPlanets)) {
      const signedOmega = SOLAR_SYSTEM_PLANET_OMEGA * (lastPlanet.orbitDirection ?? 1);
      portalOrbitAngle += liveStepDeltaTime * signedOmega;
      getPlanetOrbitState(
        portalOrbitAngle,
        lastPlanet.semiMajorAxis ?? 0,
        lastPlanet.semiMinorAxis ?? 0,
        lastPlanet.focusOffset ?? 0,
        sunPosition,
        portalAnchorPosition,
        portalAnchorVelocity,
        signedOmega,
        lastPlanet.orbitRotation ?? 0,
      );
    } else {
      portalOrbitAngle = lastPlanet.currentAngle ?? portalOrbitAngle;
    }
    const outward = portalAnchorPosition.clone().sub(sunPosition).normalize();
    const portalPosition = outward
      .multiplyScalar(lastPlanet.atmosphereRadius + PORTALS_PORTAL_DIST_OFFSET)
      .add(portalAnchorPosition);

    const isJustReleased = activePlan.hasReleased && orbitingPlanetIndex !== null;
    if (isJustReleased && orbitingPlanetIndex !== null) {
      annihilatedPlanets.add(orbitingPlanetIndex);
    }

    const lastAnnihilatedPlanetIndex =
      activePlan.hasReleased &&
      orbitingPlanetIndex !== null &&
      annihilatedPlanets.has(orbitingPlanetIndex)
        ? orbitingPlanetIndex
        : null;

    if (lastAnnihilatedPlanetIndex !== null) {
      // keep orbitingPlanetIndex so calculateSimplifiedNextState performs the frame-handoff boost
    }

    const nextState = calculateNextState({
      currentPos: spaceshipPosition,
      currentVel: spaceshipVelocity,
      dt: liveStepDeltaTime,
      planets,
      orbitingPlanetIndex,
      annihilatedPlanets,
      lastAnnihilatedPlanetIndex,
      level: simulationLevel,
      orbitAngle,
      orbitDirection,
      capturedSpeed,
      currentOrbitRadius,
      steeringPlanetIndex: null,
      entrySpeed,
      entryRadius,
      difficulty,
    });

    if (nextState.crashedIntoPlanet) {
      return {
        outcome: 'crash',
        stepIndex,
        orbitingPlanetIndex,
        annihilatedPlanets,
        plansByPlanet,
      };
    }

    if (spaceshipPosition.distanceTo(sunPosition) < sunRadius) {
      return {
        outcome: 'sun_crash',
        stepIndex,
        orbitingPlanetIndex,
        annihilatedPlanets,
        plansByPlanet,
      };
    }

    orbitAngle = nextState.orbitAngle;
    orbitDirection = nextState.orbitDirection;
    capturedSpeed = nextState.capturedSpeed;
    currentOrbitRadius = nextState.currentOrbitRadius ?? null;
    entrySpeed = nextState.entrySpeed ?? null;
    entryRadius = nextState.entryRadius ?? null;
    orbitingPlanetIndex = nextState.orbitingPlanetIndex;

    if (spaceshipPosition.distanceTo(portalPosition) < PORTALS_PORTAL_SIZE + 2) {
      return {
        outcome: 'portal',
        stepIndex,
        orbitingPlanetIndex,
        annihilatedPlanets,
        plansByPlanet,
      };
    }

    if (orbitingPlanetIndex === null) {
      const capturedIndex = checkOrbitCapture(
        spaceshipPosition,
        spaceshipVelocity,
        planets,
        annihilatedPlanets,
      );
      if (capturedIndex !== null) {
        // convert incoming world velocity into the captured planet's local orbital frame
        convertVelocityToPlanetFrame(spaceshipVelocity, planets[capturedIndex].velocity);
        orbitingPlanetIndex = capturedIndex;
        for (let planetIndex = 1; planetIndex < capturedIndex; planetIndex++) {
          annihilatedPlanets.add(planetIndex);
        }
        if (capturedIndex <= options.totalPlanets) {
          activePlan = planDemoPlayerRelease({
            spaceshipPosition,
            spaceshipVelocity,
            orbitAngle,
            orbitDirection,
            capturedSpeed,
            currentOrbitRadius,
            entrySpeed,
            entryRadius,
            sourcePlanetIndex: capturedIndex,
            totalPlanets: options.totalPlanets,
            planets,
            annihilatedPlanets,
            sunRadius,
            sunMass: planets[0].mass,
            sunGrowthRate,
            fineSimulationStep: liveStepDeltaTime,
            level: simulationLevel,
            difficulty,
            demoSettings,
          });
          plansByPlanet.set(capturedIndex, {
            targetType: activePlan.targetType,
            targetPlanetIndex: activePlan.targetPlanetIndex,
          });
        }
      }
    } else if (orbitingPlanetIndex <= options.totalPlanets) {
      activePlan.elapsedPhysicsTime += liveStepDeltaTime;
      // mirror useDemoPlayer's live pre-release refinement
      const remainingTime = activePlan.releaseDelay - activePlan.elapsedPhysicsTime;
      if (
        !activePlan.hasReleased &&
        !activePlan.hasRefined &&
        activePlan.releaseDelay > DEMO_PLAYER_PRERELEASE_REFINE_WINDOW &&
        remainingTime <= DEMO_PLAYER_PRERELEASE_REFINE_WINDOW
      ) {
        activePlan = planDemoPlayerRelease({
          spaceshipPosition,
          spaceshipVelocity,
          orbitAngle,
          orbitDirection,
          capturedSpeed,
          currentOrbitRadius,
          entrySpeed,
          entryRadius,
          sourcePlanetIndex: orbitingPlanetIndex,
          totalPlanets: options.totalPlanets,
          planets,
          annihilatedPlanets,
          sunRadius,
          sunMass: planets[0].mass,
          sunGrowthRate,
          fineSimulationStep: liveStepDeltaTime,
          maxLookaheadTime: DEMO_PLAYER_PRERELEASE_REFINE_WINDOW * 2.2,
          level: simulationLevel,
          difficulty,
          demoSettings,
        });
        activePlan.hasRefined = true;
      }
      if (
        !activePlan.hasReleased &&
        activePlan.elapsedPhysicsTime + liveStepDeltaTime * 0.5 >= activePlan.releaseDelay
      ) {
        activePlan.hasReleased = true;
        for (let planetIndex = 1; planetIndex <= options.totalPlanets; planetIndex++) {
          if (!annihilatedPlanets.has(planetIndex)) {
            annihilatedPlanets.add(planetIndex);
            break;
          }
        }
      }
    }
  }

  return {
    outcome: 'timeout',
    stepIndex: maxSimulationSteps,
    orbitingPlanetIndex,
    annihilatedPlanets,
    plansByPlanet,
  };
}

describe('planDemoPlayerRelease', () => {
  /**
   * Builds a single-planet system and plans from it, optionally with a Comet on a collision course
   * @param cometAngleGap - angular lead of the retrograde Comet ahead of the planet or null for none
   */
  function planSinglePlanetWithComet(cometAngleGap: number | null) {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 90,
      planetRadius: 8,
      atmosphereRadius: 24,
    });
    const bodies = [sun, planetOne];
    if (cometAngleGap !== null) {
      const comet = createTestComet(0, 0);
      const cometAngle = Math.PI / 2 + cometAngleGap;
      comet.semiMajorAxis = 90;
      comet.semiMinorAxis = 90;
      // retrograde circular vis-viva velocity so the Comet stays at radius 90 and impacts the planet
      const circularSpeed = Math.sqrt((800 * 20000) / 90);
      comet.orbitDirection = -1;
      comet.currentAngle = cometAngle;
      comet.position.set(Math.cos(cometAngle) * 90, Math.sin(cometAngle) * 90, 0);
      comet.velocity.set(
        Math.sin(cometAngle) * circularSpeed,
        -Math.cos(cometAngle) * circularSpeed,
        0,
      );
      bodies.push(comet);
    }
    const startRadius = planetOne.atmosphereRadius * 0.92;
    return planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -140, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 140,
      currentOrbitRadius: startRadius,
      entrySpeed: 140,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: bodies,
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunGrowthRate: 0.02,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });
  }

  it('releases before a predicted Comet impact on the only orbited planet', () => {
    const angleGap = 0.6;
    // impact when the angular gap closes to the sum of both radii over the orbit radius
    const impactTime =
      (angleGap - (8 + 3) / 90) / (SOLAR_SYSTEM_PLANET_OMEGA + SOLAR_SYSTEM_COMET_OMEGA);

    const plan = planSinglePlanetWithComet(angleGap);

    expect(plan.active).toBe(true);
    // a hold plan would wait for a natural exit that can only happen after the planet is annihilated
    expect(plan.holdRelease).toBe(false);
    expect(Number.isFinite(plan.releaseDelay)).toBe(true);
    expect(plan.releaseDelay).toBeLessThanOrEqual(impactTime - DEMO_PLAYER_COMET_IMPACT_MARGIN);
  });

  it('does not restrict the release window when no Comet threatens the orbited planet', () => {
    const plan = planSinglePlanetWithComet(null);

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('portal');
    // the unthreatened plan releases later than the Comet impact of the threatened scenario, which
    // proves that the previous test only passes because the deadline is enforced
    expect(plan.releaseDelay).toBeGreaterThan(0.3);
  });

  it('extends into the emergency Comet margin when no valid route exists before the standard margin', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 90,
      planetRadius: 8,
      atmosphereRadius: 24,
    });
    const comet = createTestComet(0, 0);
    // place the retrograde Comet so impact occurs right after the standard margin closes the scan
    const angleGap = 0.5;
    const cometAngle = Math.PI / 2 + angleGap;
    comet.semiMajorAxis = 90;
    comet.semiMinorAxis = 90;
    comet.orbitDirection = -1;
    comet.currentAngle = cometAngle;
    comet.position.set(Math.cos(cometAngle) * 90, Math.sin(cometAngle) * 90, 0);
    comet.velocity.set(
      Math.sin(cometAngle) * 90 * SOLAR_SYSTEM_COMET_OMEGA,
      -Math.cos(cometAngle) * 90 * SOLAR_SYSTEM_COMET_OMEGA,
      0,
    );

    const startRadius = planetOne.atmosphereRadius * 0.92;
    const impactTime =
      (angleGap - (8 + 3) / 90) / (SOLAR_SYSTEM_PLANET_OMEGA + SOLAR_SYSTEM_COMET_OMEGA);

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -140, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 140,
      currentOrbitRadius: startRadius,
      entrySpeed: 140,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: [sun, planetOne, comet],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunGrowthRate: 0.02,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });

    expect(plan.active).toBe(true);
    expect(plan.holdRelease).toBe(false);
    expect(Number.isFinite(plan.releaseDelay)).toBe(true);
    expect(plan.releaseDelay).toBeLessThan(impactTime);
  });

  it('does not let off-screen rescue skips override a viable opportunistic next-planet route', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 100,
      planetRadius: 6,
      atmosphereRadius: 30,
      angle: Math.PI / 2,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 185,
      planetRadius: 5,
      atmosphereRadius: 30,
      angle: Math.PI / 2,
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: 270,
      planetRadius: 5,
      atmosphereRadius: 30,
      angle: Math.PI / 2,
    });
    const planetFour = createTestPlanet({
      name: 'Planet 4',
      orbitRadius: 355,
      planetRadius: 5,
      atmosphereRadius: 30,
      angle: Math.PI / 2,
    });
    const difficulty = DIFFICULTY_PRESETS.hard;
    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;
    const initialSpeed = DIFFICULTY_INITIAL_ORBIT_SPEED.start * difficulty.initialSpeedMultiplier;
    const softeningRadius = planetOne.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
    const effectivePlanetGravityFactor =
      SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
      SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR *
      Math.max(0.1, difficulty.planetGravityMultiplier);
    const minCircularMass =
      (initialSpeed *
        initialSpeed *
        (startRadius * startRadius + softeningRadius * softeningRadius)) /
      (effectivePlanetGravityFactor * startRadius);
    planetOne.mass = Math.max(
      planetOne.mass,
      minCircularMass * SOLAR_SYSTEM_START_PLANET_GRAVITY_MARGIN,
    );

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -initialSpeed, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: initialSpeed,
      currentOrbitRadius: startRadius,
      entrySpeed: initialSpeed,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 4,
      planets: [sun, planetOne, planetTwo, planetThree, planetFour],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      // only planets 1 and 2 are visible, simulating a normal zoomed viewport
      visiblePlanetIndices: new Set([1, 2]),
      isPortalVisible: false,
      level: 3,
      difficulty,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    // must keep the visible sequential planet instead of overriding with an off-screen rescue skip
    expect(plan.targetPlanetIndex).toBe(2);
    expect(plan.skippedPlanetCount).toBe(0);
  });

  it('plans a valid portal shot on a single-planet system without mutating live planets', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 90,
      planetRadius: 8,
      atmosphereRadius: 24,
    });
    const originalPositionX = planetOne.position.x;
    const originalPositionY = planetOne.position.y;
    const startRadius = planetOne.atmosphereRadius * 0.92;

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -140, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 140,
      currentOrbitRadius: startRadius,
      entrySpeed: 140,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: [sun, planetOne],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunGrowthRate: 0.02,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });

    expect(plan.active).toBe(true);
    expect(plan.hasReleased).toBe(false);
    expect(plan.targetType).toBe('portal');
    expect(plan.trajectoryPointCount).toBeGreaterThan(2);
    expect(planetOne.position.x).toBe(originalPositionX);
    expect(planetOne.position.y).toBe(originalPositionY);
  });

  it('respects skipStrategy off vs aggressive on a two-planet system', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 85,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 155,
      planetRadius: 7,
      atmosphereRadius: 24,
    });
    const startRadius = planetOne.atmosphereRadius * 0.92;

    const offPlan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -160, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 160,
      currentOrbitRadius: startRadius,
      entrySpeed: 160,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 2,
      planets: [sun, planetOne, planetTwo],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunGrowthRate: 0.02,
      level: 2,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'off' },
    });

    const aggressivePlan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -160, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 160,
      currentOrbitRadius: startRadius,
      entrySpeed: 160,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 2,
      planets: [sun, planetOne, planetTwo],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunGrowthRate: 0.02,
      level: 2,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'aggressive' },
    });

    expect(offPlan.targetType).toBe('planet');
    expect(offPlan.targetPlanetIndex).toBe(2);
    expect(offPlan.skippedPlanetCount).toBe(0);
    expect(aggressivePlan.active).toBe(true);
    expect(aggressivePlan.skippedPlanetCount).toBeGreaterThanOrEqual(offPlan.skippedPlanetCount);
  });

  it('rejects Comet slingshots on Easy difficulty where Comet orbits stay locked', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 90,
      planetRadius: 8,
      atmosphereRadius: 24,
    });
    const comet = createTestComet(0, 128);
    const startRadius = planetOne.atmosphereRadius * 0.92;

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -140, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 140,
      currentOrbitRadius: startRadius,
      entrySpeed: 140,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: [sun, planetOne, comet],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunGrowthRate: 0.02,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, useComets: true },
    });

    expect(plan.usedCometSlingshot).toBe(false);
  });

  it('completes a level in headless closed-loop simulation on Easy, Normal, and Hard', () => {
    for (const difficultyKey of ['easy', 'normal', 'hard'] as const) {
      const sun = createTestSun();
      const planetOne = createTestPlanet({
        name: 'Planet 1',
        orbitRadius: 90,
        planetRadius: 8,
        atmosphereRadius: 24,
      });
      const result = simulateLevelWithDemoPlayer({
        planets: [sun, planetOne],
        totalPlanets: 1,
        difficultyKey,
      });
      expect(result.outcome, `difficulty=${difficultyKey}`).toBe('portal');
    }
  });

  it('completes a two-planet system in headless closed-loop simulation', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 85,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 155,
      planetRadius: 7,
      atmosphereRadius: 24,
    });

    const result = simulateLevelWithDemoPlayer({
      planets: [sun, planetOne, planetTwo],
      totalPlanets: 2,
      difficultyKey: 'easy',
      skipStrategy: 'opportunistic',
    });

    expect(result.outcome).toBe('portal');
  });

  it('completes levels at both 60 FPS and 120 FPS live physics step sizes', () => {
    for (const liveStepDeltaTime of [(1 / 60) * 0.1, (1 / 120) * 0.1]) {
      for (const difficultyKey of ['easy', 'normal', 'hard'] as const) {
        const sun = createTestSun();
        const planetOne = createTestPlanet({
          name: 'Planet 1',
          orbitRadius: 90,
          planetRadius: 8,
          atmosphereRadius: 24,
        });
        const result = simulateLevelWithDemoPlayer({
          planets: [sun, planetOne],
          totalPlanets: 1,
          difficultyKey,
          liveStepDeltaTime,
        });
        expect(
          result.outcome,
          `step=${liveStepDeltaTime.toFixed(5)} difficulty=${difficultyKey}`,
        ).toBe('portal');
      }
    }
  });

  it('curves planned trajectories under multi-body gravity without truncating the path', () => {
    const sun = createTestSun();
    sun.mass = PHYSICS_SUN_MASS * 1.5;
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 85,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 155,
      planetRadius: 7,
      atmosphereRadius: 24,
      mass: 3200,
    });
    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -DIFFICULTY_INITIAL_ORBIT_SPEED.start, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      currentOrbitRadius: startRadius,
      entrySpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 2,
      planets: [sun, planetOne, planetTwo],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      level: 2,
      difficulty: DIFFICULTY_PRESETS.hard,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });

    expect(plan.active).toBe(true);
    expect(plan.trajectoryPointCount).toBeGreaterThan(2);

    // confirm the recorded trajectory bends measurably away from a straight line segment
    const startX = plan.trajectoryPoints[0];
    const startY = plan.trajectoryPoints[1];
    const endOffset = (plan.trajectoryPointCount - 1) * 3;
    const endX = plan.trajectoryPoints[endOffset];
    const endY = plan.trajectoryPoints[endOffset + 1];
    const lineLength = Math.max(0.001, Math.hypot(endX - startX, endY - startY));
    let maxPerpendicularDeviation = 0;

    for (let pointIndex = 1; pointIndex < plan.trajectoryPointCount - 1; pointIndex++) {
      const pointOffset = pointIndex * 3;
      const pointX = plan.trajectoryPoints[pointOffset];
      const pointY = plan.trajectoryPoints[pointOffset + 1];
      const deviation =
        Math.abs(
          (endY - startY) * pointX - (endX - startX) * pointY + endX * startY - endY * startX,
        ) / lineLength;
      if (deviation > maxPerpendicularDeviation) {
        maxPerpendicularDeviation = deviation;
      }
    }

    expect(maxPerpendicularDeviation).toBeGreaterThan(1.0);
  });

  it('does not skip off-screen planets or off-screen early portals when visibility is provided', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 85,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 155,
      planetRadius: 7,
      atmosphereRadius: 24,
    });
    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;

    // mark only Planet 1 and Planet 2 visible; Portal is off-screen
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -DIFFICULTY_INITIAL_ORBIT_SPEED.start, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      currentOrbitRadius: startRadius,
      entrySpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 2,
      planets: [sun, planetOne, planetTwo],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      visiblePlanetIndices: new Set([1, 2]),
      isPortalVisible: false,
      level: 2,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'aggressive' },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).not.toBe('portal');
    expect(plan.skippedPlanetCount).toBe(0);
  });

  it('caps opportunistic skips to DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS on multi-planet systems', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 85,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 145,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: 205,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const planetFour = createTestPlanet({
      name: 'Planet 4',
      orbitRadius: 265,
      planetRadius: 7,
      atmosphereRadius: 22,
    });
    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;

    const opportunisticPlan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -DIFFICULTY_INITIAL_ORBIT_SPEED.start, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      currentOrbitRadius: startRadius,
      entrySpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 4,
      planets: [sun, planetOne, planetTwo, planetThree, planetFour],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      visiblePlanetIndices: new Set([1, 2, 3, 4]),
      isPortalVisible: true,
      level: 4,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
      },
    });

    expect(opportunisticPlan.skippedPlanetCount).toBeLessThanOrEqual(
      DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS,
    );
  });

  it(
    'reaches the portal across multiple initial angles and difficulties at 60 FPS',
    () => {
      const testAngles = [
        Math.PI / 2,
        Math.PI / 2 + 0.35,
        Math.PI / 2 - 0.35,
        0.2,
        Math.PI + 0.6,
        -Math.PI / 3,
      ];
      for (const angle of testAngles) {
        for (const difficultyKey of ['easy', 'normal', 'hard'] as const) {
          const sun = createTestSun();
          const planetOne = createTestPlanet({
            name: 'Planet 1',
            orbitRadius: 95,
            planetRadius: 8,
            atmosphereRadius: 24,
            angle,
          });
          const result = simulateLevelWithDemoPlayer({
            planets: [sun, planetOne],
            totalPlanets: 1,
            difficultyKey,
            avoidFullOrbits: true,
            liveStepDeltaTime: (1 / 60) * 0.1,
          });
          expect(result.outcome, `angle=${angle.toFixed(2)} difficulty=${difficultyKey}`).toBe(
            'portal',
          );
        }
      }
    },
    DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS,
  );

  it('populates releaseVelocity and lastDiagnostics only when collectDiagnostics is true', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 90,
      planetRadius: 8,
      atmosphereRadius: 24,
    });
    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;

    const withoutDiagnostics = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -DIFFICULTY_INITIAL_ORBIT_SPEED.start, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      currentOrbitRadius: startRadius,
      entrySpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: [sun, planetOne],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });
    expect(withoutDiagnostics.lastDiagnostics).toBeUndefined();
    expect(
      Math.hypot(withoutDiagnostics.releaseVelocityX, withoutDiagnostics.releaseVelocityY),
    ).toBeGreaterThan(100);

    const withDiagnostics = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -DIFFICULTY_INITIAL_ORBIT_SPEED.start, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      currentOrbitRadius: startRadius,
      entrySpeed: DIFFICULTY_INITIAL_ORBIT_SPEED.start,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: [sun, planetOne],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      collectDiagnostics: true,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });
    expect(withDiagnostics.lastDiagnostics).toBeDefined();
    expect(withDiagnostics.lastDiagnostics?.coarseSampleCount).toBeGreaterThan(0);
    expect(withDiagnostics.lastDiagnostics?.topCoarseCandidates.length).toBeGreaterThan(0);
  });

  it('rejects high-speed Hard-mode core-dive trajectories into the next planet', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 560,
      planetRadius: 5,
      atmosphereRadius: 28.61,
      mass: 3400,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 690,
      planetRadius: 5,
      atmosphereRadius: 34.76,
      mass: 3700,
    });

    // launch at high speed aimed directly through Planet 2's core (crash occurs >16 steps after entry)
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x, planetOne.position.y + 20, 0),
      spaceshipVelocity: new Vector3(0, 950, 0),
      orbitAngle: Math.PI / 2,
      orbitDirection: -1,
      capturedSpeed: 950,
      currentOrbitRadius: 20,
      entrySpeed: 950,
      entryRadius: 25,
      sourcePlanetIndex: 1,
      totalPlanets: 2,
      planets: [sun, planetOne, planetTwo],
      annihilatedPlanets: new Set(),
      sunRadius: 37,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      collectDiagnostics: true,
      level: 4,
      difficulty: DIFFICULTY_PRESETS.hard,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'off' },
    });

    expect(plan.active).toBe(true);
    // the immediate release straight into Planet 2's core must be flagged crashed/rejected
    const immediateCandidate = plan.lastDiagnostics?.topCoarseCandidates.find(
      (candidate) => candidate.releaseDelay === 0 && candidate.targetPlanetIndex === 2,
    );
    expect(immediateCandidate?.validRoute ?? false).toBe(false);
  });

  it('uses emergency rescue to reach an off-screen forward planet only when no sequential route exists', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 150,
      planetRadius: 6,
      atmosphereRadius: 30,
      angle: Math.PI / 2,
    });
    // place sequential target p2 and intermediate p3 behind the sun so they are unreachable from p1
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 240,
      planetRadius: 5,
      atmosphereRadius: 12,
      angle: -Math.PI / 2 + 0.35,
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: 300,
      planetRadius: 5,
      atmosphereRadius: 12,
      angle: -Math.PI / 2 - 0.35,
    });
    // place off-screen p4 directly ahead along +Y with a large Atmosphere so a long skip can hit it
    const planetFour = createTestPlanet({
      name: 'Planet 4',
      orbitRadius: 340,
      planetRadius: 5,
      atmosphereRadius: 55,
      angle: Math.PI / 2,
    });

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + 25, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, 480, 0),
      orbitAngle: 0,
      orbitDirection: 1,
      capturedSpeed: 480,
      currentOrbitRadius: 25,
      entrySpeed: 480,
      entryRadius: 25,
      sourcePlanetIndex: 1,
      totalPlanets: 4,
      planets: [sun, planetOne, planetTwo, planetThree, planetFour],
      annihilatedPlanets: new Set(),
      sunRadius: 15,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      visiblePlanetIndices: new Set([1, 2]),
      isPortalVisible: false,
      collectDiagnostics: true,
      level: 4,
      difficulty: DIFFICULTY_PRESETS.hard,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'off' },
    });

    expect(plan.active).toBe(true);
    // when zero sequential routes exist, emergency rescue saves the run via the reachable forward planet
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(4);
  });

  it('avoids dead-end flybys into p2 on Hard mode when p3 is offset to the left', () => {
    const sun = createTestSun();
    sun.radius = 15;
    sun.atmosphereRadius = 15;
    sun.crashRadius = 15;
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 158.4,
      planetRadius: 6,
      atmosphereRadius: 30.14,
      mass: 2200,
      angle: Math.atan2(153.66, -38.45),
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 247.63,
      planetRadius: 5,
      atmosphereRadius: 34.47,
      mass: 2650,
      angle: Math.atan2(247.63, -0.81),
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: 347.52,
      planetRadius: 5,
      atmosphereRadius: 32.12,
      mass: 3100,
      angle: Math.atan2(344.89, -42.7),
    });

    const result = simulateLevelWithDemoPlayer({
      planets: [sun, planetOne, planetTwo, planetThree],
      totalPlanets: 3,
      difficultyKey: 'hard',
      skipStrategy: 'off',
      avoidFullOrbits: true,
    });

    // with 2-hop reachability, p1 must choose a p2 entry that actually reaches p3 (not a dead-end fallback)
    expect(result.annihilatedPlanets.has(2)).toBe(true);
    expect(result.outcome).not.toBe('crash');
    expect(result.outcome).not.toBe('sun_crash');
  });

  it('chains through a four-planet zig-zag on Hard mode without stranding at p3', () => {
    const sun = createTestSun();
    sun.radius = 15;
    sun.atmosphereRadius = 15;
    sun.crashRadius = 15;
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 158.4,
      planetRadius: 6,
      atmosphereRadius: 30.14,
      mass: 2200,
      angle: Math.atan2(153.66, -38.45),
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 247.63,
      planetRadius: 5,
      atmosphereRadius: 34.47,
      mass: 2650,
      angle: Math.atan2(247.63, -0.81),
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: 347.52,
      planetRadius: 5,
      atmosphereRadius: 32.12,
      mass: 3100,
      angle: Math.atan2(344.89, -42.7),
    });
    const planetFour = createTestPlanet({
      name: 'Planet 4',
      orbitRadius: 439.92,
      planetRadius: 5,
      atmosphereRadius: 23.63,
      mass: 3550,
      angle: Math.atan2(439.19, 25.34),
    });

    const result = simulateLevelWithDemoPlayer({
      planets: [sun, planetOne, planetTwo, planetThree, planetFour],
      totalPlanets: 4,
      difficultyKey: 'hard',
      skipStrategy: 'off',
      avoidFullOrbits: true,
    });

    // with 3-hop chain verification, the demo player must transit p2 and p3 to reach p4
    expect(result.annihilatedPlanets.has(3)).toBe(true);
    expect(result.outcome).not.toBe('crash');
    expect(result.outcome).not.toBe('sun_crash');
  });

  it('ensures p1 selects a p2 entry that yields a valid p2 -> p3 plan on Level 3 Hard', () => {
    const sun = createTestSun();
    sun.radius = 15;
    sun.atmosphereRadius = 15;
    sun.crashRadius = 15;
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 158.4,
      planetRadius: 6,
      atmosphereRadius: 30.14,
      mass: 2200,
      angle: Math.atan2(153.66, -38.45),
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 247.63,
      planetRadius: 5,
      atmosphereRadius: 34.47,
      mass: 2650,
      angle: Math.atan2(247.63, -0.81),
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: 347.52,
      planetRadius: 5,
      atmosphereRadius: 32.12,
      mass: 3100,
      angle: Math.atan2(344.89, -42.7),
    });
    const planetFour = createTestPlanet({
      name: 'Planet 4',
      orbitRadius: 439.92,
      planetRadius: 5,
      atmosphereRadius: 23.63,
      mass: 3550,
      angle: Math.atan2(439.19, 25.34),
    });

    const result = simulateLevelWithDemoPlayer({
      planets: [sun, planetOne, planetTwo, planetThree, planetFour],
      totalPlanets: 4,
      difficultyKey: 'hard',
      skipStrategy: 'off',
      avoidFullOrbits: true,
    });

    expect(result.plansByPlanet.get(1)?.targetType).toBe('planet');
    expect(result.plansByPlanet.get(1)?.targetPlanetIndex).toBe(2);
    expect(result.plansByPlanet.get(2)?.targetType).toBe('planet');
    expect(result.plansByPlanet.get(2)?.targetPlanetIndex).toBe(3);
  });

  it('keeps the Level 4 Hard starting orbit bound past 180 degrees to reach p2', () => {
    const sun = createTestSun();
    sun.radius = 15;
    sun.atmosphereRadius = 15;
    sun.crashRadius = 15;
    const difficulty = DIFFICULTY_PRESETS.hard;
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: Math.hypot(-37.98, 166.41),
      planetRadius: 6,
      atmosphereRadius: 37.09,
      mass: 2270.6,
      angle: Math.atan2(166.41, -37.98),
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: Math.hypot(-40.88, 269.68),
      planetRadius: 5,
      atmosphereRadius: 35.94,
      mass: 2500,
      angle: Math.atan2(269.68, -40.88),
    });

    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;
    const initialSpeed = 472.5;
    const softeningRadius = planetOne.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
    const effectivePlanetGravityFactor =
      SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
      SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR *
      Math.max(0.1, difficulty.planetGravityMultiplier);
    const minCircularMass =
      (initialSpeed *
        initialSpeed *
        (startRadius * startRadius + softeningRadius * softeningRadius)) /
      (effectivePlanetGravityFactor * startRadius);
    planetOne.mass = Math.max(
      planetOne.mass,
      minCircularMass * SOLAR_SYSTEM_START_PLANET_GRAVITY_MARGIN,
    );

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -initialSpeed, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: initialSpeed,
      currentOrbitRadius: startRadius,
      entrySpeed: initialSpeed,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 2,
      planets: [sun, planetOne, planetTwo],
      annihilatedPlanets: new Set(),
      sunRadius: 15,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      collectDiagnostics: true,
      level: 4,
      difficulty,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'off' },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(2);
  });

  it('keeps Level 2 Hard starting orbit bound even with a nearby Comet', () => {
    const sun = createTestSun();
    sun.radius = 15;
    sun.atmosphereRadius = 15;
    sun.crashRadius = 15;
    const difficulty = DIFFICULTY_PRESETS.hard;
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: Math.hypot(6.21, 149.96),
      planetRadius: 6,
      atmosphereRadius: 40.7,
      mass: 2549.6,
      angle: Math.atan2(149.96, 6.21),
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: Math.hypot(11.26, 238.49),
      planetRadius: 5,
      atmosphereRadius: 21.06,
      mass: 3100,
      angle: Math.atan2(238.49, 11.26),
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: Math.hypot(-2.69, 312.85),
      planetRadius: 5,
      atmosphereRadius: 22.49,
      mass: 4000,
      angle: Math.atan2(312.85, -2.69),
    });
    const comet = createTestComet(-49.27, 109.84);
    comet.velocity.set(154.99, 145.54, 0);
    comet.mass = 440;
    comet.radius = 2.5;
    comet.atmosphereRadius = 5;
    comet.crashRadius = 3;

    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;
    const initialSpeed = 439.6875;
    const softeningRadius = planetOne.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
    const effectivePlanetGravityFactor =
      SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
      SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR *
      Math.max(0.1, difficulty.planetGravityMultiplier);
    const minCircularMass =
      (initialSpeed *
        initialSpeed *
        (startRadius * startRadius + softeningRadius * softeningRadius)) /
      (effectivePlanetGravityFactor * startRadius);
    planetOne.mass = Math.max(
      planetOne.mass,
      minCircularMass * SOLAR_SYSTEM_START_PLANET_GRAVITY_MARGIN,
    );

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -initialSpeed, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: initialSpeed,
      currentOrbitRadius: startRadius,
      entrySpeed: initialSpeed,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 3,
      planets: [sun, planetOne, planetTwo, planetThree, comet],
      annihilatedPlanets: new Set(),
      sunRadius: 15,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      collectDiagnostics: true,
      level: 2,
      difficulty,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'off' },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).not.toBe('fallback');
    expect(plan.targetPlanetIndex).toBe(2);
  });

  it('finds a full-level chain metadata and style tag on a multi-planet Hard system', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 95,
      planetRadius: 6,
      atmosphereRadius: 30,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 175,
      planetRadius: 5,
      atmosphereRadius: 30,
    });
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: 255,
      planetRadius: 5,
      atmosphereRadius: 30,
    });
    const difficulty = DIFFICULTY_PRESETS.hard;
    const startRadius = planetOne.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;
    const initialSpeed = DIFFICULTY_INITIAL_ORBIT_SPEED.start * difficulty.initialSpeedMultiplier;
    const softeningRadius = planetOne.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
    const effectivePlanetGravityFactor =
      SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
      SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR *
      Math.max(0.1, difficulty.planetGravityMultiplier);
    const minCircularMass =
      (initialSpeed *
        initialSpeed *
        (startRadius * startRadius + softeningRadius * softeningRadius)) /
      (effectivePlanetGravityFactor * startRadius);
    planetOne.mass = Math.max(
      planetOne.mass,
      minCircularMass * SOLAR_SYSTEM_START_PLANET_GRAVITY_MARGIN,
    );

    const stylishPlan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -initialSpeed, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: initialSpeed,
      currentOrbitRadius: startRadius,
      entrySpeed: initialSpeed,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 3,
      planets: [sun, planetOne, planetTwo, planetThree],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      level: 2,
      difficulty,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'off',
        flightStyle: 'stylish',
      },
    });

    const directPlan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -initialSpeed, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: initialSpeed,
      currentOrbitRadius: startRadius,
      entrySpeed: initialSpeed,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 3,
      planets: [sun, planetOne, planetTwo, planetThree],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      level: 2,
      difficulty,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'off',
        flightStyle: 'direct',
      },
    });

    expect(stylishPlan.active).toBe(true);
    expect(stylishPlan.targetType).toBe('planet');
    expect(stylishPlan.chainDepth).toBeGreaterThanOrEqual(1);
    expect(typeof stylishPlan.styleTag).toBe('string');
    expect(directPlan.styleTag).toBe('direct');
  });

  it('prefers a short reliable release over a long stylish holdRelease solar detour on Level 2 Hard', () => {
    const sun = createTestSun();
    sun.radius = 17.13;
    sun.atmosphereRadius = 17.13;
    sun.crashRadius = 17.13;

    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: Math.hypot(-49.47, 150.27),
      planetRadius: 6,
      atmosphereRadius: 24.8,
      mass: 2200,
      angle: Math.atan2(150.27, -49.47),
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: Math.hypot(-37.17, 238.6),
      planetRadius: 5,
      atmosphereRadius: 27.85,
      mass: 3100,
      angle: Math.atan2(238.6, -37.17),
    });
    planetTwo.crashRadius = 5.5;
    const planetThree = createTestPlanet({
      name: 'Planet 3',
      orbitRadius: Math.hypot(-17.2, 319.68),
      planetRadius: 5,
      atmosphereRadius: 21.32,
      mass: 4000,
      angle: Math.atan2(319.68, -17.2),
    });
    planetThree.crashRadius = 5.5;

    // use the exact difficulty parameters recorded when this Level 2 snapshot was captured
    const recordedHardDifficulty = {
      outerFunnelStrength: 0.0,
      outerFunnelRange: 1.0,
      orbitStabilization: 0.0,
      coreAvoidance: 0.0,
      planetGravityMultiplier: 1.15,
      sunGravityMultiplier: 1.25,
      atmosphericDragMultiplier: 1.15,
      annihilationBoostMultiplier: 1.15,
      initialSpeedMultiplier: 1.05,
      sunGrowthMultiplier: 1.25,
      energyDepletionMultiplier: 1.25,
      atmosphereSizeMultiplier: 0.9,
      planetSizeMultiplier: 0.9,
      planetGapMultiplier: 1.1,
    };
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-21.73, 216.17, 0),
      spaceshipVelocity: new Vector3(408.08, 912.94, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 2,
      totalPlanets: 3,
      planets: [sun, planetOne, planetTwo, planetThree],
      annihilatedPlanets: new Set([1]),
      sunRadius: 17.13,
      sunMass: 20000,
      sunGrowthRate: 0.02,
      fineSimulationStep: 0.00159,
      visiblePlanetIndices: new Set([2, 3]),
      isPortalVisible: false,
      level: 2,
      difficulty: recordedHardDifficulty,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(3);
    expect(plan.holdRelease).toBe(false);
  });

  it('executes with near-zero release error under variable 30-144 FPS deltas using fixed-timestep ticks', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 150,
      planetRadius: 6,
      atmosphereRadius: 30,
      angle: Math.PI / 2,
    });
    const planetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 230,
      planetRadius: 5,
      atmosphereRadius: 32,
      angle: Math.PI / 2,
    });
    const difficulty = DIFFICULTY_PRESETS.hard;
    const startRadius = 24;
    const initialSpeed = 460;
    const spaceshipPosition = new Vector3(
      planetOne.position.x + startRadius,
      planetOne.position.y,
      0,
    );
    const spaceshipVelocity = new Vector3(0, -initialSpeed, 0);

    const plan = planDemoPlayerRelease({
      spaceshipPosition,
      spaceshipVelocity,
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: initialSpeed,
      currentOrbitRadius: startRadius,
      entrySpeed: initialSpeed,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 2,
      planets: [sun, planetOne, planetTwo],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunMass: sun.mass,
      sunGrowthRate: 0.02,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      level: 2,
      difficulty,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, skipStrategy: 'off' },
    });

    expect(plan.active).toBe(true);
    expect(plan.holdRelease).toBe(false);
    expect(Number.isFinite(plan.releaseTickOffset)).toBe(true);

    // replay live physics using irregular 30-144 FPS frame deltas fed into a fixed-timestep accumulator
    const liveSun = createTestSun();
    const livePlanetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 150,
      planetRadius: 6,
      atmosphereRadius: 30,
      angle: Math.PI / 2,
    });
    const livePlanetTwo = createTestPlanet({
      name: 'Planet 2',
      orbitRadius: 230,
      planetRadius: 5,
      atmosphereRadius: 32,
      angle: Math.PI / 2,
    });
    const livePlanets = [liveSun, livePlanetOne, livePlanetTwo];
    const liveAnnihilated = new Set<number>();
    const livePosition = spaceshipPosition.clone();
    const liveVelocity = spaceshipVelocity.clone();
    let orbitAngle: number | null = 0;
    let orbitDirection = -1;
    let capturedSpeed: number | null = initialSpeed;
    let currentOrbitRadius: number | null = startRadius;
    let entrySpeed: number | null = initialSpeed;
    let entryRadius: number | null = startRadius;
    let orbitingPlanetIndex: number | null = 1;
    let lastAnnihilatedPlanetIndex: number | null = null;
    let accumulator = 0;
    let currentTick = 0;
    const releaseAtTick = plan.releaseTickOffset + 1;
    let releasePositionError = Infinity;
    let releaseHeadingErrorRad = Infinity;
    let capturedTarget = false;
    const variableFrameDeltas = [0.0069, 0.0167, 0.0333, 0.0083, 0.0111, 0.0222];
    let frameIndex = 0;

    while (!capturedTarget && currentTick < 1500) {
      const frameDelta = variableFrameDeltas[frameIndex % variableFrameDeltas.length];
      frameIndex++;
      accumulator += frameDelta * 0.1;

      while (accumulator >= SOLAR_SYSTEM_FIXED_PHYSICS_STEP) {
        accumulator -= SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
        currentTick++;

        if (currentTick === releaseAtTick) {
          releasePositionError = Math.hypot(
            livePosition.x - plan.releasePositionX,
            livePosition.y - plan.releasePositionY,
          );
          const plannedHeading = Math.atan2(plan.releaseVelocityY, plan.releaseVelocityX);
          const actualHeading = Math.atan2(liveVelocity.y, liveVelocity.x);
          releaseHeadingErrorRad = Math.abs(
            Math.atan2(
              Math.sin(actualHeading - plannedHeading),
              Math.cos(actualHeading - plannedHeading),
            ),
          );
          liveAnnihilated.add(1);
          lastAnnihilatedPlanetIndex = 1;
          orbitingPlanetIndex = null;
        }

        for (let bodyIndex = 1; bodyIndex < livePlanets.length; bodyIndex++) {
          livePlanets[bodyIndex].currentAngle = calculatePlanetNextState(
            livePlanets[bodyIndex],
            liveSun.position,
            SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
            liveAnnihilated.has(bodyIndex),
          );
        }

        const stepResult = calculateNextState({
          currentPos: livePosition,
          currentVel: liveVelocity,
          dt: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
          planets: livePlanets,
          orbitingPlanetIndex,
          annihilatedPlanets: liveAnnihilated,
          lastAnnihilatedPlanetIndex,
          level: 2,
          orbitAngle,
          orbitDirection,
          capturedSpeed,
          currentOrbitRadius,
          steeringPlanetIndex: null,
          entrySpeed,
          entryRadius,
          difficulty,
        });
        lastAnnihilatedPlanetIndex = null;
        orbitAngle = stepResult.orbitAngle;
        orbitDirection = stepResult.orbitDirection;
        capturedSpeed = stepResult.capturedSpeed;
        currentOrbitRadius = stepResult.currentOrbitRadius ?? null;
        entrySpeed = stepResult.entrySpeed ?? null;
        entryRadius = stepResult.entryRadius ?? null;

        if (orbitingPlanetIndex === null) {
          const captureIndex = checkOrbitCapture(
            livePosition,
            liveVelocity,
            livePlanets,
            liveAnnihilated,
          );
          if (captureIndex === plan.targetPlanetIndex) {
            capturedTarget = true;
            break;
          }
        }
      }
    }

    expect(releasePositionError).toBeLessThan(0.05);
    expect(releaseHeadingErrorRad).toBeLessThan(0.001);
    expect(capturedTarget).toBe(true);
  });

  it('keeps orbit turns round when downsampling a long recorded trajectory', () => {
    // build a raw path of a long straight coast followed by two tight orbit loops of radius 25
    const rawPoints: Array<[number, number]> = [];
    for (let stepIndex = 0; stepIndex < 700; stepIndex++) {
      rawPoints.push([stepIndex * 1.7, 0]);
    }
    const centerX = 700 * 1.7;
    for (let stepIndex = 0; stepIndex < 500; stepIndex++) {
      const angle = (stepIndex / 250) * Math.PI * 2 - Math.PI / 2;
      rawPoints.push([centerX + Math.cos(angle) * 25, 25 + Math.sin(angle) * 25]);
    }
    const rawBuffer = new Float32Array(rawPoints.length * 3);
    rawPoints.forEach(([pointX, pointY], pointIndex) => {
      rawBuffer[pointIndex * 3] = pointX;
      rawBuffer[pointIndex * 3 + 1] = pointY;
    });
    const trajectoryOut = new Float32Array(DEMO_PLAYER_TRAJECTORY_MAX_POINTS * 3);

    const outputCount = downsampleTrajectoryBuffer(rawBuffer, rawPoints.length, trajectoryOut);

    expect(outputCount).toBeLessThanOrEqual(DEMO_PLAYER_TRAJECTORY_MAX_POINTS);
    // first and last vertices are always preserved
    expect(trajectoryOut[0]).toBe(rawBuffer[0]);
    expect(trajectoryOut[(outputCount - 1) * 3]).toBe(rawBuffer[(rawPoints.length - 1) * 3]);

    // every raw vertex must stay close to the simplified polyline, otherwise corners would be cut
    let maxDeviation = 0;
    for (const [pointX, pointY] of rawPoints) {
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (let outputIndex = 0; outputIndex < outputCount - 1; outputIndex++) {
        const startX = trajectoryOut[outputIndex * 3];
        const startY = trajectoryOut[outputIndex * 3 + 1];
        const segmentX = trajectoryOut[(outputIndex + 1) * 3] - startX;
        const segmentY = trajectoryOut[(outputIndex + 1) * 3 + 1] - startY;
        const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY || 1;
        const projection = Math.max(
          0,
          Math.min(
            1,
            ((pointX - startX) * segmentX + (pointY - startY) * segmentY) / segmentLengthSquared,
          ),
        );
        nearestDistance = Math.min(
          nearestDistance,
          Math.hypot(
            pointX - (startX + segmentX * projection),
            pointY - (startY + segmentY * projection),
          ),
        );
      }
      maxDeviation = Math.max(maxDeviation, nearestDistance);
    }
    expect(maxDeviation).toBeLessThan(0.5);
  });

  it('returns short trajectories unchanged', () => {
    const rawBuffer = new Float32Array([0, 0, 0, 1, 1, 0, 2, 0, 0]);
    const trajectoryOut = new Float32Array(DEMO_PLAYER_TRAJECTORY_MAX_POINTS * 3);

    expect(downsampleTrajectoryBuffer(rawBuffer, 3, trajectoryOut)).toBe(3);
    expect(Array.from(trajectoryOut.subarray(0, 9))).toEqual(Array.from(rawBuffer));
  });

  it('prefers releases at or after minReleaseDelay when valid later windows exist', () => {
    const sun = createTestSun();
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 90,
      planetRadius: 8,
      atmosphereRadius: 24,
    });
    const startRadius = planetOne.atmosphereRadius * 0.92;
    const minReleaseDelay = 0.008;

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(planetOne.position.x + startRadius, planetOne.position.y, 0),
      spaceshipVelocity: new Vector3(0, -140, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 140,
      currentOrbitRadius: startRadius,
      entrySpeed: 140,
      entryRadius: startRadius,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: [sun, planetOne],
      annihilatedPlanets: new Set(),
      sunRadius: 10,
      sunGrowthRate: 0.02,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      minReleaseDelay,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });

    expect(plan.active).toBe(true);
    expect(plan.holdRelease || plan.releaseDelay >= minReleaseDelay).toBe(true);
  });
});

describe('Demo Player on seeded real levels', () => {
  /**
   * Plays a real factory-generated level headlessly with the Demo Player
   * @param level - level number used to seed and scale the level
   * @param resetCounter - reset counter that is part of the level seed
   */
  function playSeededHardLevel(level: number, resetCounter: number) {
    const { result } = renderHook(() => useSolarSystemFactory(level, resetCounter));
    const hardParams = DIFFICULTY_PRESETS.hard;
    const bodies = result.current.planets;
    const totalPlanets = bodies.filter((body) => body.isPlanet).length;
    return simulateLevelWithDemoPlayer({
      planets: bodies,
      totalPlanets,
      difficultyKey: 'hard',
      skipStrategy: 'opportunistic',
      avoidFullOrbits: false,
      level,
      initialSunRadius: SUN_CORE_SIZE,
      sunGrowthRate:
        scaleAsymptotic(
          level,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
    });
  }

  it(
    'completes the seeded level 4 (reset counter 240) on Hard in the headless simulation',
    () => {
      // the headless run has no camera visibility limits or worker latency, so it is only a baseline
      expect(playSeededHardLevel(4, 240).outcome).toBe('portal');
    },
    DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS,
  );

  it(
    'completes the seeded level 5 (reset counter 1101) on Hard in the headless simulation',
    () => {
      expect(playSeededHardLevel(5, 1101).outcome).toBe('portal');
    },
    DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS,
  );

  it(
    'completes the seeded level 3 (reset counter 8) on Hard in the headless simulation',
    () => {
      expect(playSeededHardLevel(3, 8).outcome).toBe('portal');
    },
    DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS,
  );

  it(
    'completes the seeded level 6 (reset counter 5) on Hard in the headless simulation',
    () => {
      expect(playSeededHardLevel(6, 5).outcome).toBe('portal');
    },
    DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS,
  );

  it(
    'completes the seeded level 5 (reset counter 4) on Hard in the headless simulation',
    () => {
      expect(playSeededHardLevel(5, 4).outcome).toBe('portal');
    },
    DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS,
  );

  it(
    'completes the seeded level 7 (reset counter 6) on Hard in the headless simulation',
    () => {
      expect(playSeededHardLevel(7, 6).outcome).toBe('portal');
    },
    DEMO_PLAYER_SIMULATION_TEST_TIMEOUT_MS,
  );
});

describe('Demo Player #debug trace regressions', () => {
  interface CompactDebugBody {
    index: number;
    id: string;
    kind: 'sun' | 'planet' | 'comet';
    annihilated: boolean;
    dormant: boolean;
    positionX: number;
    positionY: number;
    velocityX: number;
    velocityY: number;
    radius: number;
    atmosphereRadius: number;
    crashRadius: number;
    mass: number;
    orbitDirection: number;
    semiMajorAxis?: number;
    semiMinorAxis?: number;
    focusOffset?: number;
    orbitRotation?: number;
    currentAngle?: number;
    isInterstellar?: boolean;
  }

  /**
   * Converts compact `#debug` body snapshots into planner-compatible celestial bodies
   * @param snapshots - body snapshot entries copied from a `#debug` Demo Player log
   */
  function createBodiesFromDebugSnapshot(snapshots: CompactDebugBody[]) {
    const annihilatedPlanets = new Set<number>();
    const planets: CelestialBodyData[] = snapshots.map((snapshot) => {
      if (snapshot.annihilated) {
        annihilatedPlanets.add(snapshot.index);
      }
      const distance = Math.hypot(snapshot.positionX, snapshot.positionY);
      const angle = Math.atan2(snapshot.positionY, snapshot.positionX);
      return {
        id: snapshot.id,
        position: new Vector3(snapshot.positionX, snapshot.positionY, 0),
        velocity: new Vector3(snapshot.velocityX, snapshot.velocityY, 0),
        radius: snapshot.radius,
        atmosphereRadius: snapshot.atmosphereRadius,
        crashRadius: snapshot.crashRadius,
        mass: snapshot.mass,
        color: '#ffffff',
        isSun: snapshot.kind === 'sun',
        isPlanet: snapshot.kind === 'planet',
        isComet: snapshot.kind === 'comet',
        isDormant: snapshot.dormant,
        isInterstellar: snapshot.isInterstellar ?? false,
        hasRings: false,
        // use exact orbital parameters when logged, otherwise fall back to circular orbit from position
        currentAngle: snapshot.currentAngle ?? angle,
        semiMajorAxis: snapshot.semiMajorAxis ?? distance,
        semiMinorAxis: snapshot.semiMinorAxis ?? distance,
        focusOffset: snapshot.focusOffset ?? 0,
        orbitRotation: snapshot.orbitRotation ?? 0,
        orbitDirection: snapshot.orbitDirection < 0 ? -1 : 1,
        rotationSpeed: 0,
      };
    });
    return { planets, annihilatedPlanets };
  }

  it('chooses sequential p5 instead of an off-screen 2-planet skip to p7 on level 5 Hard', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 24.4,
        atmosphereRadius: 24.4,
        crashRadius: 24.4,
        mass: 20000,
        orbitDirection: 1,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: 4.73,
        positionY: 165.14,
        velocityX: -41.54,
        velocityY: 5.77,
        radius: 6,
        atmosphereRadius: 30.78,
        crashRadius: 6.5,
        mass: 2375.7,
        orbitDirection: 1,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: 0.51,
        positionY: 257.97,
        velocityX: -64.54,
        velocityY: 2.71,
        radius: 5,
        atmosphereRadius: 23,
        crashRadius: 5.5,
        mass: 2457.1,
        orbitDirection: 1,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -44.29,
        positionY: 343.52,
        velocityX: -85.95,
        velocityY: -7.62,
        radius: 5,
        atmosphereRadius: 31.6,
        crashRadius: 5.5,
        mass: 2714.3,
        orbitDirection: 1,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -77.35,
        positionY: 446.67,
        velocityX: -111.76,
        velocityY: -14.82,
        radius: 5,
        atmosphereRadius: 34.37,
        crashRadius: 5.5,
        mass: 2971.4,
        orbitDirection: 1,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -30.28,
        positionY: 563.65,
        velocityX: -141.03,
        velocityY: -1.93,
        radius: 5,
        atmosphereRadius: 30.23,
        crashRadius: 5.5,
        mass: 3228.6,
        orbitDirection: 1,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -167.41,
        positionY: 664.94,
        velocityX: -166.37,
        velocityY: -35.02,
        radius: 5,
        atmosphereRadius: 27.92,
        crashRadius: 5.5,
        mass: 3485.7,
        orbitDirection: 1,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -145.29,
        positionY: 789.98,
        velocityX: -197.65,
        velocityY: -28.31,
        radius: 5,
        atmosphereRadius: 23.55,
        crashRadius: 5.5,
        mass: 3742.9,
        orbitDirection: 1,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -166.65,
        positionY: 910.8,
        velocityX: -227.88,
        velocityY: -32.43,
        radius: 5,
        atmosphereRadius: 21.71,
        crashRadius: 5.5,
        mass: 4000,
        orbitDirection: 1,
      },
    ]);

    const hardParams = DIFFICULTY_PRESETS.hard;
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-76.62, 413.29, 0),
      spaceshipVelocity: new Vector3(-649.52, 663.24, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 4,
      totalPlanets: 8,
      planets,
      annihilatedPlanets,
      sunRadius: 24.4,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          5,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([4, 5]),
      isPortalVisible: false,
      level: 5,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(5);
    expect(plan.skippedPlanetCount).toBe(0);
  });

  it('chooses sequential p6 instead of an off-screen 1-tick skip to p7 on level 7 Hard', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 49.83,
        atmosphereRadius: 49.83,
        crashRadius: 49.83,
        mass: 20000,
        orbitDirection: 1,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -9.25,
        positionY: 177.06,
        velocityX: -44.36,
        velocityY: 0.57,
        radius: 6,
        atmosphereRadius: 34.63,
        crashRadius: 6.5,
        mass: 2900.8,
        orbitDirection: 1,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: 3.41,
        positionY: 267.36,
        velocityX: -66.89,
        velocityY: 3.53,
        radius: 5,
        atmosphereRadius: 25.61,
        crashRadius: 5.5,
        mass: 2400,
        orbitDirection: 1,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -127.51,
        positionY: 339.36,
        velocityX: -84.91,
        velocityY: -28.27,
        radius: 5,
        atmosphereRadius: 31.41,
        crashRadius: 5.5,
        mass: 2600,
        orbitDirection: 1,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -136.01,
        positionY: 440.26,
        velocityX: -110.15,
        velocityY: -29.42,
        radius: 5,
        atmosphereRadius: 26.11,
        crashRadius: 5.5,
        mass: 2800,
        orbitDirection: 1,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -229.33,
        positionY: 524.26,
        velocityX: -131.17,
        velocityY: -51.65,
        radius: 5.01,
        atmosphereRadius: 32.96,
        crashRadius: 5.51,
        mass: 3000,
        orbitDirection: 1,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -258.51,
        positionY: 645.84,
        velocityX: -161.59,
        velocityY: -57.72,
        radius: 5,
        atmosphereRadius: 31.49,
        crashRadius: 5.5,
        mass: 3200,
        orbitDirection: 1,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -244.97,
        positionY: 779.03,
        velocityX: -194.91,
        velocityY: -53.12,
        radius: 5,
        atmosphereRadius: 22.46,
        crashRadius: 5.5,
        mass: 3400,
        orbitDirection: 1,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -173.59,
        positionY: 924.57,
        velocityX: -231.33,
        velocityY: -34.02,
        radius: 5.58,
        atmosphereRadius: 26.95,
        crashRadius: 6.08,
        mass: 3600,
        orbitDirection: 1,
      },
      {
        index: 9,
        id: 'p9',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -424.35,
        positionY: 1019.71,
        velocityX: -255.13,
        velocityY: -95.12,
        radius: 5.82,
        atmosphereRadius: 38.05,
        crashRadius: 6.32,
        mass: 3800,
        orbitDirection: 1,
      },
      {
        index: 10,
        id: 'p10',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -210.4,
        positionY: 1243.07,
        velocityX: -311.02,
        velocityY: -40.02,
        radius: 5,
        atmosphereRadius: 25.29,
        crashRadius: 5.5,
        mass: 4000,
        orbitDirection: 1,
      },
    ]);

    const hardParams = DIFFICULTY_PRESETS.hard;
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-230.36, 492.14, 0),
      spaceshipVelocity: new Vector3(-725.03, 568.3, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 5,
      totalPlanets: 10,
      planets,
      annihilatedPlanets,
      sunRadius: 49.83,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          7,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([5, 6]),
      isPortalVisible: false,
      level: 7,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(6);
    expect(plan.skippedPlanetCount).toBe(0);
  });

  it('rescues level 5 Hard from p7 with a direct portal shot instead of a false-positive p8 dead end', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 87.56,
        atmosphereRadius: 87.56,
        crashRadius: 87.56,
        mass: 20000,
        orbitDirection: 1,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: 0.86,
        positionY: 169.1,
        velocityX: -42.33,
        velocityY: 2.41,
        radius: 6,
        atmosphereRadius: 33.53,
        crashRadius: 6.5,
        mass: 2562.2,
        orbitDirection: 1,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -47.3,
        positionY: 260.1,
        velocityX: -65.08,
        velocityY: -9.19,
        radius: 5,
        atmosphereRadius: 32.45,
        crashRadius: 5.5,
        mass: 2457.1,
        orbitDirection: 1,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -135.88,
        positionY: 335.88,
        velocityX: -84.04,
        velocityY: -30.37,
        radius: 5,
        atmosphereRadius: 29.3,
        crashRadius: 5.5,
        mass: 2714.3,
        orbitDirection: 1,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -225.87,
        positionY: 404.53,
        velocityX: -101.21,
        velocityY: -51.88,
        radius: 5,
        atmosphereRadius: 27.76,
        crashRadius: 5.5,
        mass: 2971.4,
        orbitDirection: 1,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -302.32,
        positionY: 489.22,
        velocityX: -122.4,
        velocityY: -69.89,
        radius: 5,
        atmosphereRadius: 32.39,
        crashRadius: 5.5,
        mass: 3228.6,
        orbitDirection: 1,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -370.12,
        positionY: 598.16,
        velocityX: -149.66,
        velocityY: -85.56,
        radius: 5,
        atmosphereRadius: 35.27,
        crashRadius: 5.5,
        mass: 3485.7,
        orbitDirection: 1,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -406.32,
        positionY: 729.37,
        velocityX: -182.49,
        velocityY: -93.31,
        radius: 5,
        atmosphereRadius: 26.6,
        crashRadius: 5.5,
        mass: 3742.9,
        orbitDirection: 1,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -287.1,
        positionY: 926.04,
        velocityX: -231.7,
        velocityY: -62.13,
        radius: 5,
        atmosphereRadius: 33.82,
        crashRadius: 5.5,
        mass: 4000,
        orbitDirection: 1,
      },
    ]);

    // use the exact difficulty parameters recorded when this Level 5 snapshot was captured
    const hardParams = {
      outerFunnelStrength: 0.0,
      outerFunnelRange: 1.0,
      orbitStabilization: 0.0,
      coreAvoidance: 0.0,
      planetGravityMultiplier: 1.15,
      sunGravityMultiplier: 1.25,
      atmosphericDragMultiplier: 1.15,
      annihilationBoostMultiplier: 1.15,
      initialSpeedMultiplier: 1.05,
      sunGrowthMultiplier: 1.25,
      energyDepletionMultiplier: 1.25,
      atmosphereSizeMultiplier: 0.9,
      planetSizeMultiplier: 0.9,
      planetGapMultiplier: 1.1,
    };
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-428.17, 715.48, 0),
      spaceshipVelocity: new Vector3(-123.46, 1045.35, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 7,
      totalPlanets: 8,
      planets,
      annihilatedPlanets,
      sunRadius: 87.56,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          5,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([7, 8]),
      isPortalVisible: false,
      level: 5,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('portal');
    expect(plan.chainReachesPortal).toBe(true);
  });

  it('plans a multi-hop continuation from p8 on the 12-planet level 9 Hard layout', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 57.07,
        atmosphereRadius: 57.07,
        crashRadius: 57.07,
        mass: 20000,
        orbitDirection: 1,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -49.77,
        positionY: 165.25,
        velocityX: -41.44,
        velocityY: -9.01,
        radius: 6,
        atmosphereRadius: 26.53,
        crashRadius: 6.5,
        mass: 2480.9,
        orbitDirection: 1,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -5.78,
        positionY: 256.63,
        velocityX: -64.21,
        velocityY: 1.12,
        radius: 5.59,
        atmosphereRadius: 28.79,
        crashRadius: 6.09,
        mass: 2363.6,
        orbitDirection: 1,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -7.41,
        positionY: 345.4,
        velocityX: -86.42,
        velocityY: 1.6,
        radius: 5.5,
        atmosphereRadius: 27.97,
        crashRadius: 6,
        mass: 2527.3,
        orbitDirection: 1,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: 10.7,
        positionY: 440.48,
        velocityX: -110.21,
        velocityY: 7.09,
        radius: 5.42,
        atmosphereRadius: 28.54,
        crashRadius: 5.92,
        mass: 2690.9,
        orbitDirection: 1,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -37.62,
        positionY: 555.47,
        velocityX: -138.98,
        velocityY: -3.84,
        radius: 6.19,
        atmosphereRadius: 37.94,
        crashRadius: 6.69,
        mass: 2854.5,
        orbitDirection: 1,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -146.51,
        positionY: 664.71,
        velocityX: -166.31,
        velocityY: -29.84,
        radius: 5.55,
        atmosphereRadius: 24.54,
        crashRadius: 6.05,
        mass: 3018.2,
        orbitDirection: 1,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -215.37,
        positionY: 779.23,
        velocityX: -194.96,
        velocityY: -45.79,
        radius: 6.59,
        atmosphereRadius: 33.61,
        crashRadius: 7.09,
        mass: 3181.8,
        orbitDirection: 1,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -140.9,
        positionY: 934.41,
        velocityX: -233.79,
        velocityY: -25.8,
        radius: 5,
        atmosphereRadius: 28.44,
        crashRadius: 5.5,
        mass: 3345.5,
        orbitDirection: 1,
      },
      {
        index: 9,
        id: 'p9',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -412.77,
        positionY: 1033.44,
        velocityX: -258.57,
        velocityY: -92.14,
        radius: 6.66,
        atmosphereRadius: 39.23,
        crashRadius: 7.16,
        mass: 3509.1,
        orbitDirection: 1,
      },
      {
        index: 10,
        id: 'p10',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -328.08,
        positionY: 1231.26,
        velocityX: -308.06,
        velocityY: -69.33,
        radius: 5,
        atmosphereRadius: 23.37,
        crashRadius: 5.5,
        mass: 3672.7,
        orbitDirection: 1,
      },
      {
        index: 11,
        id: 'p11',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -679.46,
        positionY: 1287.18,
        velocityX: -322.05,
        velocityY: -155.43,
        radius: 6.45,
        atmosphereRadius: 28.37,
        crashRadius: 6.95,
        mass: 3836.4,
        orbitDirection: 1,
      },
      {
        index: 12,
        id: 'p12',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -506.91,
        positionY: 1562.48,
        velocityX: -390.93,
        velocityY: -110.39,
        radius: 5.57,
        atmosphereRadius: 35.77,
        crashRadius: 6.07,
        mass: 4000,
        orbitDirection: 1,
      },
    ]);

    // use the exact difficulty parameters recorded when this Level 9 snapshot was captured
    const hardParams = {
      outerFunnelStrength: 0.0,
      outerFunnelRange: 1.0,
      orbitStabilization: 0.0,
      coreAvoidance: 0.0,
      planetGravityMultiplier: 1.15,
      sunGravityMultiplier: 1.25,
      atmosphericDragMultiplier: 1.15,
      annihilationBoostMultiplier: 1.15,
      initialSpeedMultiplier: 1.05,
      sunGrowthMultiplier: 1.25,
      energyDepletionMultiplier: 1.25,
      atmosphereSizeMultiplier: 0.9,
      planetSizeMultiplier: 0.9,
      planetGapMultiplier: 1.1,
    };
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-136.85, 906.79, 0),
      spaceshipVelocity: new Vector3(736.77, 890.09, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 8,
      totalPlanets: 12,
      planets,
      annihilatedPlanets,
      sunRadius: 57.07,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          9,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([8, 9]),
      isPortalVisible: false,
      level: 9,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(9);
    expect(plan.chainDepth).toBeGreaterThanOrEqual(2);
  });

  it('rescues level 3 Hard (reset counter 8) from p4 with the visible direct portal shot', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 26.08,
        atmosphereRadius: 26.08,
        crashRadius: 26.08,
        mass: 20000,
        orbitDirection: 1,
        semiMajorAxis: 0,
        semiMinorAxis: 0,
        focusOffset: 0,
        orbitRotation: 0,
        currentAngle: 0,
        isInterstellar: false,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: 10.15,
        positionY: 152.38,
        velocityX: -38.23,
        velocityY: 5.73,
        radius: 6,
        atmosphereRadius: 33.29,
        crashRadius: 6.5,
        mass: 2248.6,
        orbitDirection: 1,
        semiMajorAxis: 154.63,
        semiMinorAxis: 154.09,
        focusOffset: 12.83,
        orbitRotation: 0,
        currentAngle: 1.42161,
        isInterstellar: false,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -10.1,
        positionY: 256.21,
        velocityX: -64.1,
        velocityY: 0.04,
        radius: 5,
        atmosphereRadius: 37.41,
        crashRadius: 5.5,
        mass: 2650,
        orbitDirection: 1,
        semiMajorAxis: 256.41,
        semiMinorAxis: 256.21,
        focusOffset: 10.26,
        orbitRotation: 0,
        currentAngle: 1.57017,
        isInterstellar: false,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: 11.84,
        positionY: 354.98,
        velocityX: -88.82,
        velocityY: 6.52,
        radius: 5,
        atmosphereRadius: 29.9,
        crashRadius: 5.5,
        mass: 3100,
        orbitDirection: 1,
        semiMajorAxis: 356.22,
        semiMinorAxis: 355.94,
        focusOffset: 14.25,
        orbitRotation: 0,
        currentAngle: 1.49749,
        isInterstellar: false,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 11.01,
        positionY: 449.2,
        velocityX: -112.39,
        velocityY: 7.25,
        radius: 5,
        atmosphereRadius: 24.11,
        crashRadius: 5.5,
        mass: 3550,
        orbitDirection: 1,
        semiMajorAxis: 450.5,
        semiMinorAxis: 450.14,
        focusOffset: 18.02,
        orbitRotation: 0,
        currentAngle: 1.50631,
        isInterstellar: false,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -76.02,
        positionY: 542.02,
        velocityX: -135.61,
        velocityY: -13.54,
        radius: 5,
        atmosphereRadius: 22.72,
        crashRadius: 5.5,
        mass: 4000,
        orbitDirection: 1,
        semiMajorAxis: 545.16,
        semiMinorAxis: 544.72,
        focusOffset: 21.81,
        orbitRotation: 0,
        currentAngle: 1.6704,
        isInterstellar: false,
      },
      {
        index: 6,
        id: 'c1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: -495.23,
        positionY: 182.09,
        velocityX: -569.78,
        velocityY: -270.11,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: 1,
        semiMajorAxis: 358.02,
        semiMinorAxis: 225.07,
        focusOffset: 278.42,
        orbitRotation: 6.2759,
        currentAngle: 2.22592,
        isInterstellar: false,
      },
      {
        index: 7,
        id: 'ic1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: -198.24,
        positionY: 808.91,
        velocityX: -23.57,
        velocityY: -247.18,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: 1,
        semiMajorAxis: 257.12,
        semiMinorAxis: 348.65,
        focusOffset: 433.21,
        orbitRotation: 3.6414,
        currentAngle: -1.57377,
        isInterstellar: true,
      },
    ]);

    // use the exact difficulty parameters recorded when this Level 3 resetCounter 8 snapshot was captured
    const hardParams = {
      outerFunnelStrength: 0.0,
      outerFunnelRange: 1.0,
      orbitStabilization: 0.0,
      coreAvoidance: 0.0,
      planetGravityMultiplier: 1.15,
      sunGravityMultiplier: 1.25,
      atmosphericDragMultiplier: 1.15,
      annihilationBoostMultiplier: 1.15,
      initialSpeedMultiplier: 1.05,
      sunGrowthMultiplier: 1.25,
      energyDepletionMultiplier: 1.25,
      atmosphereSizeMultiplier: 0.9,
      planetSizeMultiplier: 0.9,
      planetGapMultiplier: 1.1,
    };
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(34.99, 450.47, 0),
      spaceshipVelocity: new Vector3(-248.71, 925.27, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 4,
      totalPlanets: 5,
      planets,
      annihilatedPlanets,
      sunRadius: 26.08,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          3,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([4, 5]),
      isPortalVisible: true,
      level: 3,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('portal');
    expect(plan.chainReachesPortal).toBe(true);
  });

  it('avoids the dead-end skip to p6 from p3 on level 6 Hard (reset counter 5)', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 20.22,
        atmosphereRadius: 20.22,
        crashRadius: 20.22,
        mass: 20000,
        orbitDirection: 1,
        semiMajorAxis: 0,
        semiMinorAxis: 0,
        focusOffset: 0,
        orbitRotation: 0,
        currentAngle: 0,
        isInterstellar: false,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -38.36,
        positionY: 161.2,
        velocityX: -40.45,
        velocityY: -6.05,
        radius: 6,
        atmosphereRadius: 28.53,
        crashRadius: 6.5,
        mass: 2340.1,
        orbitDirection: 1,
        semiMajorAxis: 163.61,
        semiMinorAxis: 163,
        focusOffset: 14.07,
        orbitRotation: 0,
        currentAngle: 1.71979,
        isInterstellar: false,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -60.5,
        positionY: 243.08,
        velocityX: -60.82,
        velocityY: -12.63,
        radius: 5,
        atmosphereRadius: 24.33,
        crashRadius: 5.5,
        mass: 2425,
        orbitDirection: 1,
        semiMajorAxis: 248.48,
        semiMinorAxis: 248.28,
        focusOffset: 9.94,
        orbitRotation: 0,
        currentAngle: 1.77572,
        isInterstellar: false,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -72.4,
        positionY: 328.2,
        velocityX: -82.12,
        velocityY: -14.75,
        radius: 5,
        atmosphereRadius: 29.63,
        crashRadius: 5.5,
        mass: 2650,
        orbitDirection: 1,
        semiMajorAxis: 333.73,
        semiMinorAxis: 333.46,
        focusOffset: 13.35,
        orbitRotation: 0,
        currentAngle: 1.74867,
        isInterstellar: false,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -46.42,
        positionY: 426.88,
        velocityX: -106.81,
        velocityY: -7.32,
        radius: 5,
        atmosphereRadius: 26.4,
        crashRadius: 5.5,
        mass: 2875,
        orbitDirection: 1,
        semiMajorAxis: 428.23,
        semiMinorAxis: 427.89,
        focusOffset: 17.13,
        orbitRotation: 0,
        currentAngle: 1.63925,
        isInterstellar: false,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -141.29,
        positionY: 520.16,
        velocityX: -130.14,
        velocityY: -29.96,
        radius: 5.64,
        atmosphereRadius: 33.09,
        crashRadius: 6.14,
        mass: 3100,
        orbitDirection: 1,
        semiMajorAxis: 534.21,
        semiMinorAxis: 533.78,
        focusOffset: 21.37,
        orbitRotation: 0,
        currentAngle: 1.79721,
        isInterstellar: false,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 23.23,
        positionY: 645.49,
        velocityX: -161.5,
        velocityY: 12.28,
        radius: 5,
        atmosphereRadius: 25.29,
        crashRadius: 5.5,
        mass: 3325,
        orbitDirection: 1,
        semiMajorAxis: 647.87,
        semiMinorAxis: 647.36,
        focusOffset: 25.91,
        orbitRotation: 0,
        currentAngle: 1.49487,
        isInterstellar: false,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -48.58,
        positionY: 776.64,
        velocityX: -194.32,
        velocityY: -4.37,
        radius: 5.61,
        atmosphereRadius: 39.28,
        crashRadius: 6.11,
        mass: 3550,
        orbitDirection: 1,
        semiMajorAxis: 777.46,
        semiMinorAxis: 776.84,
        focusOffset: 31.1,
        orbitRotation: 0,
        currentAngle: 1.59328,
        isInterstellar: false,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -179.65,
        positionY: 911.66,
        velocityX: -228.1,
        velocityY: -35.65,
        radius: 5,
        atmosphereRadius: 30.71,
        crashRadius: 5.5,
        mass: 3775,
        orbitDirection: 1,
        semiMajorAxis: 923.49,
        semiMinorAxis: 922.75,
        focusOffset: 36.94,
        orbitRotation: 0,
        currentAngle: 1.72595,
        isInterstellar: false,
      },
      {
        index: 9,
        id: 'p9',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -289.81,
        positionY: 1039.67,
        velocityX: -260.13,
        velocityY: -61.71,
        radius: 5,
        atmosphereRadius: 27.51,
        crashRadius: 5.5,
        mass: 4000,
        orbitDirection: 1,
        semiMajorAxis: 1069.43,
        semiMinorAxis: 1068.57,
        focusOffset: 42.78,
        orbitRotation: 0,
        currentAngle: 1.80389,
        isInterstellar: false,
      },
      {
        index: 10,
        id: 'c1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: -629.23,
        positionY: -296.98,
        // Newtonian vis-viva velocity on the same ellipse (replaces old analytical omega=2.0 speed > 1000)
        velocityX: 110.6,
        velocityY: 125.9,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 894.27,
        semiMinorAxis: 346.84,
        focusOffset: 824.27,
        orbitRotation: 0.946,
        currentAngle: 1.32761,
        isInterstellar: false,
      },
      {
        index: 11,
        id: 'ic1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: -1206.73,
        positionY: 1102.28,
        velocityX: 149.55,
        velocityY: -212.24,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: 1,
        semiMajorAxis: 364.17,
        semiMinorAxis: 422.66,
        focusOffset: 557.91,
        orbitRotation: 4.4466,
        currentAngle: -1.94905,
        isInterstellar: true,
      },
    ]);

    const hardParams = DIFFICULTY_PRESETS.hard;
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-88.93, 304.13, 0),
      spaceshipVelocity: new Vector3(-451.76, 860.32, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 3,
      totalPlanets: 9,
      planets,
      annihilatedPlanets,
      sunRadius: 20.22,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          6,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([3, 4]),
      isPortalVisible: false,
      level: 6,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    // under Newtonian Comet gravity, p6 is only acceptable if it has a verified multi-hop continuation (not a dead end)
    expect(plan.targetPlanetIndex !== 6 || plan.chainDepth >= 2).toBe(true);
  });

  it('avoids committing to a zero-lead-time p6 release from p5 on level 5 Hard (reset counter 4)', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 40.78,
        atmosphereRadius: 40.78,
        crashRadius: 40.78,
        mass: 20000,
        orbitDirection: 1,
        semiMajorAxis: 0,
        semiMinorAxis: 0,
        focusOffset: 0,
        orbitRotation: 0,
        currentAngle: 0,
        isInterstellar: false,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -22.82,
        positionY: 165.98,
        velocityX: -41.57,
        velocityY: -3.26,
        radius: 6,
        atmosphereRadius: 38.23,
        crashRadius: 6.5,
        mass: 2884.8,
        orbitDirection: 1,
        semiMajorAxis: 166.78,
        semiMinorAxis: 166.5,
        focusOffset: 9.75,
        orbitRotation: 0,
        currentAngle: 1.64929,
        isInterstellar: false,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -67.96,
        positionY: 253.23,
        velocityX: -63.36,
        velocityY: -14.38,
        radius: 5,
        atmosphereRadius: 26.74,
        crashRadius: 5.5,
        mass: 2457.1,
        orbitDirection: 1,
        semiMajorAxis: 259.89,
        semiMinorAxis: 259.68,
        focusOffset: 10.4,
        orbitRotation: 0,
        currentAngle: 1.79413,
        isInterstellar: false,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -37.79,
        positionY: 341.77,
        velocityX: -85.51,
        velocityY: -6.01,
        radius: 5,
        atmosphereRadius: 24.15,
        crashRadius: 5.5,
        mass: 2714.3,
        orbitDirection: 1,
        semiMajorAxis: 342.89,
        semiMinorAxis: 342.61,
        focusOffset: 13.72,
        orbitRotation: 0,
        currentAngle: 1.64106,
        isInterstellar: false,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -66.45,
        positionY: 437,
        velocityX: -109.34,
        velocityY: -12.2,
        radius: 5.07,
        atmosphereRadius: 33.72,
        crashRadius: 5.57,
        mass: 2971.4,
        orbitDirection: 1,
        semiMajorAxis: 440.07,
        semiMinorAxis: 439.72,
        focusOffset: 17.6,
        orbitRotation: 0,
        currentAngle: 1.68202,
        isInterstellar: false,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -46.59,
        positionY: 550.38,
        velocityX: -137.7,
        velocityY: -6.13,
        radius: 5,
        atmosphereRadius: 29.91,
        crashRadius: 5.5,
        mass: 3228.6,
        orbitDirection: 1,
        semiMajorAxis: 551.36,
        semiMinorAxis: 550.92,
        focusOffset: 22.05,
        orbitRotation: 0,
        currentAngle: 1.6153,
        isInterstellar: false,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -190.06,
        positionY: 645.14,
        velocityX: -161.41,
        velocityY: -40.82,
        radius: 5,
        atmosphereRadius: 28.05,
        crashRadius: 5.5,
        mass: 3485.7,
        orbitDirection: 1,
        semiMajorAxis: 666.02,
        semiMinorAxis: 665.48,
        focusOffset: 26.64,
        orbitRotation: 0,
        currentAngle: 1.8187,
        isInterstellar: false,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -216.49,
        positionY: 766.98,
        velocityX: -191.9,
        velocityY: -46.19,
        radius: 5,
        atmosphereRadius: 29.26,
        crashRadius: 5.5,
        mass: 3742.9,
        orbitDirection: 1,
        semiMajorAxis: 789.55,
        semiMinorAxis: 788.91,
        focusOffset: 31.58,
        orbitRotation: 0,
        currentAngle: 1.80718,
        isInterstellar: false,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -288.69,
        positionY: 890.92,
        velocityX: -222.91,
        velocityY: -62.86,
        radius: 5,
        atmosphereRadius: 31.01,
        crashRadius: 5.5,
        mass: 4000,
        orbitDirection: 1,
        semiMajorAxis: 926.46,
        semiMinorAxis: 925.72,
        focusOffset: 37.06,
        orbitRotation: 0,
        currentAngle: 1.84586,
        isInterstellar: false,
      },
      {
        index: 9,
        id: 'c1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: -69.29,
        positionY: 50.2,
        velocityX: 69.27,
        velocityY: 186.9,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 100.82,
        semiMinorAxis: 96,
        focusOffset: 30.82,
        orbitRotation: 3.8604,
        currentAngle: -1.05288,
        isInterstellar: false,
      },
      {
        index: 10,
        id: 'ic1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 848.66,
        positionY: -1029.55,
        velocityX: -226.26,
        velocityY: 67.71,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 920.8,
        semiMinorAxis: 1146.37,
        focusOffset: 1470.39,
        orbitRotation: 3.8746,
        currentAngle: 0.99192,
        isInterstellar: true,
      },
    ]);

    // use the exact difficulty parameters recorded when this Level 5 resetCounter 4 snapshot was captured
    const hardParams = {
      outerFunnelStrength: 0.0,
      outerFunnelRange: 1.0,
      orbitStabilization: 0.0,
      coreAvoidance: 0.0,
      planetGravityMultiplier: 1.15,
      sunGravityMultiplier: 1.25,
      atmosphericDragMultiplier: 1.15,
      annihilationBoostMultiplier: 1.15,
      initialSpeedMultiplier: 1.05,
      sunGrowthMultiplier: 1.25,
      energyDepletionMultiplier: 1.25,
      atmosphereSizeMultiplier: 0.9,
      planetSizeMultiplier: 0.9,
      planetGapMultiplier: 1.1,
    };
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-22.53, 534.04, 0),
      spaceshipVelocity: new Vector3(-121.4, 971.98, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 5,
      totalPlanets: 8,
      planets,
      annihilatedPlanets,
      sunRadius: 40.78,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          5,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([5, 6]),
      isPortalVisible: false,
      level: 5,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    expect(plan.skippedPlanetCount).toBeLessThanOrEqual(DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS);
    // must not pick the 0.035 release to p6 whose only onward window expired before the worker responded
    const pickedStaleZeroLeadRelease =
      plan.targetPlanetIndex === 6 && Math.abs(plan.releaseDelay - 0.035) <= 0.002;
    expect(pickedStaleZeroLeadRelease).toBe(false);
  });

  it('plans a multi-hop continuation from p2 to p3 on level 7 Hard (reset counter 6)', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 17.54,
        atmosphereRadius: 17.54,
        crashRadius: 17.54,
        mass: 20000,
        orbitDirection: 1,
        semiMajorAxis: 0,
        semiMinorAxis: 0,
        focusOffset: 0,
        orbitRotation: 0,
        currentAngle: 0,
        isInterstellar: false,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -46.36,
        positionY: 165.5,
        velocityX: -41.66,
        velocityY: -6.61,
        radius: 6,
        atmosphereRadius: 24.37,
        crashRadius: 6.5,
        mass: 2200,
        orbitDirection: 1,
        semiMajorAxis: 168.76,
        semiMinorAxis: 167.6,
        focusOffset: 19.73,
        orbitRotation: 0,
        currentAngle: 1.72931,
        isInterstellar: false,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -30.99,
        positionY: 261.88,
        velocityX: -65.52,
        velocityY: -5.12,
        radius: 5.72,
        atmosphereRadius: 31.52,
        crashRadius: 6.22,
        mass: 2400,
        orbitDirection: 1,
        semiMajorAxis: 262.89,
        semiMinorAxis: 262.68,
        focusOffset: 10.52,
        orbitRotation: 0,
        currentAngle: 1.64877,
        isInterstellar: false,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 14.03,
        positionY: 352.46,
        velocityX: -88.19,
        velocityY: 7.04,
        radius: 5,
        atmosphereRadius: 26.78,
        crashRadius: 5.5,
        mass: 2600,
        orbitDirection: 1,
        semiMajorAxis: 353.87,
        semiMinorAxis: 353.58,
        focusOffset: 14.15,
        orbitRotation: 0,
        currentAngle: 1.49106,
        isInterstellar: false,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -108.39,
        positionY: 438.05,
        velocityX: -109.6,
        velocityY: -22.6,
        radius: 5.22,
        atmosphereRadius: 26.93,
        crashRadius: 5.72,
        mass: 2800,
        orbitDirection: 1,
        semiMajorAxis: 447.64,
        semiMinorAxis: 447.28,
        focusOffset: 17.91,
        orbitRotation: 0,
        currentAngle: 1.77434,
        isInterstellar: false,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 6.12,
        positionY: 561.23,
        velocityX: -140.42,
        velocityY: 7.15,
        radius: 5.85,
        atmosphereRadius: 39.44,
        crashRadius: 6.35,
        mass: 3000,
        orbitDirection: 1,
        semiMajorAxis: 562.41,
        semiMinorAxis: 561.96,
        focusOffset: 22.5,
        orbitRotation: 0,
        currentAngle: 1.51989,
        isInterstellar: false,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -121.39,
        positionY: 677.47,
        velocityX: -169.5,
        velocityY: -23.48,
        radius: 5,
        atmosphereRadius: 24.77,
        crashRadius: 5.5,
        mass: 3200,
        orbitDirection: 1,
        semiMajorAxis: 684.5,
        semiMinorAxis: 683.96,
        focusOffset: 27.38,
        orbitRotation: 0,
        currentAngle: 1.70858,
        isInterstellar: false,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 78.05,
        positionY: 795.38,
        velocityX: -199.01,
        velocityY: 27.53,
        radius: 6.1,
        atmosphereRadius: 26.81,
        crashRadius: 6.6,
        mass: 3400,
        orbitDirection: 1,
        semiMajorAxis: 803.61,
        semiMinorAxis: 802.97,
        focusOffset: 32.14,
        orbitRotation: 0,
        currentAngle: 1.43324,
        isInterstellar: false,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -260.2,
        positionY: 909.98,
        velocityX: -227.68,
        velocityY: -55.63,
        radius: 5,
        atmosphereRadius: 29.47,
        crashRadius: 5.5,
        mass: 3600,
        orbitDirection: 1,
        semiMajorAxis: 937.54,
        semiMinorAxis: 936.79,
        focusOffset: 37.5,
        orbitRotation: 0,
        currentAngle: 1.81062,
        isInterstellar: false,
      },
      {
        index: 9,
        id: 'p9',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -153.57,
        positionY: 1071.59,
        velocityX: -268.11,
        velocityY: -27.59,
        radius: 5,
        atmosphereRadius: 22.48,
        crashRadius: 5.5,
        mass: 3800,
        orbitDirection: 1,
        semiMajorAxis: 1078.12,
        semiMinorAxis: 1077.25,
        focusOffset: 43.12,
        orbitRotation: 0,
        currentAngle: 1.67342,
        isInterstellar: false,
      },
      {
        index: 10,
        id: 'p10',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -53.57,
        positionY: 1236.15,
        velocityX: -309.28,
        velocityY: -1.02,
        radius: 6.76,
        atmosphereRadius: 35.94,
        crashRadius: 7.26,
        mass: 4000,
        orbitDirection: 1,
        semiMajorAxis: 1237.14,
        semiMinorAxis: 1236.15,
        focusOffset: 49.49,
        orbitRotation: 0,
        currentAngle: 1.57409,
        isInterstellar: false,
      },
      {
        index: 11,
        id: 'c1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 90.17,
        positionY: -41.01,
        velocityX: -238.37,
        velocityY: -190.07,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 166.82,
        semiMinorAxis: 135.85,
        focusOffset: 96.82,
        orbitRotation: 4.4882,
        currentAngle: 0.7956,
        isInterstellar: false,
      },
      {
        index: 12,
        id: 'c2',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 25.59,
        positionY: -201.3,
        velocityX: -258.31,
        velocityY: 63.47,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 145.04,
        semiMinorAxis: 124.12,
        focusOffset: 75.04,
        orbitRotation: 2.0972,
        currentAngle: 2.45159,
        isInterstellar: false,
      },
      {
        index: 13,
        id: 'ic1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 1843.75,
        positionY: 524.93,
        velocityX: -195.51,
        velocityY: -28.42,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: 1,
        semiMajorAxis: 276.66,
        semiMinorAxis: 288.61,
        focusOffset: 399.79,
        orbitRotation: 2.471,
        currentAngle: -2.38713,
        isInterstellar: true,
      },
    ]);

    const hardParams = DIFFICULTY_PRESETS.hard;
    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-59.95, 249.83, 0),
      spaceshipVelocity: new Vector3(224.98, 992.32, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 2,
      totalPlanets: 10,
      planets,
      annihilatedPlanets,
      sunRadius: 17.54,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          7,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * hardParams.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([2, 3]),
      isPortalVisible: false,
      level: 7,
      difficulty: hardParams,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(3);
    expect(plan.chainDepth).toBeGreaterThanOrEqual(2);
  });

  it('does not clobber a valid multi-hop beam winner with a post-beam 1-hop holdRelease exit', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 17.51,
        atmosphereRadius: 17.51,
        crashRadius: 17.51,
        mass: 20000,
        orbitDirection: 1,
        semiMajorAxis: 0,
        semiMinorAxis: 0,
        focusOffset: 0,
        orbitRotation: 0,
        currentAngle: 0,
        isInterstellar: false,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -46.36,
        positionY: 165.5,
        velocityX: -41.66,
        velocityY: -6.61,
        radius: 6,
        atmosphereRadius: 24.37,
        crashRadius: 6.5,
        mass: 2200,
        orbitDirection: 1,
        semiMajorAxis: 168.76,
        semiMinorAxis: 167.6,
        focusOffset: 19.73,
        orbitRotation: 0,
        currentAngle: 1.72931,
        isInterstellar: false,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -30.99,
        positionY: 261.88,
        velocityX: -65.52,
        velocityY: -5.12,
        radius: 5.72,
        atmosphereRadius: 31.52,
        crashRadius: 6.22,
        mass: 2400,
        orbitDirection: 1,
        semiMajorAxis: 262.89,
        semiMinorAxis: 262.68,
        focusOffset: 10.52,
        orbitRotation: 0,
        currentAngle: 1.64877,
        isInterstellar: false,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 14.03,
        positionY: 352.46,
        velocityX: -88.19,
        velocityY: 7.04,
        radius: 5,
        atmosphereRadius: 26.78,
        crashRadius: 5.5,
        mass: 2600,
        orbitDirection: 1,
        semiMajorAxis: 353.87,
        semiMinorAxis: 353.58,
        focusOffset: 14.15,
        orbitRotation: 0,
        currentAngle: 1.49106,
        isInterstellar: false,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -108.39,
        positionY: 438.05,
        velocityX: -109.6,
        velocityY: -22.6,
        radius: 5.22,
        atmosphereRadius: 26.93,
        crashRadius: 5.72,
        mass: 2800,
        orbitDirection: 1,
        semiMajorAxis: 447.64,
        semiMinorAxis: 447.28,
        focusOffset: 17.91,
        orbitRotation: 0,
        currentAngle: 1.77434,
        isInterstellar: false,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 6.12,
        positionY: 561.23,
        velocityX: -140.42,
        velocityY: 7.15,
        radius: 5.85,
        atmosphereRadius: 39.44,
        crashRadius: 6.35,
        mass: 3000,
        orbitDirection: 1,
        semiMajorAxis: 562.41,
        semiMinorAxis: 561.96,
        focusOffset: 22.5,
        orbitRotation: 0,
        currentAngle: 1.51989,
        isInterstellar: false,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -121.39,
        positionY: 677.47,
        velocityX: -169.5,
        velocityY: -23.48,
        radius: 5,
        atmosphereRadius: 24.77,
        crashRadius: 5.5,
        mass: 3200,
        orbitDirection: 1,
        semiMajorAxis: 684.5,
        semiMinorAxis: 683.96,
        focusOffset: 27.38,
        orbitRotation: 0,
        currentAngle: 1.70858,
        isInterstellar: false,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: 78.05,
        positionY: 795.38,
        velocityX: -199.01,
        velocityY: 27.53,
        radius: 6.1,
        atmosphereRadius: 26.81,
        crashRadius: 6.6,
        mass: 3400,
        orbitDirection: 1,
        semiMajorAxis: 803.61,
        semiMinorAxis: 802.97,
        focusOffset: 32.14,
        orbitRotation: 0,
        currentAngle: 1.43324,
        isInterstellar: false,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -260.2,
        positionY: 909.98,
        velocityX: -227.68,
        velocityY: -55.63,
        radius: 5,
        atmosphereRadius: 29.47,
        crashRadius: 5.5,
        mass: 3600,
        orbitDirection: 1,
        semiMajorAxis: 937.54,
        semiMinorAxis: 936.79,
        focusOffset: 37.5,
        orbitRotation: 0,
        currentAngle: 1.81062,
        isInterstellar: false,
      },
      {
        index: 9,
        id: 'p9',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -153.57,
        positionY: 1071.59,
        velocityX: -268.11,
        velocityY: -27.59,
        radius: 5,
        atmosphereRadius: 22.48,
        crashRadius: 5.5,
        mass: 3800,
        orbitDirection: 1,
        semiMajorAxis: 1078.12,
        semiMinorAxis: 1077.25,
        focusOffset: 43.12,
        orbitRotation: 0,
        currentAngle: 1.67342,
        isInterstellar: false,
      },
      {
        index: 10,
        id: 'p10',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -53.57,
        positionY: 1236.15,
        velocityX: -309.28,
        velocityY: -1.02,
        radius: 6.76,
        atmosphereRadius: 35.94,
        crashRadius: 7.26,
        mass: 4000,
        orbitDirection: 1,
        semiMajorAxis: 1237.14,
        semiMinorAxis: 1236.15,
        focusOffset: 49.49,
        orbitRotation: 0,
        currentAngle: 1.57409,
        isInterstellar: false,
      },
      {
        index: 11,
        id: 'c1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 90.17,
        positionY: -41.01,
        velocityX: -238.37,
        velocityY: -190.07,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 166.82,
        semiMinorAxis: 135.85,
        focusOffset: 96.82,
        orbitRotation: 4.4882,
        currentAngle: 0.7956,
        isInterstellar: false,
      },
      {
        index: 12,
        id: 'c2',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 25.59,
        positionY: -201.3,
        velocityX: -258.31,
        velocityY: 63.47,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 145.04,
        semiMinorAxis: 124.12,
        focusOffset: 75.04,
        orbitRotation: 2.0972,
        currentAngle: 2.45159,
        isInterstellar: false,
      },
      {
        index: 13,
        id: 'ic1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 1843.75,
        positionY: 524.93,
        velocityX: -195.51,
        velocityY: -28.42,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: 1,
        semiMajorAxis: 276.66,
        semiMinorAxis: 288.61,
        focusOffset: 399.79,
        orbitRotation: 2.471,
        currentAngle: -2.38713,
        isInterstellar: true,
      },
    ]);

    // use the exact difficulty parameters recorded in the Level 7 resetCounter 6 trace
    const recordedDifficulty = {
      outerFunnelStrength: 0,
      outerFunnelRange: 1,
      orbitStabilization: 0,
      coreAvoidance: 0,
      planetGravityMultiplier: 1.15,
      sunGravityMultiplier: 1.25,
      atmosphericDragMultiplier: 1.15,
      annihilationBoostMultiplier: 1.15,
      initialSpeedMultiplier: 1.05,
      sunGrowthMultiplier: 1.25,
      energyDepletionMultiplier: 1.25,
      atmosphereSizeMultiplier: 0.9,
      planetSizeMultiplier: 0.9,
      planetGapMultiplier: 1.1,
    };

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-59.95, 249.83, 0),
      spaceshipVelocity: new Vector3(224.98, 992.32, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 2,
      totalPlanets: 10,
      planets,
      annihilatedPlanets,
      sunRadius: 17.51,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          7,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * recordedDifficulty.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([2, 3]),
      isPortalVisible: false,
      minReleaseDelay: 0.008,
      collectDiagnostics: true,
      level: 7,
      difficulty: recordedDifficulty,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    // under exact Float64 timeline, holdRelease may win inside beam search with width 2,
    // never post-beam clobbered over the width-6 annihilation window
    if (plan.holdRelease) {
      expect(plan.lastDiagnostics?.winningWindowWidth).toBe(2);
    }
    expect(plan.targetType).toBe('planet');
    expect(plan.targetPlanetIndex).toBe(3);
    expect(plan.chainDepth).toBeGreaterThanOrEqual(3);
  });

  it('eliminates the false-positive p6->p7 portal claim and rescues via p6->p8 on Normal level 8 (reset counter 7)', () => {
    const createLevel8P6Plan = (skipStrategy: 'opportunistic' | 'aggressive') => {
      const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
        {
          index: 0,
          id: 'sun',
          kind: 'sun',
          annihilated: false,
          dormant: false,
          positionX: 0,
          positionY: 0,
          velocityX: 0,
          velocityY: 0,
          radius: 39.15,
          atmosphereRadius: 39.15,
          crashRadius: 39.15,
          mass: 20000,
          orbitDirection: 1,
          semiMajorAxis: 0,
          semiMinorAxis: 0,
          focusOffset: 0,
          orbitRotation: 0,
          currentAngle: 0,
          isInterstellar: false,
        },
        {
          index: 1,
          id: 'p1',
          kind: 'planet',
          annihilated: true,
          dormant: false,
          positionX: -6.03,
          positionY: 163.93,
          velocityX: -41.07,
          velocityY: 1.23,
          radius: 6,
          atmosphereRadius: 39.7,
          crashRadius: 6.5,
          mass: 3565,
          orbitDirection: 1,
          semiMajorAxis: 164.37,
          semiMinorAxis: 164.01,
          focusOffset: 10.95,
          orbitRotation: 0,
          currentAngle: 1.54089,
          isInterstellar: false,
        },
        {
          index: 2,
          id: 'p2',
          kind: 'planet',
          annihilated: true,
          dormant: false,
          positionX: -66.65,
          positionY: 263.01,
          velocityX: -65.81,
          velocityY: -13.96,
          radius: 5,
          atmosphereRadius: 35.31,
          crashRadius: 5.5,
          mass: 2380,
          orbitDirection: 1,
          semiMajorAxis: 269.09,
          semiMinorAxis: 268.88,
          focusOffset: 10.76,
          orbitRotation: 0,
          currentAngle: 1.78,
          isInterstellar: false,
        },
        {
          index: 3,
          id: 'p3',
          kind: 'planet',
          annihilated: true,
          dormant: false,
          positionX: -91.39,
          positionY: 358.18,
          velocityX: -89.62,
          velocityY: -19.17,
          radius: 5,
          atmosphereRadius: 28.76,
          crashRadius: 5.5,
          mass: 2560,
          orbitDirection: 1,
          semiMajorAxis: 366.59,
          semiMinorAxis: 366.29,
          focusOffset: 14.66,
          orbitRotation: 0,
          currentAngle: 1.78166,
          isInterstellar: false,
        },
        {
          index: 4,
          id: 'p4',
          kind: 'planet',
          annihilated: true,
          dormant: false,
          positionX: -27.52,
          positionY: 467.5,
          velocityX: -116.97,
          velocityY: -2.2,
          radius: 5,
          atmosphereRadius: 31.22,
          crashRadius: 5.5,
          mass: 2740,
          orbitDirection: 1,
          semiMajorAxis: 467.95,
          semiMinorAxis: 467.58,
          focusOffset: 18.72,
          orbitRotation: 0,
          currentAngle: 1.58961,
          isInterstellar: false,
        },
        {
          index: 5,
          id: 'p5',
          kind: 'planet',
          annihilated: true,
          dormant: false,
          positionX: -108.03,
          positionY: 571.78,
          velocityX: -143.06,
          velocityY: -21.21,
          radius: 5,
          atmosphereRadius: 29.46,
          crashRadius: 5.5,
          mass: 2920,
          orbitDirection: 1,
          semiMajorAxis: 578.5,
          semiMinorAxis: 578.04,
          focusOffset: 23.14,
          orbitRotation: 0,
          currentAngle: 1.71807,
          isInterstellar: false,
        },
        {
          index: 6,
          id: 'p6',
          kind: 'planet',
          annihilated: false,
          dormant: false,
          positionX: -251.24,
          positionY: 665.95,
          velocityX: -166.62,
          velocityY: -55.74,
          radius: 5,
          atmosphereRadius: 35.63,
          crashRadius: 5.5,
          mass: 3100,
          orbitDirection: 1,
          semiMajorAxis: 702.84,
          semiMinorAxis: 702.28,
          focusOffset: 28.11,
          orbitRotation: 0,
          currentAngle: 1.89386,
          isInterstellar: false,
        },
        {
          index: 7,
          id: 'p7',
          kind: 'planet',
          annihilated: false,
          dormant: false,
          positionX: -82.31,
          positionY: 829.96,
          velocityX: -207.66,
          velocityY: -12.25,
          radius: 5,
          atmosphereRadius: 24.2,
          crashRadius: 5.5,
          mass: 3280,
          orbitDirection: 1,
          semiMajorAxis: 832.07,
          semiMinorAxis: 831.4,
          focusOffset: 33.28,
          orbitRotation: 0,
          currentAngle: 1.62975,
          isInterstellar: false,
        },
        {
          index: 8,
          id: 'p8',
          kind: 'planet',
          annihilated: false,
          dormant: false,
          positionX: -340.63,
          positionY: 913.39,
          velocityX: -228.53,
          velocityY: -75.47,
          radius: 5,
          atmosphereRadius: 26.69,
          crashRadius: 5.5,
          mass: 3460,
          orbitDirection: 1,
          semiMajorAxis: 962.76,
          semiMinorAxis: 961.99,
          focusOffset: 38.51,
          orbitRotation: 0,
          currentAngle: 1.89,
          isInterstellar: false,
        },
        {
          index: 9,
          id: 'p9',
          kind: 'planet',
          annihilated: false,
          dormant: false,
          positionX: -229.39,
          positionY: 1099.49,
          velocityX: -275.09,
          velocityY: -46.15,
          radius: 5,
          atmosphereRadius: 35.18,
          crashRadius: 5.5,
          mass: 3640,
          orbitDirection: 1,
          semiMajorAxis: 1115.77,
          semiMinorAxis: 1114.88,
          focusOffset: 44.63,
          orbitRotation: 0,
          currentAngle: 1.73715,
          isInterstellar: false,
        },
        {
          index: 10,
          id: 'p10',
          kind: 'planet',
          annihilated: false,
          dormant: false,
          positionX: -459.01,
          positionY: 1217.58,
          velocityX: -304.64,
          velocityY: -101.82,
          radius: 5,
          atmosphereRadius: 29.94,
          crashRadius: 5.5,
          mass: 3820,
          orbitDirection: 1,
          semiMajorAxis: 1284.92,
          semiMinorAxis: 1283.9,
          focusOffset: 51.4,
          orbitRotation: 0,
          currentAngle: 1.8936,
          isInterstellar: false,
        },
        {
          index: 11,
          id: 'p11',
          kind: 'planet',
          annihilated: false,
          dormant: false,
          positionX: -569.7,
          positionY: 1371.17,
          velocityX: -343.07,
          velocityY: -127.68,
          radius: 5,
          atmosphereRadius: 31.53,
          crashRadius: 5.5,
          mass: 4000,
          orbitDirection: 1,
          semiMajorAxis: 1464.37,
          semiMinorAxis: 1463.19,
          focusOffset: 58.57,
          orbitRotation: 0,
          currentAngle: 1.92735,
          isInterstellar: false,
        },
        {
          index: 12,
          id: 'c1',
          kind: 'comet',
          annihilated: false,
          dormant: false,
          positionX: 103.29,
          positionY: 76.32,
          velocityX: -130.48,
          velocityY: 141.11,
          radius: 2.5,
          atmosphereRadius: 5,
          crashRadius: 3,
          mass: 440,
          orbitDirection: 1,
          semiMajorAxis: 100.17,
          semiMinorAxis: 95.52,
          focusOffset: 30.17,
          orbitRotation: 3.5151,
          currentAngle: 3.49854,
          isInterstellar: false,
        },
        {
          index: 13,
          id: 'c2',
          kind: 'comet',
          annihilated: false,
          dormant: false,
          positionX: -119.29,
          positionY: 125.02,
          velocityX: 89.14,
          velocityY: 258.92,
          radius: 2.5,
          atmosphereRadius: 5,
          crashRadius: 3,
          mass: 440,
          orbitDirection: -1,
          semiMajorAxis: 140.64,
          semiMinorAxis: 121.62,
          focusOffset: 70.64,
          orbitRotation: 4.7971,
          currentAngle: 4.23982,
          isInterstellar: false,
        },
        {
          index: 14,
          id: 'ic1',
          kind: 'comet',
          annihilated: false,
          dormant: false,
          positionX: 2079.22,
          positionY: 311.35,
          velocityX: -181.48,
          velocityY: -94.78,
          radius: 2.5,
          atmosphereRadius: 5,
          crashRadius: 3,
          mass: 440,
          orbitDirection: -1,
          semiMajorAxis: 417.36,
          semiMinorAxis: 811.45,
          focusOffset: 912.49,
          orbitRotation: 4.7466,
          currentAngle: 1.67436,
          isInterstellar: true,
        },
      ]);

      return planDemoPlayerRelease({
        spaceshipPosition: new Vector3(-256.13, 631.01, 0),
        spaceshipVelocity: new Vector3(-717.59, 522.82, 0),
        orbitAngle: null,
        orbitDirection: 1,
        capturedSpeed: null,
        currentOrbitRadius: null,
        entrySpeed: null,
        entryRadius: null,
        sourcePlanetIndex: 6,
        totalPlanets: 11,
        planets,
        annihilatedPlanets,
        sunRadius: 39.15,
        sunMass: 20000,
        sunGrowthRate:
          scaleAsymptotic(
            8,
            DIFFICULTY_SUN_GROWTH.start,
            DIFFICULTY_SUN_GROWTH.limit,
            DIFFICULTY_SUN_GROWTH.halfLife,
          ) * DIFFICULTY_PRESETS.normal.sunGrowthMultiplier,
        fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
        visiblePlanetIndices: new Set([6, 7]),
        isPortalVisible: false,
        minReleaseDelay: 0.008,
        collectDiagnostics: true,
        level: 8,
        difficulty: DIFFICULTY_PRESETS.normal,
        demoSettings: {
          ...DEMO_PLAYER_DEFAULT_SETTINGS,
          enabled: true,
          skipStrategy,
          flightStyle: 'stylish',
          avoidFullOrbits: false,
        },
      });
    };

    const opportunisticPlan = createLevel8P6Plan('opportunistic');
    expect(opportunisticPlan.active).toBe(true);
    expect(opportunisticPlan.targetType).toBe('planet');
    expect(opportunisticPlan.targetPlanetIndex).toBe(7);
    expect(opportunisticPlan.chainReachesPortal).toBe(false);

    const aggressivePlan = createLevel8P6Plan('aggressive');
    expect(aggressivePlan.active).toBe(true);
    expect(aggressivePlan.targetType).toBe('planet');
    expect(aggressivePlan.targetPlanetIndex).toBe(8);
    expect(aggressivePlan.chainReachesPortal).toBe(true);
    expect(aggressivePlan.chainDepth).toBeGreaterThanOrEqual(3);
  });

  it('enforces minReleaseDelay on rescue seeds and models sun-swallowed Comets on Normal level 7 (reset counter 6)', () => {
    const { planets, annihilatedPlanets } = createBodiesFromDebugSnapshot([
      {
        index: 0,
        id: 'sun',
        kind: 'sun',
        annihilated: false,
        dormant: false,
        positionX: 0,
        positionY: 0,
        velocityX: 0,
        velocityY: 0,
        radius: 58.79,
        atmosphereRadius: 58.79,
        crashRadius: 58.79,
        mass: 20000,
        orbitDirection: 1,
        semiMajorAxis: 0,
        semiMinorAxis: 0,
        focusOffset: 0,
        orbitRotation: 0,
        currentAngle: 0,
        isInterstellar: false,
      },
      {
        index: 1,
        id: 'p1',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -56.07,
        positionY: 157.14,
        velocityX: -39.56,
        velocityY: -9.21,
        radius: 6,
        atmosphereRadius: 27.08,
        crashRadius: 6.5,
        mass: 2441.7,
        orbitDirection: 1,
        semiMajorAxis: 162.51,
        semiMinorAxis: 161.39,
        focusOffset: 19,
        orbitRotation: 0,
        currentAngle: 1.80097,
        isInterstellar: false,
      },
      {
        index: 2,
        id: 'p2',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -53.66,
        positionY: 253.6,
        velocityX: -63.45,
        velocityY: -10.83,
        radius: 5,
        atmosphereRadius: 30.6,
        crashRadius: 5.5,
        mass: 2400,
        orbitDirection: 1,
        semiMajorAxis: 257.48,
        semiMinorAxis: 257.28,
        focusOffset: 10.3,
        orbitRotation: 0,
        currentAngle: 1.74002,
        isInterstellar: false,
      },
      {
        index: 3,
        id: 'p3',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -42.81,
        positionY: 348.68,
        velocityX: -87.24,
        velocityY: -7.19,
        radius: 5,
        atmosphereRadius: 29.76,
        crashRadius: 5.5,
        mass: 2600,
        orbitDirection: 1,
        semiMajorAxis: 350.14,
        semiMinorAxis: 349.86,
        focusOffset: 14.01,
        orbitRotation: 0,
        currentAngle: 1.65314,
        isInterstellar: false,
      },
      {
        index: 4,
        id: 'p4',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -201.09,
        positionY: 409.1,
        velocityX: -102.36,
        velocityY: -45.75,
        radius: 5,
        atmosphereRadius: 28.68,
        crashRadius: 5.5,
        mass: 2800,
        orbitDirection: 1,
        semiMajorAxis: 448.53,
        semiMinorAxis: 448.17,
        focusOffset: 17.94,
        orbitRotation: 0,
        currentAngle: 1.99142,
        isInterstellar: false,
      },
      {
        index: 5,
        id: 'p5',
        kind: 'planet',
        annihilated: true,
        dormant: false,
        positionX: -130.69,
        positionY: 552.24,
        velocityX: -138.17,
        velocityY: -27.02,
        radius: 5,
        atmosphereRadius: 37.49,
        crashRadius: 5.5,
        mass: 3000,
        orbitDirection: 1,
        semiMajorAxis: 563.17,
        semiMinorAxis: 562.71,
        focusOffset: 22.53,
        orbitRotation: 0,
        currentAngle: 1.76406,
        isInterstellar: false,
      },
      {
        index: 6,
        id: 'p6',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -305.32,
        positionY: 626.86,
        velocityX: -156.84,
        velocityY: -69.41,
        radius: 5,
        atmosphereRadius: 27.52,
        crashRadius: 5.5,
        mass: 3200,
        orbitDirection: 1,
        semiMajorAxis: 686.15,
        semiMinorAxis: 685.6,
        focusOffset: 27.45,
        orbitRotation: 0,
        currentAngle: 1.98774,
        isInterstellar: false,
      },
      {
        index: 7,
        id: 'p7',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -145.96,
        positionY: 797.06,
        velocityX: -199.43,
        velocityY: -28.41,
        radius: 5,
        atmosphereRadius: 24.42,
        crashRadius: 5.5,
        mass: 3400,
        orbitDirection: 1,
        semiMajorAxis: 805.77,
        semiMinorAxis: 805.12,
        focusOffset: 32.23,
        orbitRotation: 0,
        currentAngle: 1.71241,
        isInterstellar: false,
      },
      {
        index: 8,
        id: 'p8',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -504.27,
        positionY: 816.25,
        velocityX: -204.23,
        velocityY: -116.57,
        radius: 5,
        atmosphereRadius: 32.74,
        crashRadius: 5.5,
        mass: 3600,
        orbitDirection: 1,
        semiMajorAxis: 940.79,
        semiMinorAxis: 940.04,
        focusOffset: 37.63,
        orbitRotation: 0,
        currentAngle: 2.08979,
        isInterstellar: false,
      },
      {
        index: 9,
        id: 'p9',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -448.74,
        positionY: 1008.53,
        velocityX: -252.33,
        velocityY: -101.23,
        radius: 5,
        atmosphereRadius: 24.98,
        crashRadius: 5.5,
        mass: 3800,
        orbitDirection: 1,
        semiMajorAxis: 1087.65,
        semiMinorAxis: 1086.78,
        focusOffset: 43.51,
        orbitRotation: 0,
        currentAngle: 1.95258,
        isInterstellar: false,
      },
      {
        index: 10,
        id: 'p10',
        kind: 'planet',
        annihilated: false,
        dormant: false,
        positionX: -396.3,
        positionY: 1193.16,
        velocityX: -298.53,
        velocityY: -86.57,
        radius: 5,
        atmosphereRadius: 29.52,
        crashRadius: 5.5,
        mass: 4000,
        orbitDirection: 1,
        semiMajorAxis: 1243.39,
        semiMinorAxis: 1242.39,
        focusOffset: 49.74,
        orbitRotation: 0,
        currentAngle: 1.85326,
        isInterstellar: false,
      },
      {
        index: 11,
        id: 'c1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: -114.78,
        positionY: 103.1,
        velocityX: 38.49,
        velocityY: 331.14,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 167.18,
        semiMinorAxis: 136.04,
        focusOffset: 97.18,
        orbitRotation: 4.4882,
        currentAngle: -1.43773,
        isInterstellar: false,
      },
      {
        index: 12,
        id: 'c2',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: -56.7,
        positionY: 44.03,
        velocityX: 178.17,
        velocityY: 176.29,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: -1,
        semiMajorAxis: 145.29,
        semiMinorAxis: 124.26,
        focusOffset: 75.29,
        orbitRotation: 2.0972,
        currentAngle: 0.21825,
        isInterstellar: false,
      },
      {
        index: 13,
        id: 'ic1',
        kind: 'comet',
        annihilated: false,
        dormant: false,
        positionX: 1632.92,
        positionY: 494.68,
        velocityX: -198.2,
        velocityY: -29.21,
        radius: 2.5,
        atmosphereRadius: 5,
        crashRadius: 3,
        mass: 440,
        orbitDirection: 1,
        semiMajorAxis: 277.3,
        semiMinorAxis: 289.28,
        focusOffset: 400.72,
        orbitRotation: 2.471,
        currentAngle: -2.28213,
        isInterstellar: true,
      },
    ]);

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(-283.69, 612.13, 0),
      spaceshipVelocity: new Vector3(-793.71, 379.98, 0),
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      entrySpeed: null,
      entryRadius: null,
      sourcePlanetIndex: 6,
      totalPlanets: 10,
      planets,
      annihilatedPlanets,
      sunRadius: 58.79,
      sunMass: 20000,
      sunGrowthRate:
        scaleAsymptotic(
          7,
          DIFFICULTY_SUN_GROWTH.start,
          DIFFICULTY_SUN_GROWTH.limit,
          DIFFICULTY_SUN_GROWTH.halfLife,
        ) * DIFFICULTY_PRESETS.normal.sunGrowthMultiplier,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices: new Set([6, 7]),
      isPortalVisible: false,
      minReleaseDelay: 0.008,
      collectDiagnostics: true,
      level: 7,
      difficulty: DIFFICULTY_PRESETS.normal,
      demoSettings: {
        ...DEMO_PLAYER_DEFAULT_SETTINGS,
        enabled: true,
        skipStrategy: 'opportunistic',
        flightStyle: 'stylish',
        avoidFullOrbits: false,
      },
    });

    expect(plan.active).toBe(true);
    expect(plan.holdRelease).toBe(false);
    expect(plan.releaseDelay).toBeGreaterThanOrEqual(0.008);
  });

  it('plans a valid portal shot when a growing Sun swallows a nearby Comet mid-flight', () => {
    const sun = createTestSun();
    sun.radius = 20;
    sun.atmosphereRadius = 20;
    sun.crashRadius = 20;
    const planetOne = createTestPlanet({
      name: 'Planet 1',
      orbitRadius: 95,
      planetRadius: 8,
      atmosphereRadius: 24,
      angle: Math.PI / 2,
    });
    const comet = createTestComet(0, 0);
    comet.semiMajorAxis = 28;
    comet.semiMinorAxis = 28;
    comet.focusOffset = 0;
    comet.currentAngle = 0;
    comet.position.set(28, 0, 0);
    comet.mass = 440;

    const plan = planDemoPlayerRelease({
      spaceshipPosition: new Vector3(
        planetOne.position.x + planetOne.atmosphereRadius * 0.7,
        planetOne.position.y,
        0,
      ),
      spaceshipVelocity: new Vector3(0, -400, 0),
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 400,
      currentOrbitRadius: planetOne.atmosphereRadius * 0.7,
      entrySpeed: 400,
      entryRadius: planetOne.atmosphereRadius * 0.7,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      planets: [sun, planetOne, comet],
      annihilatedPlanets: new Set(),
      sunRadius: 20,
      sunMass: sun.mass,
      sunGrowthRate: 0.6,
      level: 1,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    });

    expect(plan.active).toBe(true);
    expect(plan.targetType).toBe('portal');
  });

  it('keeps hard preset pure Newtonian while easing stacked difficulty multipliers', () => {
    expect(DIFFICULTY_PRESETS.hard.outerFunnelStrength).toBe(0.0);
    expect(DIFFICULTY_PRESETS.hard.orbitStabilization).toBe(0.0);
    expect(DIFFICULTY_PRESETS.hard.coreAvoidance).toBe(0.0);
    expect(DIFFICULTY_PRESETS.hard.planetGravityMultiplier).toBe(1.15);
    expect(DIFFICULTY_PRESETS.hard.sunGravityMultiplier).toBe(1.2);
    expect(DIFFICULTY_PRESETS.hard.atmosphericDragMultiplier).toBe(1.15);
    expect(DIFFICULTY_PRESETS.hard.annihilationBoostMultiplier).toBe(1.15);
    expect(DIFFICULTY_PRESETS.hard.initialSpeedMultiplier).toBe(1.05);
    expect(DIFFICULTY_PRESETS.hard.sunGrowthMultiplier).toBe(1.1);
    expect(DIFFICULTY_PRESETS.hard.energyDepletionMultiplier).toBe(1.15);
    expect(DIFFICULTY_PRESETS.hard.atmosphereSizeMultiplier).toBe(1.0);
    expect(DIFFICULTY_PRESETS.hard.planetSizeMultiplier).toBe(0.9);
    expect(DIFFICULTY_PRESETS.hard.planetGapMultiplier).toBe(1.0);
  });
});
