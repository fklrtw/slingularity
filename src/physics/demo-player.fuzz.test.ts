/**
 * Opt-in headless fuzzer for testing the Demo Player across seeded Hard levels.
 * Run manually with: DEMO_FUZZ=1 npx vitest run src/physics/demo-player.fuzz.test.ts
 * Made with the help of Gemini.
 */
import { renderHook } from '@testing-library/react';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  DIFFICULTY_INITIAL_ORBIT_SPEED,
  DIFFICULTY_PRESETS,
  DIFFICULTY_SUN_GROWTH,
} from '../difficulty.config';
import { PORTALS_PORTAL_DIST_OFFSET, PORTALS_PORTAL_SIZE } from '../entities/portal.config';
import {
  SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
  SOLAR_SYSTEM_PLANET_OMEGA,
  SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR,
} from '../entities/solar-system.config';
import { SUN_CORE_SIZE } from '../entities/sun.config';
import { useSolarSystemFactory } from '../hooks/use-solar-system-factory';
import { useGameStore } from '../store';
import { scaleAsymptotic } from '../utils/difficulty';
import { type DemoPlayerPlan, planDemoPlayerRelease } from './demo-player';
import { DEMO_PLAYER_DEFAULT_SETTINGS, DEMO_PLAYER_MAX_LATE_REPLANS } from './demo-player.config';
import { calculatePlanetNextState, getPlanetOrbitState } from './solar-system-physics';
import {
  calculateNextState,
  checkOrbitCapture,
  convertVelocityToPlanetFrame,
} from './spaceship-physics';

const runtimeEnvironment =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const isFuzzEnabled = runtimeEnvironment.DEMO_FUZZ === '1';

/**
 * Outcome summary returned by a single realistic headless fuzz run
 */
interface FuzzRunResult {
  level: number;
  resetCounter: number;
  outcome: 'portal' | 'sun_crash' | 'planet_crash' | 'sun_swallowed' | 'timeout';
  lastPlanetIndex: number;
  totalPlanets: number;
  lastPlanTarget: string;
  lastPlanDiagnostics: string;
  lateReplans: number;
  steps: number;
}

/**
 * Simulates a seeded Hard level with realistic viewport visibility and async worker latency
 * @param level - level number passed to the factory and physics
 * @param resetCounter - reset counter seed passed to the factory
 * @param workerLatencyTicks - simulated fixed-physics ticks between plan request and delivery
 */
