import { Vector3 } from 'three';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HighFrequencyTelemetry, SystemRefData } from '../entities/solar-system';
import { SOLAR_SYSTEM_FIXED_PHYSICS_STEP } from '../entities/solar-system.config';
import { computeNextSunRadius, useGameStore } from '../store';
import { TEXT_REASON_PLANET_CRASH } from '../text.config';
import { flushHighFrequencyTelemetry } from './telemetry-sync';

/**
 * Builds a minimal SystemRefData containing a fresh HighFrequencyTelemetry holder
 * @param initialSunRadius - starting sun radius to seed into the holder
 */
function createSystemDataWithTelemetry(initialSunRadius: number): SystemRefData {
  const telemetry: HighFrequencyTelemetry = {
    sunRadius: initialSunRadius,
    hasPendingSunUpdate: false,
    reachedSupernovaBoundary: false,
    reachedCollapseTarget: false,
    velocity: 0,
    distToSun: 0,
    pendingDistanceDelta: 0,
    pendingTelemetryDt: 0,
    hasPendingTelemetry: false,
  };
  return {
    planets: [],
    portalDist: 1000,
    portalPosition: new Vector3(1000, 0, 0),
    shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
    counter: 0,
    isFixedTimestepDriven: true,
    highFrequencyTelemetry: telemetry,
  };
}

/**
 * Accumulates fixed-timestep ticks into the non-reactive holder without flushing
 * @param systemData - system reference whose telemetry holder receives the accumulated ticks
 * @param tickCount - number of physics ticks to simulate
 * @param speed - constant Spaceship world speed
 * @param distToSun - constant distance from Spaceship to sun center
 */
function accumulateTicks(
  systemData: SystemRefData,
  tickCount: number,
  speed: number,
  distToSun: number,
): void {
  const telemetry = systemData.highFrequencyTelemetry;
  if (!telemetry) {
    return;
  }
  const storeState = useGameStore.getState();
  for (let tickIndex = 0; tickIndex < tickCount; tickIndex++) {
    const nextSun = computeNextSunRadius(
      telemetry.sunRadius,
      storeState.sunGrowthRate,
      storeState.sunStatus,
      storeState.sunSupernovaRadius,
      SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
    );
    telemetry.sunRadius = nextSun.radius;
    telemetry.hasPendingSunUpdate = true;
    if (nextSun.reachedSupernovaBoundary) {
      telemetry.reachedSupernovaBoundary = true;
    }
    if (nextSun.reachedCollapseTarget) {
      telemetry.reachedCollapseTarget = true;
    }
    telemetry.velocity = speed;
    telemetry.distToSun = distToSun;
    telemetry.pendingDistanceDelta += speed * SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
    telemetry.pendingTelemetryDt += SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
    telemetry.hasPendingTelemetry = true;
  }
}

/**
 * Applies the same fixed-timestep ticks directly to the store one tick at a time
 * @param tickCount - number of physics ticks to apply
 * @param speed - constant Spaceship world speed
 * @param distToSun - constant distance from Spaceship to sun center
 */
function applyPerTickBaseline(tickCount: number, speed: number, distToSun: number): void {
  const distancePerTick = speed * SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
  for (let tickIndex = 0; tickIndex < tickCount; tickIndex++) {
    useGameStore.getState().growSun(SOLAR_SYSTEM_FIXED_PHYSICS_STEP);
    useGameStore
      .getState()
      .updateSpaceshipTelemetry(speed, distToSun, distancePerTick, SOLAR_SYSTEM_FIXED_PHYSICS_STEP);
  }
}

/**
 * Resets the store into an active gameplay state for parity tests
 * @param orbitingPlanetIndex - starting orbiting planet index (null for free flight)
 */
