import type * as FiberType from '@react-three/fiber';
import { type RenderCallback, useFrame } from '@react-three/fiber';
import { renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { type Mesh, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DIFFICULTY_PRESETS } from '../difficulty.config';
import type { SystemRefData } from '../entities/solar-system';
import { createOrbitalDebrisPool } from '../physics/orbital-debris-physics';
import { type GameState, useGameStore } from '../store';
import { TEXT_REASON_DEBRIS_CRASH } from '../text.config';
import { useSpaceshipPhysics } from './use-spaceship-physics';

// Mock @react-three/fiber
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

// Mock Store
vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

describe('useSpaceshipPhysics', () => {
  let frameCallback: RenderCallback;
  const mockSetOrbitingPlanet = vi.fn();
  const mockAddDistance = vi.fn();
  const mockTickTime = vi.fn();
  const mockSetVelocity = vi.fn();
  const mockSetDistToSun = vi.fn();
  const mockUpdateSpaceshipTelemetry = vi.fn();
  const mockSyncSimulationTelemetry = vi.fn();
  const mockStartDying = vi.fn();
  const mockAnnihilateSpaceship = vi.fn();
  const mockStartFinishing = vi.fn();
  const mockDisablePlanet = vi.fn();
  const mockClearLastAnnihilated = vi.fn();

  const baseState = {
    orbitingPlanetIndex: null as number | null,
    setOrbitingPlanet: mockSetOrbitingPlanet,
    addDistance: mockAddDistance,
    tickTime: mockTickTime,
    annihilatedPlanets: new Set(),
    lastAnnihilatedIndex: null,
    clearLastAnnihilated: mockClearLastAnnihilated,
    level: 1,
    setVelocity: mockSetVelocity,
    setDistToSun: mockSetDistToSun,
    updateSpaceshipTelemetry: mockUpdateSpaceshipTelemetry,
    syncSimulationTelemetry: mockSyncSimulationTelemetry,
    gameStarted: true,
    isDying: false,
    isSpaceshipAnnihilated: false,
    isFinishing: false,
    levelFinished: false,
    gameOver: false,
    startDying: mockStartDying,
    annihilateSpaceship: mockAnnihilateSpaceship,
    startFinishing: mockStartFinishing,
    disablePlanet: mockDisablePlanet,
    isPortalInitialized: true,
    sunRadius: 10,
    portalPosition: new Vector3(500, 0, 0),
    settingsMenuOpen: false,
    isDebug: false,
    settings: { sfxVolume: 1.0, musicVolume: 1.0 },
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
    vi.spyOn(performance, 'now').mockReturnValue(0);
  });

  const initialPosition = new Vector3(100, 0, 0);
  const initialVelocity = new Vector3(0, 10, 0);
  const systemRef = {
    current: {
      planets: [
        {
          isSun: true,
          position: new Vector3(),
          radius: 10,
          crashRadius: 10,
          velocity: new Vector3(),
          mass: 1000,
          atmosphereRadius: 10,
        },
        {
          id: 'p1',
          position: new Vector3(120, 0, 0),
          radius: 5,
          crashRadius: 10,
          velocity: new Vector3(),
          mass: 100,
          atmosphereRadius: 20,
          semiMajorAxis: 120,
          isPlanet: true,
        },
      ],
      counter: 0,
      portalPosition: new Vector3(500, 0, 0),
      portalDist: 500,
    },
  } as unknown as RefObject<SystemRefData>;

  const spaceshipRef = { current: null } as RefObject<Mesh | null>;

  describe('Movement Integration', () => {
    it('should follow the first planet if game has not started', () => {
      const inactiveState = { ...baseState, gameStarted: false };
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(inactiveState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(inactiveState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // Initial pos is at 100, planet 1 is at 120. Offset is -20.
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(result.current.posRef.current.x).toBe(100);

      // Move planet to 130
      systemRef.current.planets[1].position.set(130, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(result.current.posRef.current.x).toBe(110);
    });

    it('should update position and velocity during active flight', () => {
      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      frameCallback({} as unknown as FiberType.RootState, 0.1);
      expect(result.current.posRef.current.y).toBeGreaterThan(0);
      expect(mockUpdateSpaceshipTelemetry).toHaveBeenCalled();
    });
  });

  describe('Event Detection', () => {
    it('should trigger startDying when crashing into the sun', () => {
      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // Move ship into sun (radius 10)
      result.current.posRef.current.set(5, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockStartDying).toHaveBeenCalled();
    });

    it('should trigger startDying when crashing into a planet', () => {
      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // Move ship into planet 1 (pos 120, crashRadius 10)
      result.current.posRef.current.set(121, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockStartDying).toHaveBeenCalled();
      expect(mockDisablePlanet).toHaveBeenCalledWith(1);
    });

    it('should trigger startFinishing when reaching the portal', () => {
      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // Portal is at 500
      result.current.posRef.current.set(495, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockStartFinishing).toHaveBeenCalled();
    });

    it('should let the spaceship drift in deep space without triggering startDying', () => {
      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // move spaceship far beyond portal (at 500)
      result.current.posRef.current.set(2000, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockStartDying).not.toHaveBeenCalled();
      expect(mockAnnihilateSpaceship).not.toHaveBeenCalled();
    });

    it('should capture orbit when near a planet', () => {
      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // Move ship near planet 1 (pos 120, atmosphereRadius 20)
      result.current.posRef.current.set(135, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockSetOrbitingPlanet).toHaveBeenCalled();
    });

    it('should trigger boost when exiting an annihilated planet', () => {
      const annihilatedState = {
        ...baseState,
        orbitingPlanetIndex: 1,
        annihilatedPlanets: new Set([1]),
      };
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(annihilatedState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(annihilatedState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // Simulate one frame orbiting annihilated planet
      frameCallback({} as unknown as FiberType.RootState, 0.016);

      // Now set orbiting to null to simulate exiting
      annihilatedState.orbitingPlanetIndex = null as unknown as number;
      frameCallback({} as unknown as FiberType.RootState, 0.016);

      expect(result.current.triggerBoostRef.current).toBe(true);
    });

    it('should clear lastAnnihilatedIndex if it is set', () => {
      const lastAnnihilatedState = { ...baseState, lastAnnihilatedIndex: 2 };
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(lastAnnihilatedState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(lastAnnihilatedState);

      renderHook(() =>
        useSpaceshipPhysics({
          initialPosition,
          initialVelocity,
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockClearLastAnnihilated).toHaveBeenCalled();
    });

    it('should write orbitOverspeedFactor to systemRef when orbiting too fast in Normal mode and reset to 0 in free flight', () => {
      const normalOrbitState = {
        ...baseState,
        orbitingPlanetIndex: 1,
        settings: {
          sfxVolume: 1.0,
          musicVolume: 1.0,
          difficultyParams: DIFFICULTY_PRESETS.normal,
        },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(normalOrbitState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(normalOrbitState);

      const planetPosition = systemRef.current.planets[1].position;
      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(planetPosition.x + 15, 0, 0),
          initialVelocity: new Vector3(0, 600, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // run a frame inside planet 1 Atmosphere at high speed (outside crashRadius 10)
      result.current.posRef.current.set(planetPosition.x + 15, 0, 0);
      result.current.velRef.current.set(0, 600, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.005);
      expect(systemRef.current.orbitOverspeedFactor).toBeGreaterThan(0);

      // switch to free flight and verify factor resets to 0
      const freeFlightState = { ...normalOrbitState, orbitingPlanetIndex: null };
      vi.mocked(useGameStore.getState).mockReturnValue(freeFlightState);
      frameCallback({} as unknown as FiberType.RootState, 0.005);
      expect(systemRef.current.orbitOverspeedFactor).toBe(0);
    });

    it('should write orbitReleaseHintFactor only on easy difficulty when aimed at the Target Portal', () => {
      const planetPosition = systemRef.current.planets[1].position;
      const easyOrbitState = {
        ...baseState,
        orbitingPlanetIndex: 1,
        totalPlanets: 1,
        portalPosition: new Vector3(planetPosition.x + 15, planetPosition.y + 180, 0),
        settings: {
          sfxVolume: 1.0,
          musicVolume: 1.0,
          difficultyPreset: 'easy',
          difficultyParams: DIFFICULTY_PRESETS.easy,
        },
      } as unknown as GameState;
      systemRef.current.portalPosition.set(planetPosition.x + 15, planetPosition.y + 180, 0);
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(easyOrbitState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(easyOrbitState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(planetPosition.x + 15, planetPosition.y, 0),
          initialVelocity: new Vector3(0, 450, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // tangential launch position inside planet 1 Atmosphere aimed directly at the Target Portal
      result.current.posRef.current.set(planetPosition.x + 15, planetPosition.y, 0);
      result.current.velRef.current.set(0, 450, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.005);
      expect(systemRef.current.orbitReleaseHintFactor).toBeGreaterThan(0);

      // normal difficulty must keep the release hint disabled
      const normalOrbitState = {
        ...easyOrbitState,
        settings: {
          ...easyOrbitState.settings,
          difficultyPreset: 'normal',
          difficultyParams: DIFFICULTY_PRESETS.normal,
        },
      } as unknown as GameState;
      vi.mocked(useGameStore.getState).mockReturnValue(normalOrbitState);
      frameCallback({} as unknown as FiberType.RootState, 0.005);
      expect(systemRef.current.orbitReleaseHintFactor).toBe(0);

      // hard difficulty must keep the release hint disabled
      const hardOrbitState = {
        ...easyOrbitState,
        settings: {
          ...easyOrbitState.settings,
          difficultyPreset: 'hard',
          difficultyParams: DIFFICULTY_PRESETS.hard,
        },
      } as unknown as GameState;
      vi.mocked(useGameStore.getState).mockReturnValue(hardOrbitState);
      frameCallback({} as unknown as FiberType.RootState, 0.005);
      expect(systemRef.current.orbitReleaseHintFactor).toBe(0);

      // free flight on easy must reset the release hint to 0
      const easyFreeFlightState = { ...easyOrbitState, orbitingPlanetIndex: null };
      vi.mocked(useGameStore.getState).mockReturnValue(easyFreeFlightState);
      frameCallback({} as unknown as FiberType.RootState, 0.005);
      expect(systemRef.current.orbitReleaseHintFactor).toBe(0);
    });

    it('should continue simulating physics during gameOver when spaceship is not annihilated', () => {
      const survivingGameOverState = {
        ...baseState,
        gameOver: true,
        isSpaceshipAnnihilated: false,
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(survivingGameOverState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(survivingGameOverState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      const initialY = result.current.posRef.current.y;
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(result.current.posRef.current.y).not.toBe(initialY);
      expect(mockStartFinishing).not.toHaveBeenCalled();
      expect(mockStartDying).not.toHaveBeenCalled();
    });

    it('should skip portal entry and never trigger startDying in deep space during surviving gameOver', () => {
      const survivingGameOverState = {
        ...baseState,
        gameOver: true,
        isSpaceshipAnnihilated: false,
        portalPosition: new Vector3(100, 0, 0),
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(survivingGameOverState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(survivingGameOverState);

      renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockStartFinishing).not.toHaveBeenCalled();
      expect(mockStartDying).not.toHaveBeenCalled();

      // verify deep-space drift does not trigger startDying during surviving gameOver
      renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(5000, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockStartDying).not.toHaveBeenCalled();
      expect(mockAnnihilateSpaceship).not.toHaveBeenCalled();
    });

    it('should call annihilateSpaceship instead of startDying when colliding with the sun during surviving gameOver', () => {
      const survivingGameOverState = {
        ...baseState,
        gameOver: true,
        isSpaceshipAnnihilated: false,
        sunRadius: 20,
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(survivingGameOverState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(survivingGameOverState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      result.current.posRef.current.set(5, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockAnnihilateSpaceship).toHaveBeenCalledTimes(1);
      expect(mockStartDying).not.toHaveBeenCalled();
    });

    it('should call annihilateSpaceship and disablePlanet when colliding with a planet during surviving gameOver', () => {
      const survivingGameOverState = {
        ...baseState,
        gameOver: true,
        isSpaceshipAnnihilated: false,
        sunRadius: 10,
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(survivingGameOverState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(survivingGameOverState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      result.current.posRef.current.set(121, 0, 0);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(mockDisablePlanet).toHaveBeenCalledWith(1);
      expect(mockAnnihilateSpaceship).toHaveBeenCalledTimes(1);
      expect(mockStartDying).not.toHaveBeenCalled();
    });

    it('should stop simulating physics once isSpaceshipAnnihilated is true', () => {
      const annihilatedState = {
        ...baseState,
        gameOver: true,
        isSpaceshipAnnihilated: true,
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(annihilatedState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(annihilatedState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(result.current.posRef.current.y).toBe(0);
      expect(mockAnnihilateSpaceship).not.toHaveBeenCalled();
      expect(mockStartDying).not.toHaveBeenCalled();
    });

    it('should preserve planet velocity when annihilating on the tick immediately after capture', () => {
      const planetVelocity = new Vector3(-200, 0, 0);
      const movingSystemRef = {
        current: {
          planets: [
            {
              isSun: true,
              position: new Vector3(),
              radius: 10,
              crashRadius: 10,
              velocity: new Vector3(),
              mass: 1000,
              atmosphereRadius: 10,
            },
            {
              id: 'p1',
              position: new Vector3(120, 0, 0),
              radius: 5,
              crashRadius: 10,
              velocity: planetVelocity.clone(),
              mass: 100,
              atmosphereRadius: 25,
              semiMajorAxis: 120,
              isPlanet: true,
            },
          ],
          counter: 0,
          portalPosition: new Vector3(500, 0, 0),
          portalDist: 500,
        },
      } as unknown as RefObject<SystemRefData>;

      const boostMultiplier = 1.15;
      const incomingWorldVelocity = new Vector3(0, 500, 0);
      const captureState = {
        ...baseState,
        orbitingPlanetIndex: null,
        annihilatedPlanets: new Set<number>(),
        lastAnnihilatedIndex: null,
        settings: {
          sfxVolume: 1.0,
          musicVolume: 1.0,
          difficultyParams: {
            ...DIFFICULTY_PRESETS.hard,
            annihilationBoostMultiplier: boostMultiplier,
          },
        },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(captureState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(captureState);

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(135, 0, 0),
          initialVelocity: incomingWorldVelocity.clone(),
          initialOrbitDirection: 1,
          systemRef: movingSystemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      // first tick captures planet 1 and converts velocity into planet 1's local frame
      result.current.posRef.current.set(135, 0, 0);
      result.current.velRef.current.copy(incomingWorldVelocity);
      frameCallback({} as unknown as FiberType.RootState, 0.0016);
      expect(mockSetOrbitingPlanet).toHaveBeenCalledWith(1, expect.any(Vector3));

      // annihilate planet 1 immediately while orbitingPlanetIndex is still null in the store snapshot
      const annihilatedImmediatelyState = {
        ...captureState,
        orbitingPlanetIndex: null,
        annihilatedPlanets: new Set([1]),
        lastAnnihilatedIndex: 1,
      } as unknown as GameState;
      vi.mocked(useGameStore.getState).mockReturnValue(annihilatedImmediatelyState);

      const velocityBeforeBoost = result.current.velRef.current.clone();
      const expectedWorldVelocity = velocityBeforeBoost
        .clone()
        .add(planetVelocity)
        .normalize()
        .multiplyScalar(
          Math.min(
            velocityBeforeBoost.clone().add(planetVelocity).length() * boostMultiplier,
            1000,
          ),
        );

      frameCallback({} as unknown as FiberType.RootState, 0.0016);

      // heading and magnitude must match restoring planetVelocity before applying the boost
      expect(result.current.velRef.current.x).toBeCloseTo(expectedWorldVelocity.x, 1);
      expect(result.current.velRef.current.y).toBeCloseTo(expectedWorldVelocity.y, 1);
    });

    it('should re-attach stepSpaceshipPhysics when systemRef.current is replaced after mount', () => {
      renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 1,
        }),
      );

      // simulate App useEffect replacing systemRef.current with fresh system data
      const freshSystemData = {
        ...systemRef.current,
        counter: 1,
        stepSpaceshipPhysics: null,
      } as SystemRefData;
      systemRef.current = freshSystemData;

      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(typeof freshSystemData.stepSpaceshipPhysics).toBe('function');
    });

    it('should not clear a newer stepSpaceshipPhysics callback when an older instance unmounts', () => {
      const { unmount } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 10, 0),
          initialOrbitDirection: 1,
          systemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      const newerCallback = vi.fn();
      systemRef.current.stepSpaceshipPhysics = newerCallback;

      unmount();

      expect(systemRef.current.stepSpaceshipPhysics).toBe(newerCallback);
    });
  });

  describe('Mass-weighted crash momentum exchange', () => {
    it('annihilates the hit Comet and updates both velocities on a fast grazing crash', () => {
      const cometVelocity = new Vector3(0, -100, 0);
      const cometSystemRef = {
        current: {
          planets: [
            {
              isSun: true,
              position: new Vector3(0, 0, 0),
              radius: 10,
              crashRadius: 10,
              velocity: new Vector3(0, 0, 0),
              mass: 20000,
              atmosphereRadius: 10,
            },
            {
              id: 'c1',
              position: new Vector3(100, 0, 0),
              radius: 2.5,
              crashRadius: 3.0,
              velocity: cometVelocity,
              mass: 440,
              atmosphereRadius: 5,
              isComet: true,
              isPlanet: false,
            },
          ],
          counter: 0,
          portalPosition: new Vector3(500, 0, 0),
          portalDist: 500,
        },
      } as unknown as RefObject<SystemRefData>;

      const { result } = renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, -2.5, 0),
          initialVelocity: new Vector3(0, 600, 0),
          initialOrbitDirection: 1,
          systemRef: cometSystemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      frameCallback({} as unknown as FiberType.RootState, 0.2);
      expect(mockStartDying).toHaveBeenCalled();
      expect(mockDisablePlanet).toHaveBeenCalledWith(1);
      // post-impact velocities match inelastic center-of-mass momentum exchange
      expect(cometSystemRef.current.planets[1].velocity.y).toBeGreaterThan(-100);
      expect(result.current.velRef.current.y).toBeLessThan(600);
      expect(cometSystemRef.current.planets[1].impactDebrisSpeedScale).toBeDefined();
      expect(cometSystemRef.current.spaceshipImpactDebrisSpeedScale).toBeDefined();
      // Spaceship–Comet collisions must spawn persistent orbiting debris chunks
      expect(cometSystemRef.current.orbitalDebris).toBeDefined();
      expect(cometSystemRef.current.orbitalDebris?.activeCount).toBeGreaterThanOrEqual(3);
    });

    it('should annihilate the Spaceship and shatter the chunk on orbital debris collision', () => {
      const mockEmitAnnihilationDebris = vi.fn();
      const orbitalDebris = createOrbitalDebrisPool(4);
      orbitalDebris.activeCount = 1;
      orbitalDebris.positions[0] = 100;
      orbitalDebris.positions[1] = 0;
      orbitalDebris.previousPositions[0] = 100;
      orbitalDebris.previousPositions[1] = 0;
      orbitalDebris.velocities[0] = -80;
      orbitalDebris.velocities[1] = 0;
      orbitalDebris.masses[0] = 200;
      orbitalDebris.radii[0] = 2.0;
      orbitalDebris.colorHexes[0] = '#aabbcc';

      const debrisSystemRef = {
        current: {
          planets: [
            {
              id: 'sun',
              position: new Vector3(0, 0, 0),
              isSun: true,
              radius: 10,
              crashRadius: 10,
              velocity: new Vector3(0, 0, 0),
              mass: 20000,
              atmosphereRadius: 10,
            },
          ],
          counter: 0,
          portalPosition: new Vector3(500, 0, 0),
          portalDist: 500,
          orbitalDebris,
          emitAnnihilationDebris: mockEmitAnnihilationDebris,
        },
      } as unknown as RefObject<SystemRefData>;

      renderHook(() =>
        useSpaceshipPhysics({
          initialPosition: new Vector3(100, 0, 0),
          initialVelocity: new Vector3(0, 200, 0),
          initialOrbitDirection: 1,
          systemRef: debrisSystemRef,
          spaceshipRef,
          resetCounter: 0,
        }),
      );

      frameCallback({} as unknown as FiberType.RootState, 0.016);

      expect(mockStartDying).toHaveBeenCalledWith(TEXT_REASON_DEBRIS_CRASH);
      expect(mockEmitAnnihilationDebris).toHaveBeenCalledTimes(1);
      expect(orbitalDebris.activeCount).toBe(0);
    });
  });
});