function runRealisticHeadlessLevel(
  level: number,
  resetCounter: number,
  workerLatencyTicks: number,
): FuzzRunResult {
  // ensure useSolarSystemFactory reads genuine Hard difficulty parameters instead of store default Normal
  const previousSettings = useGameStore.getState().settings;
  useGameStore.setState({
    settings: {
      ...previousSettings,
      difficultyPreset: 'hard',
      difficultyParams: DIFFICULTY_PRESETS.hard,
    },
  });
  const { result } = renderHook(() => useSolarSystemFactory(level, resetCounter));
  useGameStore.setState({ settings: previousSettings });
  const difficulty = DIFFICULTY_PRESETS.hard;
  const bodies = result.current.planets.map((body) => ({
    ...body,
    position: body.position.clone(),
    velocity: body.velocity.clone(),
  }));
  const totalPlanets = bodies.filter((body) => body.isPlanet).length;
  const firstPlanet = bodies[1];
  const startRadius = firstPlanet.atmosphereRadius * SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR;
  const initialSpeed = DIFFICULTY_INITIAL_ORBIT_SPEED.start * difficulty.initialSpeedMultiplier;
  const spaceshipPosition = new Vector3(
    firstPlanet.position.x + startRadius,
    firstPlanet.position.y,
    0,
  );
  const spaceshipVelocity = new Vector3(0, -initialSpeed, 0);
  const annihilatedPlanets = new Set<number>();
  const sunGrowthRate =
    scaleAsymptotic(
      level,
      DIFFICULTY_SUN_GROWTH.start,
      DIFFICULTY_SUN_GROWTH.limit,
      DIFFICULTY_SUN_GROWTH.halfLife,
    ) * difficulty.sunGrowthMultiplier;
  const demoSettings = {
    ...DEMO_PLAYER_DEFAULT_SETTINGS,
    enabled: true,
    skipStrategy: 'opportunistic' as const,
    flightStyle: 'stylish' as const,
    avoidFullOrbits: false,
    useComets: true,
  };

  let orbitingPlanetIndex: number | null = 1;
  let lastOrbitingPlanetIndex: number | null = 1;
  let orbitAngle: number | null = 0;
  let orbitDirection = -1;
  let capturedSpeed: number | null = initialSpeed;
  let currentOrbitRadius: number | null = startRadius;
  let entrySpeed: number | null = initialSpeed;
  let entryRadius: number | null = startRadius;
  let sunRadius = SUN_CORE_SIZE;
  let portalOrbitAngle = bodies[totalPlanets].currentAngle ?? Math.PI / 2;
  let lastPlanetIndex = 1;
  let lastPlanTarget = 'none';
  let lastPlanDiagnostics = 'none';
  let lateReplans = 0;
  let currentLateReplanStreak = 0;
  let activePlan: DemoPlayerPlan | null = null;
  let releaseAtTick = Number.POSITIVE_INFINITY;
  interface PendingPlanEntry {
    deliverAtTick: number;
    snapshotTick: number;
    sourcePlanetIndex: number;
    plan: DemoPlayerPlan;
  }

  const createPendingPlan = (currentTick: number, sourcePlanetIndex: number): PendingPlanEntry => {
    const visiblePlanetIndices = new Set<number>([sourcePlanetIndex]);
    if (sourcePlanetIndex + 1 <= totalPlanets) {
      visiblePlanetIndices.add(sourcePlanetIndex + 1);
    }
    const isPortalVisible = sourcePlanetIndex >= totalPlanets - 1;
    const computedPlan = planDemoPlayerRelease({
      spaceshipPosition,
      spaceshipVelocity,
      orbitAngle,
      orbitDirection,
      capturedSpeed,
      currentOrbitRadius,
      entrySpeed,
      entryRadius,
      sourcePlanetIndex,
      totalPlanets,
      planets: bodies,
      annihilatedPlanets,
      sunRadius,
      sunMass: bodies[0].mass,
      sunGrowthRate,
      fineSimulationStep: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      minReleaseDelay: (workerLatencyTicks + 1) * SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      visiblePlanetIndices,
      isPortalVisible,
      collectDiagnostics: true,
      level,
      difficulty,
      demoSettings,
    });
    return {
      deliverAtTick: currentTick + workerLatencyTicks,
      snapshotTick: currentTick,
      sourcePlanetIndex,
      plan: computedPlan,
    };
  };

  // match initial planning right when planet 1 begins orbiting
  let pendingPlan: PendingPlanEntry | null = createPendingPlan(0, 1);

  const maxSteps = Math.ceil(12 / SOLAR_SYSTEM_FIXED_PHYSICS_STEP);
  const portalAnchorPosition = new Vector3();
  const portalAnchorVelocity = new Vector3();
  const outwardDirection = new Vector3();
  const portalPosition = new Vector3();

  for (let currentTick = 1; currentTick <= maxSteps; currentTick++) {
    // deliver pending async worker plan once simulated latency elapses
    if (pendingPlan !== null && currentTick >= pendingPlan.deliverAtTick) {
      const arrived = pendingPlan;
      pendingPlan = null;
      if (orbitingPlanetIndex !== null && orbitingPlanetIndex === arrived.sourcePlanetIndex) {
        const plannedReleaseTick = arrived.snapshotTick + arrived.plan.releaseTickOffset + 1;
        const arrivedLate =
          !arrived.plan.holdRelease &&
          arrived.plan.targetType !== 'fallback' &&
          plannedReleaseTick <= currentTick;
        if (arrivedLate && currentLateReplanStreak < DEMO_PLAYER_MAX_LATE_REPLANS) {
          currentLateReplanStreak++;
          lateReplans++;
          pendingPlan = createPendingPlan(currentTick, orbitingPlanetIndex);
        } else {
          currentLateReplanStreak = 0;
          const deliveredPlan = arrived.plan;
          activePlan = deliveredPlan;
          lastPlanTarget =
            deliveredPlan.targetType === 'planet'
              ? `p${deliveredPlan.targetPlanetIndex}${deliveredPlan.holdRelease ? ':hold' : ''}`
              : deliveredPlan.targetType;
          const diagnostics = deliveredPlan.lastDiagnostics;
          lastPlanDiagnostics = diagnostics
            ? `orbitStates=${diagnostics.orbitStateCount}, valid=${diagnostics.coarseValidCount}, depth=${deliveredPlan.chainDepth}, delay=${Number.isFinite(deliveredPlan.releaseDelay) ? deliveredPlan.releaseDelay.toFixed(4) : 'hold'}`
            : 'none';
          releaseAtTick = deliveredPlan.holdRelease ? Number.POSITIVE_INFINITY : plannedReleaseTick;
        }
      }
    }

    // fire exact-tick release before advancing physics
    if (
      activePlan &&
      !activePlan.hasReleased &&
      !activePlan.holdRelease &&
      orbitingPlanetIndex === activePlan.sourcePlanetIndex &&
      currentTick >= releaseAtTick
    ) {
      activePlan.hasReleased = true;
      annihilatedPlanets.add(activePlan.sourcePlanetIndex);
      orbitingPlanetIndex = null;
      releaseAtTick = Number.POSITIVE_INFINITY;
    }

    const sunPosition = bodies[0].position;
    for (let bodyIndex = 1; bodyIndex < bodies.length; bodyIndex++) {
      bodies[bodyIndex].currentAngle = calculatePlanetNextState(
        bodies[bodyIndex],
        sunPosition,
        SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
        annihilatedPlanets.has(bodyIndex),
        bodies,
        annihilatedPlanets,
      );
    }

    // update portal along the outermost planet or its ghost elliptical orbit
    const lastPlanet = bodies[totalPlanets];
    if (annihilatedPlanets.has(totalPlanets)) {
      const signedOmega = SOLAR_SYSTEM_PLANET_OMEGA * (lastPlanet.orbitDirection ?? 1);
      portalOrbitAngle += SOLAR_SYSTEM_FIXED_PHYSICS_STEP * signedOmega;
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
      portalAnchorPosition.copy(lastPlanet.position);
    }
    outwardDirection.subVectors(portalAnchorPosition, sunPosition).normalize();
    portalPosition
      .copy(outwardDirection)
      .multiplyScalar(lastPlanet.atmosphereRadius + PORTALS_PORTAL_DIST_OFFSET)
      .add(portalAnchorPosition);

    // match live sun growth and portal consumption check
    const exponentialRadius = sunRadius * (1 + sunGrowthRate) ** SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
    const cappedRadius =
      sunRadius + DIFFICULTY_SUN_GROWTH.maxRadialSpeed * SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
    sunRadius = Math.min(exponentialRadius, cappedRadius);
    bodies[0].radius = sunRadius;
    bodies[0].atmosphereRadius = sunRadius;
    bodies[0].crashRadius = sunRadius;
    if (sunRadius >= portalPosition.distanceTo(sunPosition)) {
      return {
        level,
        resetCounter,
        outcome: 'sun_swallowed',
        lastPlanetIndex,
        totalPlanets,
        lastPlanTarget,
        lastPlanDiagnostics,
        lateReplans,
        steps: currentTick,
      };
    }

    const effectiveOrbitingIndex =
      orbitingPlanetIndex === null &&
      lastOrbitingPlanetIndex !== null &&
      annihilatedPlanets.has(lastOrbitingPlanetIndex)
        ? lastOrbitingPlanetIndex
        : orbitingPlanetIndex;

    const nextState = calculateNextState({
      currentPos: spaceshipPosition,
      currentVel: spaceshipVelocity,
      dt: SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      planets: bodies,
      orbitingPlanetIndex: effectiveOrbitingIndex,
      annihilatedPlanets,
      lastAnnihilatedPlanetIndex: null,
      level,
      orbitAngle,
      orbitDirection,
      capturedSpeed,
      currentOrbitRadius,
      steeringPlanetIndex: null,
      entrySpeed,
      entryRadius,
      difficulty,
    });

    orbitAngle = nextState.orbitAngle;
    orbitDirection = nextState.orbitDirection;
    capturedSpeed = nextState.capturedSpeed;
    currentOrbitRadius = nextState.currentOrbitRadius ?? null;
    entrySpeed = nextState.entrySpeed ?? null;
    entryRadius = nextState.entryRadius ?? null;
    orbitingPlanetIndex = nextState.orbitingPlanetIndex;
    lastOrbitingPlanetIndex = nextState.orbitingPlanetIndex;

    if (spaceshipPosition.distanceTo(sunPosition) < sunRadius) {
      return {
        level,
        resetCounter,
        outcome: 'sun_crash',
        lastPlanetIndex,
        totalPlanets,
        lastPlanTarget,
        lastPlanDiagnostics,
        lateReplans,
        steps: currentTick,
      };
    }
    if (nextState.crashedIntoPlanet) {
      return {
        level,
        resetCounter,
        outcome: 'planet_crash',
        lastPlanetIndex,
        totalPlanets,
        lastPlanTarget,
        lastPlanDiagnostics,
        lateReplans,
        steps: currentTick,
      };
    }
    if (spaceshipPosition.distanceTo(portalPosition) < PORTALS_PORTAL_SIZE + 2) {
      return {
        level,
        resetCounter,
        outcome: 'portal',
        lastPlanetIndex,
        totalPlanets,
        lastPlanTarget,
        lastPlanDiagnostics,
        lateReplans,
        steps: currentTick,
      };
    }

    if (orbitingPlanetIndex === null) {
      const captureIndex = checkOrbitCapture(
        spaceshipPosition,
        spaceshipVelocity,
        bodies,
        annihilatedPlanets,
      );
      if (captureIndex !== null) {
        convertVelocityToPlanetFrame(spaceshipVelocity, bodies[captureIndex].velocity);
        orbitingPlanetIndex = captureIndex;
        lastOrbitingPlanetIndex = captureIndex;
        orbitAngle = null;
        capturedSpeed = null;
        currentOrbitRadius = null;
        entrySpeed = null;
        entryRadius = null;
        const capturedBody = bodies[captureIndex];
        if (capturedBody.isComet) {
          for (let planetIndex = 1; planetIndex <= totalPlanets; planetIndex++) {
            annihilatedPlanets.add(planetIndex);
          }
        } else {
          // match store behavior: capturing a planet auto-annihilates all earlier planets
          for (let earlierIndex = 1; earlierIndex < captureIndex; earlierIndex++) {
            annihilatedPlanets.add(earlierIndex);
          }
          lastPlanetIndex = captureIndex;
          currentLateReplanStreak = 0;
          activePlan = null;
          releaseAtTick = Number.POSITIVE_INFINITY;
          pendingPlan = createPendingPlan(currentTick, captureIndex);
        }
      }
    }
  }

  return {
    level,
    resetCounter,
    outcome: 'timeout',
    lastPlanetIndex,
    totalPlanets,
    lastPlanTarget,
    lastPlanDiagnostics,
    lateReplans,
    steps: maxSteps,
  };
}

