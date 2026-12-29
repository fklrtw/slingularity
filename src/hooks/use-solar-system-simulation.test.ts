import type * as FiberType from '@react-three/fiber';
import { type RenderCallback, useFrame } from '@react-three/fiber';
import { renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PHYSICS_TRANSITION_FINISH_DELAY } from '../components/ui/finish-screen.config';
import { PORTALS_PORTAL_DIST_OFFSET } from '../entities/portal.config';
import type { SystemRefData } from '../entities/solar-system';
import { type GameState, useGameStore } from '../store';
import { useSolarSystemSimulation } from './use-solar-system-simulation';

// Mock @react-three/fiber
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

// Mock Store
vi.mock('../store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../store')>();
  return {
    ...actual,
    useGameStore: Object.assign(vi.fn(), {
      getState: vi.fn(),
    }),
  };
});

describe('useSolarSystemSimulation', () => {
  let frameCallback: RenderCallback;
  const mockFinishLevel = vi.fn();
  const mockGrowSun = vi.fn();
  const mockSyncSimulationTelemetry = vi.fn();
  const mockDisablePlanet = vi.fn();
  const mockDisableRings = vi.fn();
  const mockSetLastPlanetDist = vi.fn();
  const mockStartDying = vi.fn();
  const mockSetPortalPosition = vi.fn();

  const mockTriggerCollapse = vi.fn();
  const mockCompleteGameOver = vi.fn();
  const mockAddSunMass = vi.fn();
  const mockSetSunStatus = vi.fn();
  const mockDisablePortal = vi.fn();
  const mockTriggerSupernova = vi.fn();

  const baseState = {
    gameOver: false,
    levelFinished: false,
    growSun: mockGrowSun,
    syncSimulationTelemetry: mockSyncSimulationTelemetry,
    sunRadius: 10,
    sunStatus: 'normal',
    sunMass: 20000,
    annihilatedPlanets: new Set(),
    annihilatedRings: new Set(),
    resetCounter: 0,
    gameStarted: true,
    disablePlanet: mockDisablePlanet,
    disableRings: mockDisableRings,
    disablePortal: mockDisablePortal,
    triggerSupernova: mockTriggerSupernova,
    isPortalAnnihilated: false,
    isStarting: false,
    addSunMass: mockAddSunMass,
    triggerCollapse: mockTriggerCollapse,
    completeGameOver: mockCompleteGameOver,
    setSunStatus: mockSetSunStatus,
    isDying: false,
    isFinishing: false,
    setLastPlanetDist: mockSetLastPlanetDist,
    lastPlanetDist: 500,
    startDying: mockStartDying,
    finishLevel: mockFinishLevel,
    settingsMenuOpen: false,
    setPortalPosition: mockSetPortalPosition,
    portalPosition: new Vector3(),
  } as unknown as GameState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFrame).mockImplementation((cb: RenderCallback) => {
      frameCallback = cb;
      return null;
    });

    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(baseState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(baseState);
  });

  const mockScene = {
    getObjectByName: vi.fn(),
  };

  const systemRef = {
    current: {
      planets: [
        {
          isSun: true,
          position: new Vector3(),
          radius: 10,
          atmosphereRadius: 10,
          crashRadius: 10,
          velocity: new Vector3(),
        },
        {
          id: 'p1',
          position: new Vector3(100, 0, 0),
          radius: 5,
          isPlanet: true,
          semiMajorAxis: 100,
          velocity: new Vector3(),
          currentAngle: 0,
        },
      ],
      counter: 0,
      portalDist: 150,
      portalPosition: new Vector3(),
    },
  } as unknown as RefObject<SystemRefData>;

  it('should sync sun physics radius', () => {
    renderHook(() => useSolarSystemSimulation(systemRef));
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);

    const sun = systemRef.current.planets[0];
    expect(sun.radius).toBe(10);
    expect(sun.crashRadius).toBe(10);
  });

  it('should grow sun and move planets', () => {
    renderHook(() => useSolarSystemSimulation(systemRef));
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);

    expect(mockSyncSimulationTelemetry).toHaveBeenCalled();
    // Planet angle should have changed from 0
    expect(systemRef.current.planets[1].currentAngle).not.toBe(0);
  });

  it('flushes accumulated telemetry once SOLAR_SYSTEM_TELEMETRY_STORE_SYNC_INTERVAL_SECONDS elapses', () => {
    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(1000);
    renderHook(() => useSolarSystemSimulation(systemRef));

    // initial frame flushes because lastTelemetryStoreSyncTimeRef starts at -Infinity
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);
    expect(mockSyncSimulationTelemetry).toHaveBeenCalledTimes(1);

    // advancing less than 1/15 s (~66.7 ms) should not trigger another flush
    nowSpy.mockReturnValue(1030);
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);
    expect(mockSyncSimulationTelemetry).toHaveBeenCalledTimes(1);

    // advancing past the sync interval must flush accumulated values
    nowSpy.mockReturnValue(1080);
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);
    expect(mockSyncSimulationTelemetry).toHaveBeenCalledTimes(2);
    nowSpy.mockRestore();
  });

  it('should trigger triggerSupernova if sun exceeds lastPlanetDist', () => {
    const bigSunState = { ...baseState, sunRadius: 600, lastPlanetDist: 500 };
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(bigSunState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(bigSunState);

    renderHook(() => useSolarSystemSimulation(systemRef));
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);

    expect(mockTriggerSupernova).toHaveBeenCalled();
  });

  it('should call disablePortal if sun exceeds portalDist', () => {
    const bigSunState = {
      ...baseState,
      sunRadius: 200,
      isPortalAnnihilated: false,
      isStarting: false,
    };
    // systemRef.current.portalDist is 150
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(bigSunState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(bigSunState);

    renderHook(() => useSolarSystemSimulation(systemRef));
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);

    expect(mockDisablePortal).toHaveBeenCalled();
  });

  it('should handle level completion transition delay', () => {
    const finishingState = { ...baseState, isFinishing: true };
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(finishingState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(finishingState);

    renderHook(() => useSolarSystemSimulation(systemRef));

    // Simulate frames up to delay
    frameCallback(
      { scene: mockScene } as unknown as FiberType.RootState,
      PHYSICS_TRANSITION_FINISH_DELAY * 0.5,
    );
    expect(mockFinishLevel).not.toHaveBeenCalled();

    frameCallback(
      { scene: mockScene } as unknown as FiberType.RootState,
      PHYSICS_TRANSITION_FINISH_DELAY * 0.6 + 0.5,
    );
    expect(mockFinishLevel).toHaveBeenCalled();
  });

  it('should update portal position based on outermost planet', () => {
    renderHook(() => useSolarSystemSimulation(systemRef));
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);

    const lastPlanet = systemRef.current.planets[1];
    const sunPosition = systemRef.current.planets[0].position;
    const expectedOffset = (lastPlanet.atmosphereRadius || 0) + PORTALS_PORTAL_DIST_OFFSET;
    const portalDistanceToPlanet = systemRef.current.portalPosition.distanceTo(lastPlanet.position);
    const portalDistanceToSun = systemRef.current.portalPosition.distanceTo(sunPosition);

    // portal stays at a fixed offset outside the planet's Atmosphere edge
    expect(portalDistanceToPlanet).toBeCloseTo(expectedOffset, 4);
    expect(systemRef.current.portalDist).toBeCloseTo(portalDistanceToSun, 4);
    expect(mockSetPortalPosition).toHaveBeenCalled();
  });

  it('should keep portal outside last planet Atmosphere at aphelion and perihelion', () => {
    const atmosphereRadius = 35;
    const expectedOffset = atmosphereRadius + PORTALS_PORTAL_DIST_OFFSET;
    const ellipticalSystemRef = {
      current: {
        planets: [
          {
            isSun: true,
            position: new Vector3(0, 0, 0),
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            velocity: new Vector3(),
          },
          {
            id: 'p1',
            position: new Vector3(375, 0, 0),
            radius: 8,
            atmosphereRadius,
            isPlanet: true,
            semiMajorAxis: 500,
            semiMinorAxis: 484,
            focusOffset: 125,
            velocity: new Vector3(),
            currentAngle: 0,
          },
        ],
        counter: 0,
        portalDist: 560,
        portalPosition: new Vector3(),
      },
    } as unknown as RefObject<SystemRefData>;

    const { rerender } = renderHook(() => useSolarSystemSimulation(ellipticalSystemRef));

    // perihelion (closest approach to sun)
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);
    const planet = ellipticalSystemRef.current.planets[1];
    const sunPosition = ellipticalSystemRef.current.planets[0].position;
    expect(ellipticalSystemRef.current.portalPosition.distanceTo(planet.position)).toBeCloseTo(
      expectedOffset,
      4,
    );
    expect(ellipticalSystemRef.current.portalPosition.distanceTo(sunPosition)).toBeCloseTo(
      planet.position.distanceTo(sunPosition) + expectedOffset,
      4,
    );
    expect(ellipticalSystemRef.current.portalDist).toBeCloseTo(
      ellipticalSystemRef.current.portalPosition.distanceTo(sunPosition),
      4,
    );

    // aphelion (farthest point from sun where focusOffset > PORTALS_PORTAL_DIST_OFFSET)
    planet.currentAngle = Math.PI;
    rerender();
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);
    expect(ellipticalSystemRef.current.portalPosition.distanceTo(planet.position)).toBeCloseTo(
      expectedOffset,
      4,
    );
    expect(ellipticalSystemRef.current.portalPosition.distanceTo(sunPosition)).toBeCloseTo(
      planet.position.distanceTo(sunPosition) + expectedOffset,
      4,
    );
    expect(ellipticalSystemRef.current.portalDist).toBeCloseTo(
      ellipticalSystemRef.current.portalPosition.distanceTo(sunPosition),
      4,
    );
  });

  it('should keep portal moving along ghost orbit when the last planet is Annihilated', () => {
    const frozenPlanetPosition = new Vector3(200, 150, 0);
    const atmosphereRadius = 25;
    const expectedOffset = atmosphereRadius + PORTALS_PORTAL_DIST_OFFSET;
    const annihilatedSystemRef = {
      current: {
        planets: [
          {
            isSun: true,
            position: new Vector3(0, 0, 0),
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            velocity: new Vector3(),
          },
          {
            id: 'p1',
            position: frozenPlanetPosition.clone(),
            radius: 6,
            atmosphereRadius,
            isPlanet: true,
            semiMajorAxis: 250,
            semiMinorAxis: 240,
            focusOffset: 50,
            velocity: new Vector3(),
            currentAngle: 0.5,
          },
        ],
        counter: 0,
        portalDist: 335,
        portalPosition: new Vector3(),
      },
    } as unknown as RefObject<SystemRefData>;

    const annihilatedState = {
      ...baseState,
      annihilatedPlanets: new Set([1]),
    };
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(annihilatedState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(annihilatedState);

    renderHook(() => useSolarSystemSimulation(annihilatedSystemRef));
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);
    const firstPortalPosition = annihilatedSystemRef.current.portalPosition.clone();

    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.016);
    const secondPortalPosition = annihilatedSystemRef.current.portalPosition;
    const sunPosition = annihilatedSystemRef.current.planets[0].position;

    // planet itself stays frozen for its Annihilation animation
    expect(annihilatedSystemRef.current.planets[1].position.distanceTo(frozenPlanetPosition)).toBe(
      0,
    );
    // portal continues advancing along the ghost elliptical orbit
    expect(secondPortalPosition.distanceTo(firstPortalPosition)).toBeGreaterThan(0);
    // live portalDist stays synced to actual distance from the sun
    expect(annihilatedSystemRef.current.portalDist).toBeCloseTo(
      secondPortalPosition.distanceTo(sunPosition),
      4,
    );
    // portal stays beyond the Atmosphere edge along its advancing orbit
    expect(secondPortalPosition.distanceTo(sunPosition)).toBeGreaterThan(expectedOffset);
  });

  it('should trigger sun consumption based on live portalDist at perihelion', () => {
    const atmosphereRadius = 20;
    const perihelionSystemRef = {
      current: {
        planets: [
          {
            isSun: true,
            position: new Vector3(0, 0, 0),
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            velocity: new Vector3(),
          },
          {
            id: 'p1',
            position: new Vector3(200, 0, 0),
            radius: 6,
            atmosphereRadius,
            isPlanet: true,
            semiMajorAxis: 300,
            semiMinorAxis: 282,
            focusOffset: 100,
            velocity: new Vector3(),
            currentAngle: 0,
          },
        ],
        counter: 0,
        // stale initial distance larger than sunRadius
        portalDist: 400,
        portalPosition: new Vector3(),
      },
    } as unknown as RefObject<SystemRefData>;

    // live perihelion portalDist is ~200 + 20 + 60 = 280, smaller than sunRadius 300
    const perihelionSunState = {
      ...baseState,
      sunRadius: 300,
      lastPlanetDist: 400,
      isPortalAnnihilated: false,
      isStarting: false,
    };
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(perihelionSunState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(perihelionSunState);

    renderHook(() => useSolarSystemSimulation(perihelionSystemRef));
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);

    expect(mockDisablePortal).toHaveBeenCalled();
    expect(mockTriggerSupernova).toHaveBeenCalled();
  });

  it('should throttle setPortalPosition store writes while updating systemRef every frame', () => {
    const throttledSystemRef = {
      current: {
        planets: [
          {
            isSun: true,
            position: new Vector3(0, 0, 0),
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            velocity: new Vector3(),
          },
          {
            id: 'p1',
            position: new Vector3(200, 0, 0),
            radius: 6,
            atmosphereRadius: 20,
            isPlanet: true,
            semiMajorAxis: 200,
            semiMinorAxis: 200,
            focusOffset: 0,
            velocity: new Vector3(),
            currentAngle: 0,
          },
        ],
        counter: 0,
        portalDist: 280,
        portalPosition: new Vector3(),
      },
    } as unknown as RefObject<SystemRefData>;

    const initializedState = {
      ...baseState,
      isPortalInitialized: true,
    };
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(initializedState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(initializedState);

    renderHook(() => useSolarSystemSimulation(throttledSystemRef));

    vi.spyOn(performance, 'now').mockReturnValue(1000);
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);
    expect(mockSetPortalPosition).toHaveBeenCalledTimes(1);

    // 16 ms later (inside 15 Hz throttle window) -> store write is skipped
    vi.spyOn(performance, 'now').mockReturnValue(1016);
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);
    expect(mockSetPortalPosition).toHaveBeenCalledTimes(1);

    // 32 ms later (still inside 15 Hz throttle window) -> store write is skipped
    vi.spyOn(performance, 'now').mockReturnValue(1032);
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);
    expect(mockSetPortalPosition).toHaveBeenCalledTimes(1);

    // 80 ms later (past 15 Hz throttle window) -> store write fires again
    vi.spyOn(performance, 'now').mockReturnValue(1080);
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);
    expect(mockSetPortalPosition).toHaveBeenCalledTimes(2);
  });

  it('resolves Comet-Planet collisions in lockstep with mass-weighted velocity exchange', () => {
    const collisionSystemRef = {
      current: {
        planets: [
          {
            isSun: true,
            position: new Vector3(0, 0, 0),
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            mass: 20000,
            velocity: new Vector3(0, 0, 0),
          },
          {
            id: 'p1',
            position: new Vector3(100, 0, 0),
            radius: 10,
            atmosphereRadius: 20,
            crashRadius: 10.5,
            mass: 2200,
            isPlanet: true,
            semiMajorAxis: 100,
            semiMinorAxis: 100,
            focusOffset: 0,
            velocity: new Vector3(0, 25, 0),
            currentAngle: 0,
          },
          {
            id: 'c1',
            position: new Vector3(105, 0, 0),
            radius: 5,
            atmosphereRadius: 10,
            crashRadius: 5.5,
            mass: 440,
            isComet: true,
            isPlanet: false,
            velocity: new Vector3(-200, 0, 0),
            currentAngle: 0,
          },
        ],
        counter: 0,
        portalDist: 250,
        portalPosition: new Vector3(),
      },
    } as unknown as RefObject<SystemRefData>;

    renderHook(() => useSolarSystemSimulation(collisionSystemRef));

    // single rendered frame must detect and resolve the collision immediately without a 0.5 s delay
    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.017);

    expect(mockDisablePlanet).toHaveBeenCalledWith(1);
    expect(mockDisablePlanet).toHaveBeenCalledWith(2);
    // lighter comet velocity should shift substantially toward the heavier planet
    expect(collisionSystemRef.current.planets[2].velocity.x).toBeGreaterThan(-200);
    expect(collisionSystemRef.current.planets[2].impactDebrisSpeedScale).toBeDefined();
    // Comet–Planet collision must spawn persistent orbiting debris chunks
    expect(collisionSystemRef.current.orbitalDebris).toBeDefined();
    expect(collisionSystemRef.current.orbitalDebris?.activeCount).toBeGreaterThanOrEqual(4);
  });

  it('advances orbiting debris chunks even without remaining Comets and adds Sun mass on consumption', () => {
    const debrisSystemRef = {
      current: {
        planets: [
          {
            isSun: true,
            position: new Vector3(0, 0, 0),
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            mass: 20000,
            velocity: new Vector3(0, 0, 0),
          },
          {
            id: 'p1',
            position: new Vector3(180, 0, 0),
            radius: 10,
            atmosphereRadius: 20,
            crashRadius: 10.5,
            mass: 2200,
            isPlanet: true,
            semiMajorAxis: 180,
            semiMinorAxis: 180,
            focusOffset: 0,
            velocity: new Vector3(0, 25, 0),
            currentAngle: 0,
          },
        ],
        counter: 0,
        portalDist: 300,
        portalPosition: new Vector3(),
      },
    } as unknown as RefObject<SystemRefData>;

    renderHook(() => useSolarSystemSimulation(debrisSystemRef));

    // seed one Sun-bound chunk and one orbiting chunk into the freshly initialized pool
    const pool = debrisSystemRef.current.orbitalDebris;
    expect(pool).toBeDefined();
    if (!pool) {
      return;
    }
    pool.activeCount = 2;
    pool.positions[0] = 100;
    pool.positions[1] = 0;
    pool.previousPositions[0] = 100;
    pool.previousPositions[1] = 0;
    pool.velocities[0] = 0;
    pool.velocities[1] = 280;
    pool.masses[0] = 120;
    pool.radii[0] = 2;

    pool.positions[2] = 11;
    pool.positions[3] = 0;
    pool.previousPositions[2] = 11;
    pool.previousPositions[3] = 0;
    pool.velocities[2] = -300;
    pool.velocities[3] = 0;
    pool.masses[1] = 180;
    pool.radii[1] = 2;

    frameCallback({ scene: mockScene } as unknown as FiberType.RootState, 0.02);

    expect(mockAddSunMass).toHaveBeenCalledWith(180);
    expect(pool.activeCount).toBe(1);
    expect(pool.positions[1]).toBeGreaterThan(0);
  });
});
