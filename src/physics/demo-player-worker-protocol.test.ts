import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DIFFICULTY_PRESETS } from '../difficulty.config';
import type { CelestialBodyData } from '../entities/planet';
import { createEmptyDemoPlayerPlan, planDemoPlayerRelease } from './demo-player';
import { DEMO_PLAYER_DEFAULT_SETTINGS, DEMO_PLAYER_FINE_SIM_STEP } from './demo-player.config';
import {
  applyDemoWorkerPlanResponse,
  buildDemoWorkerPlanResponse,
  type DemoWorkerPlanRequest,
  deserializeDemoPlanRequest,
  serializeCelestialBodies,
} from './demo-player-worker-protocol';

describe('demo-player-worker-protocol', () => {
  it('round-trips celestial bodies, requests, and transferable plan responses accurately', () => {
    const sun: CelestialBodyData = {
      id: 'sun',
      position: new Vector3(0, 0, 0),
      velocity: new Vector3(0, 0, 0),
      mass: 20000,
      radius: 15,
      atmosphereRadius: 15,
      crashRadius: 15,
      isSun: true,
    };
    const planetOne: CelestialBodyData = {
      id: 'p1',
      position: new Vector3(0, 90, 0),
      velocity: new Vector3(-22.5, 0, 0),
      mass: 2600,
      radius: 8,
      atmosphereRadius: 24,
      crashRadius: 8.5,
      isPlanet: true,
      currentAngle: Math.PI / 2,
      semiMajorAxis: 90,
      semiMinorAxis: 90,
      focusOffset: 0,
      orbitDirection: 1,
    };

    const request: DemoWorkerPlanRequest = {
      requestId: 7,
      isRefine: false,
      resetCounter: 2,
      sourcePlanetIndex: 1,
      totalPlanets: 1,
      level: 1,
      spaceshipPositionX: 22.08,
      spaceshipPositionY: 90,
      spaceshipPositionZ: 0,
      spaceshipVelocityX: 0,
      spaceshipVelocityY: -400,
      spaceshipVelocityZ: 0,
      orbitAngle: 0,
      orbitDirection: -1,
      capturedSpeed: 400,
      currentOrbitRadius: 22.08,
      entrySpeed: 400,
      entryRadius: 22.08,
      planets: serializeCelestialBodies([sun, planetOne]),
      annihilatedPlanets: [],
      sunRadius: 15,
      sunMass: 20000,
      sunGrowthRate: 0.02,
      fineSimulationStep: DEMO_PLAYER_FINE_SIM_STEP,
      collectDiagnostics: true,
      difficulty: DIFFICULTY_PRESETS.easy,
      demoSettings: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true },
    };

    const planParams = deserializeDemoPlanRequest(request);
    expect(planParams.planets[1].position).toBeInstanceOf(Vector3);
    expect(planParams.planets[1].position.y).toBe(90);
    expect(planParams.annihilatedPlanets).toBeInstanceOf(Set);

    const computedPlan = planDemoPlayerRelease(planParams);
    const { response, transfer } = buildDemoWorkerPlanResponse(request, computedPlan);

    expect(response.requestId).toBe(7);
    expect(response.resetCounter).toBe(2);
    expect(transfer).toHaveLength(1);
    expect(response.trajectoryBuffer.length).toBe(computedPlan.trajectoryPointCount * 3);

    const destinationPlan = createEmptyDemoPlayerPlan();
    applyDemoWorkerPlanResponse(response, destinationPlan);

    expect(destinationPlan.active).toBe(true);
    expect(destinationPlan.hasReleased).toBe(false);
    expect(destinationPlan.targetType).toBe(computedPlan.targetType);
    expect(destinationPlan.chainReachesPortal).toBe(computedPlan.chainReachesPortal);
    expect(destinationPlan.chainDepth).toBe(computedPlan.chainDepth);
    expect(destinationPlan.styleTag).toBe(computedPlan.styleTag);
    expect(destinationPlan.releaseDelay).toBe(computedPlan.releaseDelay);
    expect(destinationPlan.trajectoryPointCount).toBe(computedPlan.trajectoryPointCount);
    expect(destinationPlan.trajectoryPoints[0]).toBeCloseTo(computedPlan.trajectoryPoints[0], 4);
    expect(destinationPlan.lastDiagnostics?.coarseSampleCount).toBeGreaterThan(0);
  });
});