describe.skipIf(!isFuzzEnabled)('Demo Player headless fuzzer', () => {
  it('sweeps seeded Hard levels with simulated viewport visibility and async worker latency', () => {
    const maxLevel = Number(runtimeEnvironment.DEMO_FUZZ_MAX_LEVEL ?? 10);
    const seedCount = Number(runtimeEnvironment.DEMO_FUZZ_SEEDS ?? 5);
    const workerLatencyTicks = Number(runtimeEnvironment.DEMO_FUZZ_LATENCY_TICKS ?? 3);

    const results: FuzzRunResult[] = [];
    for (let level = 1; level <= maxLevel; level++) {
      for (let resetCounter = 1; resetCounter <= seedCount; resetCounter++) {
        results.push(runRealisticHeadlessLevel(level, resetCounter, workerLatencyTicks));
      }
    }

    const totalRuns = results.length;
    const totalWins = results.filter((entry) => entry.outcome === 'portal').length;
    const failures = results.filter((entry) => entry.outcome !== 'portal');

    console.info(
      `\n[DEMO_FUZZ] Overall: ${totalWins}/${totalRuns} (${((totalWins / totalRuns) * 100).toFixed(1)}%) | latency=${workerLatencyTicks} ticks`,
    );
    for (let level = 1; level <= maxLevel; level++) {
      const levelRuns = results.filter((entry) => entry.level === level);
      const levelWins = levelRuns.filter((entry) => entry.outcome === 'portal').length;
      console.info(`  Level ${level}: ${levelWins}/${levelRuns.length}`);
    }
    if (failures.length > 0) {
      console.info('[DEMO_FUZZ] Failures:');
      for (const failure of failures) {
        console.info(
          `  L${failure.level} rc=${failure.resetCounter} -> ${failure.outcome} at p${failure.lastPlanetIndex}/${failure.totalPlanets} (lastPlan=${failure.lastPlanTarget}, lateReplans=${failure.lateReplans}, ${failure.lastPlanDiagnostics})`,
        );
      }
    }

    expect(totalRuns).toBe(maxLevel * seedCount);
  }, 120_000);
});
