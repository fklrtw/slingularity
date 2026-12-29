import { useFrame } from '@react-three/fiber';
import { renderHook } from '@testing-library/react';
import { Vector3 } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemRefData } from '../entities/solar-system';
import {
  DEMO_PLAYER_AUTO_ADVANCE_DELAY_MS,
  DEMO_PLAYER_AUTO_RESTART_DELAY_MS,
  DEMO_PLAYER_DEFAULT_SETTINGS,
} from '../physics/demo-player.config';
import type { DemoWorkerPlanResponse } from '../physics/demo-player-worker-protocol';
import { useGameStore } from '../store';
import { useDemoPlayer } from './use-demo-player';

vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

/**
 * Creates minimal refs required to mount useDemoPlayer in unit tests
 */
function createMockProps() {
  const systemRef = {
    current: {
      planets: [],
      portalDist: 100,
      portalPosition: new Vector3(0, 100, 0),
      shipParams: { pos: new Vector3(), vel: new Vector3(), dir: -1 },
      counter: 0,
    } as SystemRefData,
  };

  return {
    positionRef: { current: new Vector3() },
    velocityRef: { current: new Vector3() },
    orbitAngleRef: { current: null },
    orbitDirectionRef: { current: -1 },
    capturedSpeedRef: { current: null },
    currentOrbitRadiusRef: { current: null },
    entrySpeedRef: { current: null },
    entryRadiusRef: { current: null },
    systemRef,
    resetCounter: 0,
  };
}