function resetActiveGameState(orbitingPlanetIndex: number | null): void {
  useGameStore.getState().setIsDebug(false);
  useGameStore.getState().setDifficultyPreset('normal');
  useGameStore.getState().resetGame(false);
  useGameStore.getState().finishLoadingLevel();
  useGameStore.getState().finishStarting();
  useGameStore.getState().startGame();
  useGameStore.setState({
    orbitingPlanetIndex,
    lastPlanetIndex: 1,
    totalPlanets: 4,
    travelDistanceSinceOrbit: 0,
    sunSupernovaRadius: 10000,
    portalPosition: new Vector3(1000, 0, 0),
    isPortalInitialized: true,
  });
}

describe('flushHighFrequencyTelemetry event-boundary parity', () => {
  beforeEach(() => {
    resetActiveGameState(null);
  });

  it('matches per-tick scoring on orbit capture', () => {
    const tickCount = 12;
    const speed = 400;
    const distToSun = 200;
    const capturePosition = new Vector3(250, 0, 0);

    // baseline: per-tick updates before capture
    resetActiveGameState(null);
    applyPerTickBaseline(tickCount, speed, distToSun);
    useGameStore.getState().setOrbitingPlanet(2, capturePosition);
    const baselineState = useGameStore.getState();
    const baselineScore = baselineState.score.toNumber();
    const baselineDistance = baselineState.distanceTraveled;
    const baselineTravelSinceOrbit = baselineState.travelDistanceSinceOrbit;
    const baselineSunRadius = baselineState.sunRadius;

    // batched: accumulate ticks, flush right before capture
    resetActiveGameState(null);
    const systemData = createSystemDataWithTelemetry(useGameStore.getState().sunRadius);
    accumulateTicks(systemData, tickCount, speed, distToSun);
    flushHighFrequencyTelemetry(systemData, useGameStore.getState());
    useGameStore.getState().setOrbitingPlanet(2, capturePosition);
    const batchedState = useGameStore.getState();

    expect(batchedState.sunRadius).toBe(baselineSunRadius);
    expect(batchedState.score.toNumber()).toBeCloseTo(baselineScore, 6);
    expect(batchedState.distanceTraveled).toBeCloseTo(baselineDistance, 8);
    expect(batchedState.travelDistanceSinceOrbit).toBe(baselineTravelSinceOrbit);
  });

  it('flushes orbiting-phase distance before orbit exit so it never leaks into travelDistanceSinceOrbit', () => {
    const tickCount = 8;
    const speed = 220;
    const distToSun = 150;

    resetActiveGameState(1);
    const systemData = createSystemDataWithTelemetry(useGameStore.getState().sunRadius);
    accumulateTicks(systemData, tickCount, speed, distToSun);
    flushHighFrequencyTelemetry(systemData, useGameStore.getState());
    useGameStore.getState().setOrbitingPlanet(null);

    const stateAfterExit = useGameStore.getState();
    expect(stateAfterExit.orbitingPlanetIndex).toBeNull();
    expect(stateAfterExit.travelDistanceSinceOrbit).toBe(0);
    expect(stateAfterExit.distanceTraveled).toBeCloseTo(
      tickCount * speed * SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      8,
    );
  });

  it('matches per-tick scoring on portal reach and level finish', () => {
    const tickCount = 15;
    const speed = 500;
    const distToSun = 950;

    // baseline
    resetActiveGameState(null);
    applyPerTickBaseline(tickCount, speed, distToSun);
    useGameStore.getState().startFinishing();
    useGameStore.getState().finishLevel();
    const baselineScore = useGameStore.getState().score.toNumber();
    const baselineAtFinish = useGameStore.getState().highScores.atLevelFinish;

    // batched
    resetActiveGameState(null);
    const systemData = createSystemDataWithTelemetry(useGameStore.getState().sunRadius);
    accumulateTicks(systemData, tickCount, speed, distToSun);
    flushHighFrequencyTelemetry(systemData, useGameStore.getState());
    useGameStore.getState().startFinishing();
    useGameStore.getState().finishLevel();
    const batchedState = useGameStore.getState();

    expect(batchedState.score.toNumber()).toBeCloseTo(baselineScore, 6);
    expect(batchedState.highScores.atLevelFinish).toBe(baselineAtFinish);
  });

  it('matches per-tick scoring and prevents duplicate triggers on crash and game over', () => {
    const tickCount = 10;
    const speed = 350;
    const distToSun = 180;

    // baseline
    resetActiveGameState(null);
    applyPerTickBaseline(tickCount, speed, distToSun);
    useGameStore.getState().startDying(TEXT_REASON_PLANET_CRASH);
    useGameStore.getState().triggerGameOver(TEXT_REASON_PLANET_CRASH);
    const baselineScore = useGameStore.getState().score.toNumber();
    const baselineDistance = useGameStore.getState().distanceTraveled;

    // batched
    resetActiveGameState(null);
    const systemData = createSystemDataWithTelemetry(useGameStore.getState().sunRadius);
    accumulateTicks(systemData, tickCount, speed, distToSun);
    flushHighFrequencyTelemetry(systemData, useGameStore.getState());
    useGameStore.getState().startDying(TEXT_REASON_PLANET_CRASH);
    useGameStore.getState().triggerGameOver(TEXT_REASON_PLANET_CRASH);
    const batchedState = useGameStore.getState();

    expect(batchedState.score.toNumber()).toBeCloseTo(baselineScore, 6);
    expect(batchedState.distanceTraveled).toBeCloseTo(baselineDistance, 8);
    expect(batchedState.gameOver).toBe(true);
    expect(batchedState.gameOverReason).toBe(TEXT_REASON_PLANET_CRASH);

    // flushing again after no new ticks must be a safe no-op
    flushHighFrequencyTelemetry(systemData, useGameStore.getState());
    expect(useGameStore.getState().score.toNumber()).toBeCloseTo(baselineScore, 6);
  });

  it('matches per-tick state on portal consumption and supernova', () => {
    const tickCount = 6;
    const speed = 280;
    const distToSun = 400;

    // baseline
    resetActiveGameState(null);
    applyPerTickBaseline(tickCount, speed, distToSun);
    useGameStore.getState().disablePortal();
    useGameStore.getState().triggerSupernova('The sun consumed the system');
    const baselineScore = useGameStore.getState().score.toNumber();
    const baselineSunRadius = useGameStore.getState().sunRadius;

    // batched
    resetActiveGameState(null);
    const systemData = createSystemDataWithTelemetry(useGameStore.getState().sunRadius);
    accumulateTicks(systemData, tickCount, speed, distToSun);
    flushHighFrequencyTelemetry(systemData, useGameStore.getState());
    useGameStore.getState().disablePortal();
    useGameStore.getState().triggerSupernova('The sun consumed the system');
    const batchedState = useGameStore.getState();

    expect(batchedState.sunRadius).toBe(baselineSunRadius);
    expect(batchedState.score.toNumber()).toBeCloseTo(baselineScore, 6);
    expect(batchedState.isPortalAnnihilated).toBe(true);
    expect(batchedState.sunStatus).toBe('supernova_expanding');
  });

  it('never overwrites telemetry.sunRadius with a stale store value after flushing', () => {
    resetActiveGameState(null);
    const systemData = createSystemDataWithTelemetry(42.5);
    const telemetry = systemData.highFrequencyTelemetry;
    if (!telemetry) {
      throw new Error('Expected telemetry holder to be initialized');
    }
    telemetry.hasPendingSunUpdate = true;

    // pass a mock store action that intentionally does not update store.sunRadius
    const mockStoreState = { syncSimulationTelemetry: () => {} };
    flushHighFrequencyTelemetry(systemData, mockStoreState);

    expect(telemetry.sunRadius).toBe(42.5);
    expect(telemetry.hasPendingSunUpdate).toBe(false);
  });
});