describe('useDemoPlayer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useGameStore.setState({
      level: 1,
      levelFinished: false,
      gameOver: false,
      gameStarted: true,
      settings: {
        ...useGameStore.getState().settings,
        demoPlayer: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, autoAdvance: true },
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('auto-advances to the next level after victory when enabled', () => {
    const startNextLevelSpy = vi.spyOn(useGameStore.getState(), 'startNextLevel');
    useGameStore.setState({ startNextLevel: startNextLevelSpy, levelFinished: true });

    renderHook(() => useDemoPlayer(createMockProps()));

    expect(startNextLevelSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEMO_PLAYER_AUTO_ADVANCE_DELAY_MS);
    expect(startNextLevelSpy).toHaveBeenCalledTimes(1);
  });

  it('auto-restarts after game over when enabled', () => {
    const resetGameSpy = vi.spyOn(useGameStore.getState(), 'resetGame');
    useGameStore.setState({ resetGame: resetGameSpy, gameOver: true });

    renderHook(() => useDemoPlayer(createMockProps()));

    expect(resetGameSpy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEMO_PLAYER_AUTO_RESTART_DELAY_MS);
    expect(resetGameSpy).toHaveBeenCalledWith(false);
  });

  it('clears pending auto-advance timers when unmounted', () => {
    const startNextLevelSpy = vi.spyOn(useGameStore.getState(), 'startNextLevel');
    useGameStore.setState({ startNextLevel: startNextLevelSpy, levelFinished: true });

    const { unmount } = renderHook(() => useDemoPlayer(createMockProps()));
    unmount();

    vi.advanceTimersByTime(DEMO_PLAYER_AUTO_ADVANCE_DELAY_MS * 2);
    expect(startNextLevelSpy).not.toHaveBeenCalled();
  });

  it('does not allow pre-release refine to downgrade a portal-reaching chain', () => {
    const workerHolder: {
      instance: {
        onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null;
        postMessage: ReturnType<typeof vi.fn>;
        terminate: ReturnType<typeof vi.fn>;
      } | null;
    } = { instance: null };

    class MockWorker {
      onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workerHolder.instance = this;
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    useGameStore.setState({
      isStarting: false,
      isLoadingLevel: false,
      isFinishing: false,
      isDying: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      totalPlanets: 2,
      annihilatedPlanets: new Set(),
      orbitingPlanetIndex: 1,
      settings: {
        ...useGameStore.getState().settings,
        demoPlayer: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, autoAdvance: true },
      },
    });

    const props = createMockProps();
    props.systemRef.current.planets = [
      {
        id: 'sun',
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(0, 0, 0),
        mass: 20000,
        radius: 15,
        atmosphereRadius: 15,
        crashRadius: 15,
        isSun: true,
      },
      {
        id: 'p1',
        position: new Vector3(0, 120, 0),
        velocity: new Vector3(-30, 0, 0),
        mass: 2600,
        radius: 6,
        atmosphereRadius: 30,
        crashRadius: 6.5,
        isPlanet: true,
      },
      {
        id: 'p2',
        position: new Vector3(0, 220, 0),
        velocity: new Vector3(-55, 0, 0),
        mass: 3000,
        radius: 5,
        atmosphereRadius: 30,
        crashRadius: 5.5,
        isPlanet: true,
      },
    ];
    props.positionRef.current.set(25, 120, 0);
    props.velocityRef.current.set(0, -400, 0);

    const frameCallbacks: Array<(state: unknown, delta: number) => void> = [];
    vi.mocked(useFrame).mockImplementation((callback) => {
      frameCallbacks.push(callback as (state: unknown, delta: number) => void);
      return null;
    });

    renderHook(() => useDemoPlayer(props));
    const activeWorker = workerHolder.instance;
    expect(activeWorker).not.toBeNull();
    expect(frameCallbacks.length).toBeGreaterThan(0);

    const mockCamera = {
      matrixWorldInverse: { elements: [] },
      projectionMatrix: { elements: [] },
    };
    const frameState = { camera: mockCamera };

    // frame 1 posts the initial plan request
    frameCallbacks[0](frameState, 0.016);
    expect(activeWorker?.postMessage).toHaveBeenCalledTimes(1);
    const initialRequest = activeWorker?.postMessage.mock.calls[0][0];

    // worker returns a full portal-reaching chain of depth 2
    activeWorker?.onmessage?.({
      data: {
        requestId: initialRequest.requestId,
        isRefine: false,
        resetCounter: 0,
        sourcePlanetIndex: 1,
        targetType: 'planet',
        targetPlanetIndex: 2,
        skippedPlanetCount: 0,
        usedCometSlingshot: false,
        chainReachesPortal: true,
        chainDepth: 2,
        styleTag: 'orbital_wave',
        holdRelease: false,
        releaseDelay: 0.1,
        releasePositionX: -20,
        releasePositionY: 120,
        releaseVelocityX: 0,
        releaseVelocityY: 400,
        targetPositionX: 0,
        targetPositionY: 220,
        trajectoryPointCount: 0,
        trajectoryBuffer: new Float32Array(0),
      },
    } as MessageEvent<DemoWorkerPlanResponse>);

    // advance enough physics ticks (26 * 0.0016 = 0.0416s) to enter the 0.06s refine window
    for (let tickIndex = 0; tickIndex < 26; tickIndex++) {
      frameCallbacks[0](frameState, 0.016);
    }
    expect(activeWorker?.postMessage).toHaveBeenCalledTimes(2);
    const refineRequest = activeWorker?.postMessage.mock.calls[1][0];
    expect(refineRequest.isRefine).toBe(true);

    // worker returns a shallower non-portal refine result; it must be rejected
    activeWorker?.onmessage?.({
      data: {
        requestId: refineRequest.requestId,
        isRefine: true,
        resetCounter: 0,
        sourcePlanetIndex: 1,
        targetType: 'planet',
        targetPlanetIndex: 2,
        skippedPlanetCount: 0,
        usedCometSlingshot: false,
        chainReachesPortal: false,
        chainDepth: 1,
        styleTag: 'direct',
        holdRelease: false,
        releaseDelay: 0.02,
        releasePositionX: -10,
        releasePositionY: 120,
        releaseVelocityX: 0,
        releaseVelocityY: 400,
        targetPositionX: 0,
        targetPositionY: 220,
        trajectoryPointCount: 0,
        trajectoryBuffer: new Float32Array(0),
      },
    } as MessageEvent<DemoWorkerPlanResponse>);

    const activePlan = props.systemRef.current.demoPlan;
    expect(activePlan?.chainReachesPortal).toBe(true);
    expect(activePlan?.chainDepth).toBe(2);
    expect(activePlan?.styleTag).toBe('orbital_wave');
    expect(activePlan?.releaseDelay).toBe(0.1);
  });

  it('adopts a valid pre-release refine update when the active chain is incomplete', () => {
    const workerHolder: {
      instance: {
        onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null;
        postMessage: ReturnType<typeof vi.fn>;
        terminate: ReturnType<typeof vi.fn>;
      } | null;
    } = { instance: null };

    class MockWorker {
      onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workerHolder.instance = this;
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    useGameStore.setState({
      isStarting: false,
      isLoadingLevel: false,
      isFinishing: false,
      isDying: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      totalPlanets: 3,
      annihilatedPlanets: new Set(),
      orbitingPlanetIndex: 1,
      settings: {
        ...useGameStore.getState().settings,
        demoPlayer: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, autoAdvance: true },
      },
    });

    const props = createMockProps();
    props.systemRef.current.planets = [
      {
        id: 'sun',
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(0, 0, 0),
        mass: 20000,
        radius: 15,
        atmosphereRadius: 15,
        crashRadius: 15,
        isSun: true,
      },
      {
        id: 'p1',
        position: new Vector3(0, 120, 0),
        velocity: new Vector3(-30, 0, 0),
        mass: 2600,
        radius: 6,
        atmosphereRadius: 30,
        crashRadius: 6.5,
        isPlanet: true,
      },
      {
        id: 'p2',
        position: new Vector3(0, 220, 0),
        velocity: new Vector3(-55, 0, 0),
        mass: 3000,
        radius: 5,
        atmosphereRadius: 30,
        crashRadius: 5.5,
        isPlanet: true,
      },
    ];
    props.positionRef.current.set(25, 120, 0);
    props.velocityRef.current.set(0, -400, 0);

    const frameCallbacks: Array<(state: unknown, delta: number) => void> = [];
    vi.mocked(useFrame).mockImplementation((callback) => {
      frameCallbacks.push(callback as (state: unknown, delta: number) => void);
      return null;
    });

    renderHook(() => useDemoPlayer(props));
    const activeWorker = workerHolder.instance;
    const frameState = {
      camera: {
        matrixWorldInverse: { elements: [] },
        projectionMatrix: { elements: [] },
      },
    };

    frameCallbacks[0](frameState, 0.016);
    const initialRequest = activeWorker?.postMessage.mock.calls[0][0];

    // initial plan is incomplete (chainReachesPortal: false, chainDepth: 3)
    activeWorker?.onmessage?.({
      data: {
        requestId: initialRequest.requestId,
        isRefine: false,
        resetCounter: 0,
        sourcePlanetIndex: 1,
        targetType: 'planet',
        targetPlanetIndex: 2,
        skippedPlanetCount: 0,
        usedCometSlingshot: false,
        chainReachesPortal: false,
        chainDepth: 3,
        styleTag: 'orbital_wave',
        holdRelease: false,
        releaseDelay: 0.1,
        releasePositionX: -20,
        releasePositionY: 120,
        releaseVelocityX: 0,
        releaseVelocityY: 400,
        targetPositionX: 0,
        targetPositionY: 220,
        trajectoryPointCount: 0,
        trajectoryBuffer: new Float32Array(0),
      },
    } as MessageEvent<DemoWorkerPlanResponse>);

    for (let tickIndex = 0; tickIndex < 26; tickIndex++) {
      frameCallbacks[0](frameState, 0.016);
    }
    const refineRequest = activeWorker?.postMessage.mock.calls[1][0];

    // refine returns a valid live-timing correction; it should be adopted
    activeWorker?.onmessage?.({
      data: {
        requestId: refineRequest.requestId,
        isRefine: true,
        resetCounter: 0,
        sourcePlanetIndex: 1,
        targetType: 'planet',
        targetPlanetIndex: 2,
        skippedPlanetCount: 0,
        usedCometSlingshot: false,
        chainReachesPortal: false,
        chainDepth: 2,
        styleTag: 'free_slingshot',
        holdRelease: false,
        releaseDelay: 0.059,
        releasePositionX: -12,
        releasePositionY: 120,
        releaseVelocityX: 0,
        releaseVelocityY: 400,
        targetPositionX: 0,
        targetPositionY: 220,
        trajectoryPointCount: 0,
        trajectoryBuffer: new Float32Array(0),
      },
    } as MessageEvent<DemoWorkerPlanResponse>);

    const activePlan = props.systemRef.current.demoPlan;
    expect(activePlan?.chainReachesPortal).toBe(false);
    expect(activePlan?.chainDepth).toBe(2);
    expect(activePlan?.styleTag).toBe('free_slingshot');
    expect(activePlan?.releaseDelay).toBe(0.059);
  });

  it('cancels an unreleased hold plan when its source planet is annihilated externally', () => {
    const workerHolder: {
      instance: {
        onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null;
        postMessage: ReturnType<typeof vi.fn>;
      } | null;
    } = { instance: null };

    class MockWorker {
      onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workerHolder.instance = this;
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    useGameStore.setState({
      isStarting: false,
      isLoadingLevel: false,
      isFinishing: false,
      isDying: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      totalPlanets: 3,
      annihilatedPlanets: new Set(),
      orbitingPlanetIndex: 1,
    });

    const props = createMockProps();
    props.systemRef.current.planets = [
      {
        id: 'sun',
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(0, 0, 0),
        mass: 20000,
        radius: 15,
        atmosphereRadius: 15,
        crashRadius: 15,
        isSun: true,
      },
      {
        id: 'p1',
        position: new Vector3(0, 120, 0),
        velocity: new Vector3(-30, 0, 0),
        mass: 2600,
        radius: 6,
        atmosphereRadius: 30,
        crashRadius: 6.5,
        isPlanet: true,
      },
    ];

    const frameCallbacks: Array<(state: unknown, delta: number) => void> = [];
    vi.mocked(useFrame).mockImplementation((callback) => {
      frameCallbacks.push(callback as (state: unknown, delta: number) => void);
      return null;
    });

    renderHook(() => useDemoPlayer(props));
    const activeWorker = workerHolder.instance;
    const frameState = {
      camera: { matrixWorldInverse: { elements: [] }, projectionMatrix: { elements: [] } },
    };

    frameCallbacks[0](frameState, 0.016);
    const initialRequest = activeWorker?.postMessage.mock.calls[0][0];

    // the planner answers with a hold plan that waits for a natural exit
    activeWorker?.onmessage?.({
      data: {
        requestId: initialRequest.requestId,
        isRefine: false,
        resetCounter: 0,
        sourcePlanetIndex: 1,
        targetType: 'planet',
        targetPlanetIndex: 2,
        skippedPlanetCount: 0,
        usedCometSlingshot: false,
        chainReachesPortal: false,
        chainDepth: 1,
        styleTag: 'direct',
        holdRelease: true,
        releaseDelay: Number.POSITIVE_INFINITY,
        releasePositionX: 0,
        releasePositionY: 0,
        releaseVelocityX: 0,
        releaseVelocityY: 0,
        targetPositionX: 0,
        targetPositionY: 0,
        trajectoryPointCount: 0,
        trajectoryBuffer: new Float32Array(0),
      },
    } as MessageEvent<DemoWorkerPlanResponse>);
    expect(props.systemRef.current.demoPlan?.active).toBe(true);
    expect(props.systemRef.current.demoPlan?.holdRelease).toBe(true);

    // a Comet annihilates the orbited planet without any release by the Demo Player
    useGameStore.setState({ annihilatedPlanets: new Set([1]), orbitingPlanetIndex: 1 });
    frameCallbacks[0](frameState, 0.016);

    expect(props.systemRef.current.demoPlan?.active).toBe(false);
    expect(props.systemRef.current.demoPlan?.holdRelease).toBe(false);
  });

  /**
   * Mounts the hook with a mock worker and answers the first plan request with the given response fields
   * @param responseOverrides - fields of the fake worker plan response to override
   * @param physicsTick - live physics tick at the moment the response arrives
   */
  function mountWithPlanResponse(
    responseOverrides: Partial<DemoWorkerPlanResponse>,
    physicsTick: number,
  ) {
    const workerHolder: {
      instance: {
        onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null;
        postMessage: ReturnType<typeof vi.fn>;
      } | null;
    } = { instance: null };

    class MockWorker {
      onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workerHolder.instance = this;
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    useGameStore.setState({
      isStarting: false,
      isLoadingLevel: false,
      isFinishing: false,
      isDying: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      totalPlanets: 3,
      annihilatedPlanets: new Set(),
      orbitingPlanetIndex: 1,
    });

    const props = createMockProps();
    props.systemRef.current.physicsTick = 0;
    props.systemRef.current.planets = [
      {
        id: 'sun',
        position: new Vector3(0, 0, 0),
        velocity: new Vector3(0, 0, 0),
        mass: 20000,
        radius: 15,
        atmosphereRadius: 15,
        crashRadius: 15,
        isSun: true,
      },
      {
        id: 'p1',
        position: new Vector3(0, 120, 0),
        velocity: new Vector3(-30, 0, 0),
        mass: 2600,
        radius: 6,
        atmosphereRadius: 30,
        crashRadius: 6.5,
        isPlanet: true,
      },
    ];

    const frameCallbacks: Array<(state: unknown, delta: number) => void> = [];
    vi.mocked(useFrame).mockImplementation((callback) => {
      frameCallbacks.push(callback as (state: unknown, delta: number) => void);
      return null;
    });

    renderHook(() => useDemoPlayer(props));
    const activeWorker = workerHolder.instance;
    const frameState = {
      camera: { matrixWorldInverse: { elements: [] }, projectionMatrix: { elements: [] } },
    };

    frameCallbacks[0](frameState, 0.016);
    const initialRequest = activeWorker?.postMessage.mock.calls[0][0];
    // the worker needed several ticks to answer
    props.systemRef.current.physicsTick = physicsTick;
    activeWorker?.onmessage?.({
      data: {
        requestId: initialRequest.requestId,
        isRefine: false,
        resetCounter: 0,
        sourcePlanetIndex: 1,
        targetType: 'planet',
        targetPlanetIndex: 2,
        skippedPlanetCount: 0,
        usedCometSlingshot: false,
        chainReachesPortal: false,
        chainDepth: 1,
        styleTag: 'direct',
        holdRelease: false,
        releaseDelay: 0.003,
        releaseTickOffset: 1,
        releasePositionX: 0,
        releasePositionY: 0,
        releaseVelocityX: 0,
        releaseVelocityY: 0,
        targetPositionX: 0,
        targetPositionY: 0,
        trajectoryPointCount: 0,
        trajectoryBuffer: new Float32Array(0),
        ...responseOverrides,
      },
    } as MessageEvent<DemoWorkerPlanResponse>);

    return { props, activeWorker, frameCallbacks, frameState };
  }

  it('discards a plan that arrives after its release tick and requests a fresh one', () => {
    // release tick is snapshot (0) + offset (1) + 1 = 2, but the response arrives at tick 5
    const { props, activeWorker, frameCallbacks, frameState } = mountWithPlanResponse({}, 5);

    expect(props.systemRef.current.demoPlan?.active).toBe(false);

    frameCallbacks[0](frameState, 0.016);
    expect(activeWorker?.postMessage).toHaveBeenCalledTimes(2);
  });

  it('keeps a plan that arrives before its release tick', () => {
    // release tick is 2 and the response arrives at tick 0 so nothing is late
    const { props } = mountWithPlanResponse({}, 0);

    expect(props.systemRef.current.demoPlan?.active).toBe(true);
    expect(props.systemRef.current.demoPlan?.targetType).toBe('planet');
  });

  it('keeps a hold plan coasting when its source planet is annihilated by the next capture', () => {
    const { props, frameCallbacks, frameState } = mountWithPlanResponse(
      {
        holdRelease: true,
        releaseDelay: Number.POSITIVE_INFINITY,
        releaseTickOffset: Number.POSITIVE_INFINITY,
      },
      0,
    );

    // spaceship left the planet naturally and is flying toward the next planet
    useGameStore.setState({ annihilatedPlanets: new Set([1]), orbitingPlanetIndex: null });
    frameCallbacks[0](frameState, 0.016);

    expect(props.systemRef.current.demoPlan?.active).toBe(true);
    expect(props.systemRef.current.demoPlan?.holdRelease).toBe(true);
  });

  it('includes resetCounter and orbital parameters in #debug plan body snapshots', () => {
    useGameStore.setState({ isDebug: true });
    const { props } = mountWithPlanResponse({}, 0);

    const planEntry = props.systemRef.current.demoDebugLog?.entries.find(
      (entry) => entry.type === 'plan',
    );
    expect(planEntry).toBeDefined();
    expect(planEntry?.details.resetCounter).toBe(0);
    const bodies = planEntry?.details.bodies as Array<Record<string, unknown>>;
    expect(bodies?.length).toBeGreaterThan(0);
    const planetSnapshot = bodies[1];
    expect(planetSnapshot).toHaveProperty('semiMajorAxis');
    expect(planetSnapshot).toHaveProperty('semiMinorAxis');
    expect(planetSnapshot).toHaveProperty('focusOffset');
    expect(planetSnapshot).toHaveProperty('orbitRotation');
    expect(planetSnapshot).toHaveProperty('currentAngle');
    expect(planetSnapshot).toHaveProperty('isInterstellar');
  });

  it('re-attaches onBeforePhysicsTick after systemRef.current is replaced and triggers release', () => {
    const annihilateNextPlanetSpy = vi.spyOn(useGameStore.getState(), 'annihilateNextPlanet');
    const workerHolder: {
      instance: {
        onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null;
        postMessage: ReturnType<typeof vi.fn>;
        terminate: ReturnType<typeof vi.fn>;
      } | null;
    } = { instance: null };

    class MockWorker {
      onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workerHolder.instance = this;
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    useGameStore.setState({
      isStarting: false,
      isLoadingLevel: false,
      isFinishing: false,
      isDying: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      totalPlanets: 2,
      annihilatedPlanets: new Set(),
      orbitingPlanetIndex: 1,
      annihilateNextPlanet: annihilateNextPlanetSpy,
      settings: {
        ...useGameStore.getState().settings,
        demoPlayer: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, autoAdvance: true },
      },
    });

    // simulate mounting with resetCounter 1 while systemRef.current still points to the stale counter 0 object
    const props = createMockProps();
    const staleSystemData = props.systemRef.current;
    props.resetCounter = 1;

    const frameCallbacks: Array<(state: unknown, delta: number) => void> = [];
    vi.mocked(useFrame).mockImplementation((callback) => {
      frameCallbacks.push(callback as (state: unknown, delta: number) => void);
      return null;
    });

    renderHook(() => useDemoPlayer(props));
    expect(typeof staleSystemData.onBeforePhysicsTick).toBe('function');

    // simulate App useEffect replacing systemRef.current with the fresh counter 1 system data
    const freshSystemData: SystemRefData = {
      planets: [
        {
          id: 'sun',
          position: new Vector3(0, 0, 0),
          velocity: new Vector3(0, 0, 0),
          mass: 20000,
          radius: 15,
          atmosphereRadius: 15,
          crashRadius: 15,
          isSun: true,
        },
        {
          id: 'p1',
          position: new Vector3(0, 120, 0),
          velocity: new Vector3(-30, 0, 0),
          mass: 2600,
          radius: 6,
          atmosphereRadius: 30,
          crashRadius: 6.5,
          isPlanet: true,
        },
        {
          id: 'p2',
          position: new Vector3(0, 220, 0),
          velocity: new Vector3(-55, 0, 0),
          mass: 3000,
          radius: 5,
          atmosphereRadius: 30,
          crashRadius: 5.5,
          isPlanet: true,
        },
      ],
      portalDist: 100,
      portalPosition: new Vector3(0, 300, 0),
      shipParams: { pos: new Vector3(25, 120, 0), vel: new Vector3(0, -400, 0), dir: -1 },
      counter: 1,
      physicsTick: 0,
      isFixedTimestepDriven: true,
      onBeforePhysicsTick: null,
    };
    props.systemRef.current = freshSystemData;
    props.positionRef.current.set(25, 120, 0);
    props.velocityRef.current.set(0, -400, 0);

    const frameState = {
      camera: {
        matrixWorldInverse: { elements: [] },
        projectionMatrix: { elements: [] },
      },
    };

    // running a frame re-attaches onBeforePhysicsTick onto the fresh system data
    frameCallbacks[0](frameState, 0.016);
    expect(typeof freshSystemData.onBeforePhysicsTick).toBe('function');

    const activeWorker = workerHolder.instance;
    const initialRequest = activeWorker?.postMessage.mock.calls[0][0];
    activeWorker?.onmessage?.({
      data: {
        requestId: initialRequest.requestId,
        isRefine: false,
        resetCounter: 1,
        sourcePlanetIndex: 1,
        targetType: 'planet',
        targetPlanetIndex: 2,
        skippedPlanetCount: 0,
        usedCometSlingshot: false,
        chainReachesPortal: false,
        chainDepth: 1,
        styleTag: 'direct',
        holdRelease: false,
        releaseDelay: 0.005,
        releaseTickOffset: 2,
        releasePositionX: 0,
        releasePositionY: 0,
        releaseVelocityX: 0,
        releaseVelocityY: 0,
        targetPositionX: 0,
        targetPositionY: 0,
        trajectoryPointCount: 0,
        trajectoryBuffer: new Float32Array(0),
      },
    } as MessageEvent<DemoWorkerPlanResponse>);

    // invoking the re-attached callback at the planned tick (0 + 2 + 1 = 3) releases the planet
    freshSystemData.onBeforePhysicsTick?.(2);
    expect(annihilateNextPlanetSpy).not.toHaveBeenCalled();
    freshSystemData.onBeforePhysicsTick?.(3);
    expect(annihilateNextPlanetSpy).toHaveBeenCalledTimes(1);
  });

  it('does not clear a newer onBeforePhysicsTick callback when an older instance unmounts', () => {
    const props = createMockProps();
    const { unmount } = renderHook(() => useDemoPlayer(props));

    const newerCallback = vi.fn();
    props.systemRef.current.onBeforePhysicsTick = newerCallback;

    unmount();

    expect(props.systemRef.current.onBeforePhysicsTick).toBe(newerCallback);
  });

  it('produces identical planning snapshot sunRadius before and after flushing highFrequencyTelemetry', () => {
    const workerHolder: {
      instance: {
        onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null;
        postMessage: ReturnType<typeof vi.fn>;
        terminate: ReturnType<typeof vi.fn>;
      } | null;
    } = { instance: null };

    class MockWorker {
      onmessage: ((event: MessageEvent<DemoWorkerPlanResponse>) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        workerHolder.instance = this;
      }
    }

    vi.stubGlobal('Worker', MockWorker);
    useGameStore.setState({
      gameStarted: true,
      isStarting: false,
      isLoadingLevel: false,
      isFinishing: false,
      isDying: false,
      levelFinished: false,
      gameOver: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      totalPlanets: 2,
      annihilatedPlanets: new Set(),
      orbitingPlanetIndex: 1,
      sunRadius: 15,
      settings: {
        ...useGameStore.getState().settings,
        demoPlayer: { ...DEMO_PLAYER_DEFAULT_SETTINGS, enabled: true, autoAdvance: true },
      },
    });

    const capturedWorkers: MockWorker[] = [];
    class TrackingMockWorker extends MockWorker {
      constructor() {
        super();
        capturedWorkers.push(this);
      }
    }
    vi.stubGlobal('Worker', TrackingMockWorker);

    let frameCallbacks: Array<(state: unknown, delta: number) => void> = [];
    vi.mocked(useFrame).mockImplementation((callback) => {
      frameCallbacks.push(callback as (state: unknown, delta: number) => void);
      return null;
    });

    const propsUnflushed = createMockProps();
    propsUnflushed.systemRef.current.highFrequencyTelemetry = {
      sunRadius: 42.25,
      hasPendingSunUpdate: true,
      reachedSupernovaBoundary: false,
      reachedCollapseTarget: false,
      velocity: 0,
      distToSun: 0,
      pendingDistanceDelta: 0,
      pendingTelemetryDt: 0,
      hasPendingTelemetry: false,
    };

    const frameState = {
      camera: {
        matrixWorldInverse: { elements: [] },
        projectionMatrix: { elements: [] },
      },
    };

    // run with stale store sunRadius (15) vs authoritative holder sunRadius (42.25)
    renderHook(() => useDemoPlayer(propsUnflushed));
    frameCallbacks[0](frameState, 0.016);
    const unflushedRequest = capturedWorkers[0].postMessage.mock.calls[0][0];
    expect(unflushedRequest.sunRadius).toBe(42.25);

    // now simulate flush so store sunRadius matches holder sunRadius (42.25)
    useGameStore.setState({ sunRadius: 42.25 });
    const propsFlushed = createMockProps();
    propsFlushed.systemRef.current.highFrequencyTelemetry = {
      sunRadius: 42.25,
      hasPendingSunUpdate: false,
      reachedSupernovaBoundary: false,
      reachedCollapseTarget: false,
      velocity: 0,
      distToSun: 0,
      pendingDistanceDelta: 0,
      pendingTelemetryDt: 0,
      hasPendingTelemetry: false,
    };
    frameCallbacks = [];
    renderHook(() => useDemoPlayer(propsFlushed));
    frameCallbacks[0](frameState, 0.016);
    const flushedRequest = capturedWorkers[1].postMessage.mock.calls[0][0];

    expect(flushedRequest.sunRadius).toBe(42.25);
    expect(unflushedRequest.sunRadius).toBe(flushedRequest.sunRadius);
  });
});
