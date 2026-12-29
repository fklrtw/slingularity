/* biome-ignore-all lint/suspicious/noExplicitAny: test mocks for Three.js and Zustand store */

import type * as FiberType from '@react-three/fiber';
import { useFrame, useThree } from '@react-three/fiber';
import { renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import { type Mesh, Quaternion, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAMERA_CONFIG_SHIP,
  CAMERA_FAR,
  CAMERA_FAR_DEPTH_MARGIN,
  CAMERA_FOV,
  CAMERA_MAX_DIST,
  CAMERA_SPEED_ZOOM_MAX_ADD_DIST,
  CAMERA_SPEED_ZOOM_MAX_VELOCITY,
  CAMERA_SPEED_ZOOM_MIN_VELOCITY,
  CAMERA_SPEED_ZOOM_SMOOTHING,
} from '../camera.config';
import type { SystemRefData } from '../entities/solar-system';
import { type GameState, useGameStore } from '../store';
import {
  computeFrameRateIndependentAlpha,
  type OffscreenTargetIndicatorState,
  type SpaceshipScreenPositionState,
  useCameraEffects,
} from './use-camera-effects';

// Mock @react-three/fiber
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
  useThree: vi.fn(),
}));

// Mock Store
vi.mock('../store', () => {
  const storeFn = vi.fn();

  (storeFn as any).getState = vi.fn(() => (storeFn as any).__mockState || {});
  return { useGameStore: storeFn };
});

describe('useCameraEffects', () => {
  let frameCallback: FiberType.RenderCallback;
  const mockCamera = {
    position: new Vector3(),
    up: new Vector3(0, 1, 0),
    lookAt: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFrame).mockImplementation((cb: FiberType.RenderCallback) => {
      frameCallback = cb;
      return null;
    });
    vi.mocked(useThree).mockReturnValue({ camera: mockCamera } as unknown as FiberType.RootState);
  });

  const systemRef = {
    current: {
      planets: [
        { isSun: true, position: new Vector3() },
        { id: 'p1', position: new Vector3(0, 100, 0) },
      ],
      counter: 1,
    },
  } as unknown as RefObject<SystemRefData>;

  const spaceshipRef = {
    current: {
      position: new Vector3(50, 0, 0),
      quaternion: new Quaternion(),
      userData: { resetCounter: 1 },
    },
  } as unknown as RefObject<Mesh>;

  /**
   * Asserts that a world point lies inside the camera's XY frustum at z = 0
   * @param cameraState - camera position, up vector, and aspect ratio
   * @param worldPoint - world point expected to remain inside the frame
   */
  const expectPointInFrame = (
    cameraState: { position: Vector3; up: Vector3; aspect?: number },
    worldPoint: Vector3,
  ) => {
    const aspect = cameraState.aspect || 1;
    const tanHalfFov = Math.tan((CAMERA_FOV * Math.PI) / 360);
    const halfHeight = cameraState.position.z * tanHalfFov;
    const halfWidth = halfHeight * aspect;
    const normalizedUp = cameraState.up.clone().normalize();
    const deltaX = worldPoint.x - cameraState.position.x;
    const deltaY = worldPoint.y - cameraState.position.y;
    const localX = Math.abs(deltaX * normalizedUp.y - deltaY * normalizedUp.x);
    const localY = Math.abs(deltaX * normalizedUp.x + deltaY * normalizedUp.y);

    expect(localX).toBeLessThanOrEqual(halfWidth);
    expect(localY).toBeLessThanOrEqual(halfHeight);
  };

  it('should update camera position and lookAt on frame (Default)', () => {
    const __state = {
      annihilatedPlanets: new Set(),
      isFinishing: false,
      portalPosition: new Vector3(0, 500, 0),
      resetCounter: 1,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state),
    );
    (useGameStore as any).__mockState = __state;

    renderHook(() => useCameraEffects({ spaceshipRef, systemRef }));
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(mockCamera.lookAt).toHaveBeenCalled();
    expect(mockCamera.position.z).toBeGreaterThan(0);
  });

  it('should position camera on axis in Aligned mode', () => {
    // Initial render with counter 0
    const __state0 = {
      annihilatedPlanets: new Set(),
      isFinishing: false,
      portalPosition: new Vector3(0, 500, 0),
      resetCounter: 0,
      settings: { cameraMode: 'aligned', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state0),
    );
    (useGameStore as any).__mockState = __state0;

    const { rerender } = renderHook(() => useCameraEffects({ spaceshipRef, systemRef }));

    // Trigger isNewLevel by incrementing resetCounter
    const __state1 = {
      annihilatedPlanets: new Set(),
      isFinishing: false,
      portalPosition: new Vector3(0, 500, 0),
      resetCounter: 1,
      settings: { cameraMode: 'aligned', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state1),
    );
    (useGameStore as any).__mockState = __state1;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    // Ship at (50, 0, 0), next target p1 at (0, 100, 0) -> midpoint is (25, 50, 0)
    // Axis is (0, 1, 0). Midpoint projection on axis is (0, 50, 0).
    // Deviation factor is 0.15. Target x should be 25 * 0.15 = 3.75 and y should be 50
    expect(mockCamera.position.x).toBeCloseTo(3.75, 1);
    expect(mockCamera.position.y).toBeCloseTo(50, 1);
  });

  it('should center Heliocentric mode on the midpoint between ship and next target without over-zooming', () => {
    const midpointSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(0, 0, 0) },
          { id: 'p1', position: new Vector3(0, 100, 0) },
          { id: 'p2', position: new Vector3(200, 500, 0) },
        ],
        counter: 1,
      },
    } as unknown as RefObject<SystemRefData>;
    const midpointSpaceshipRef = {
      current: {
        position: new Vector3(0, 100, 0),
        quaternion: new Quaternion(),
        userData: { resetCounter: 1 },
      },
    } as unknown as RefObject<Mesh>;
    const cameraWithAspect = {
      position: new Vector3(),
      up: new Vector3(0, 1, 0),
      aspect: 16 / 9,
      lookAt: vi.fn(),
    };
    vi.mocked(useThree).mockReturnValue({
      camera: cameraWithAspect,
    } as unknown as FiberType.RootState);

    const state0 = {
      annihilatedPlanets: new Set<number>(),
      isFinishing: false,
      orbitingPlanetIndex: 1,
      lastPlanetIndex: 1,
      portalPosition: new Vector3(400, 800, 0),
      resetCounter: 0,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state0),
    );
    (useGameStore as any).__mockState = state0;

    const { rerender } = renderHook(() =>
      useCameraEffects({ spaceshipRef: midpointSpaceshipRef, systemRef: midpointSystemRef }),
    );

    const state1 = { ...state0, resetCounter: 1 } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state1),
    );
    (useGameStore as any).__mockState = state1;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    // midpoint between (0, 100) and (200, 500) is (100, 300)
    expect(cameraWithAspect.position.x).toBeCloseTo(100, 1);
    expect(cameraWithAspect.position.y).toBeCloseTo(300, 1);
    expectPointInFrame(cameraWithAspect, new Vector3(0, 100, 0));
    expectPointInFrame(cameraWithAspect, new Vector3(200, 500, 0));
    // proportional zoom from midpoint should be far tighter than ship-centered zoom
    expect(cameraWithAspect.position.z).toBeLessThan(600);
  });

  it('should follow ship exactly in Ship mode', () => {
    const __state0Ship = {
      annihilatedPlanets: new Set(),
      isFinishing: false,
      portalPosition: new Vector3(0, 500, 0),
      resetCounter: 0,
      settings: { cameraMode: 'ship', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state0Ship),
    );
    (useGameStore as any).__mockState = __state0Ship;

    const { rerender } = renderHook(() => useCameraEffects({ spaceshipRef, systemRef }));

    const __state1Ship = {
      annihilatedPlanets: new Set(),
      isFinishing: false,
      portalPosition: new Vector3(0, 500, 0),
      resetCounter: 1,
      settings: { cameraMode: 'ship', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state1Ship),
    );
    (useGameStore as any).__mockState = __state1Ship;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(mockCamera.position.x).toBeCloseTo(50, 1);
    expect(mockCamera.position.y).toBeCloseTo(0, 1);
    expect(mockCamera.position.z).toBeCloseTo(CAMERA_CONFIG_SHIP.dist, 1);
  });

  it('should skip the currently orbited planet and frame the next target', () => {
    const levelSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(0, 0, 0) },
          { id: 'p1', position: new Vector3(0, 100, 0) },
          { id: 'p2', position: new Vector3(0, 320, 0) },
        ],
        counter: 2,
      },
    } as unknown as RefObject<SystemRefData>;
    const orbitingSpaceshipRef = {
      current: {
        position: new Vector3(12, 100, 0),
        quaternion: new Quaternion(),
        userData: { resetCounter: 2 },
      },
    } as unknown as RefObject<Mesh>;
    const portalPosition = new Vector3(0, 600, 0);
    const cameraWithAspect = {
      position: new Vector3(),
      up: new Vector3(0, 1, 0),
      aspect: 16 / 9,
      lookAt: vi.fn(),
    };
    vi.mocked(useThree).mockReturnValue({
      camera: cameraWithAspect,
    } as unknown as FiberType.RootState);

    const state0 = {
      annihilatedPlanets: new Set<number>(),
      isFinishing: false,
      orbitingPlanetIndex: 1,
      lastPlanetIndex: 1,
      portalPosition,
      resetCounter: 1,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state0),
    );
    (useGameStore as any).__mockState = state0;

    const { rerender } = renderHook(() =>
      useCameraEffects({ spaceshipRef: orbitingSpaceshipRef, systemRef: levelSystemRef }),
    );

    const state1 = { ...state0, resetCounter: 2 } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state1),
    );
    (useGameStore as any).__mockState = state1;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    // next target is p2 at (0, 320, 0), not the currently orbited p1 at (0, 100, 0)
    expectPointInFrame(cameraWithAspect, new Vector3(0, 320, 0));
    expect(cameraWithAspect.position.y).toBeGreaterThan(150);
  });

  it('should smoothly zoom out to bring a distant next target into frame after target switch in Heliocentric mode', () => {
    const switchingSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(0, 0, 0) },
          { id: 'p1', position: new Vector3(0, 100, 0) },
          { id: 'p2', position: new Vector3(0, 900, 0) },
        ],
        counter: 1,
      },
    } as unknown as RefObject<SystemRefData>;
    const switchingSpaceshipRef = {
      current: {
        position: new Vector3(0, 100, 0),
        quaternion: new Quaternion(),
        userData: { resetCounter: 1 },
      },
    } as unknown as RefObject<Mesh>;
    const cameraWithAspect = {
      position: new Vector3(),
      up: new Vector3(0, 1, 0),
      aspect: 16 / 9,
      lookAt: vi.fn(),
    };
    vi.mocked(useThree).mockReturnValue({
      camera: cameraWithAspect,
    } as unknown as FiberType.RootState);

    const initialState = {
      annihilatedPlanets: new Set<number>(),
      isFinishing: false,
      orbitingPlanetIndex: null,
      lastPlanetIndex: 0,
      portalPosition: new Vector3(0, 1200, 0),
      resetCounter: 1,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(initialState),
    );
    (useGameStore as any).__mockState = initialState;

    const { rerender } = renderHook(() =>
      useCameraEffects({ spaceshipRef: switchingSpaceshipRef, systemRef: switchingSystemRef }),
    );
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    const distanceBeforeSwitch = cameraWithAspect.position.z;

    // switch target to the distant portal by marking p1 and p2 as cleared
    const switchedState = {
      ...initialState,
      annihilatedPlanets: new Set<number>([1, 2]),
      lastPlanetIndex: 2,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(switchedState),
    );
    (useGameStore as any).__mockState = switchedState;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    const distanceAfterOneFrame = cameraWithAspect.position.z;

    // zoom-out begins immediately but does not snap all the way out in a single frame
    expect(distanceAfterOneFrame).toBeGreaterThan(distanceBeforeSwitch);
    expect(distanceAfterOneFrame).toBeLessThan(1500);

    // after a short transition window the distant portal is smoothly inside the frame
    for (let frameIndex = 0; frameIndex < 30; frameIndex++) {
      frameCallback({} as unknown as FiberType.RootState, 0.016);
    }
    expectPointInFrame(cameraWithAspect, switchedState.portalPosition);
  });

  it('should blend smoothly toward the following target on approach so orbit capture has no jump', () => {
    const approachSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
          { id: 'p1', position: new Vector3(0, 200, 0), atmosphereRadius: 40 },
          { id: 'p2', position: new Vector3(0, 520, 0), atmosphereRadius: 40 },
        ],
        counter: 1,
      },
    } as unknown as RefObject<SystemRefData>;
    const approachSpaceshipRef = {
      current: {
        position: new Vector3(0, 160, 0),
        quaternion: new Quaternion(),
        userData: { resetCounter: 1 },
      },
    } as unknown as RefObject<Mesh>;
    const cameraWithAspect = {
      position: new Vector3(),
      up: new Vector3(0, 1, 0),
      aspect: 16 / 9,
      lookAt: vi.fn(),
    };
    vi.mocked(useThree).mockReturnValue({
      camera: cameraWithAspect,
    } as unknown as FiberType.RootState);

    // right at p1's Atmosphere edge before capture (lookahead blend === 1.0)
    const approachState0 = {
      annihilatedPlanets: new Set<number>(),
      isFinishing: false,
      orbitingPlanetIndex: null,
      lastPlanetIndex: 0,
      portalPosition: new Vector3(0, 800, 0),
      resetCounter: 0,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(approachState0),
    );
    (useGameStore as any).__mockState = approachState0;

    const { rerender } = renderHook(() =>
      useCameraEffects({ spaceshipRef: approachSpaceshipRef, systemRef: approachSystemRef }),
    );

    const approachState1 = { ...approachState0, resetCounter: 1 } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(approachState1),
    );
    (useGameStore as any).__mockState = approachState1;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    const positionBeforeCapture = cameraWithAspect.position.clone();

    // entering p1's orbit switches orbitingPlanetIndex/lastPlanetIndex to 1 at the same spot
    const capturedState = {
      ...approachState1,
      orbitingPlanetIndex: 1,
      lastPlanetIndex: 1,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(capturedState),
    );
    (useGameStore as any).__mockState = capturedState;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    // look-ahead converged to p2 already, so capture produces zero camera jump
    expect(cameraWithAspect.position.x).toBeCloseTo(positionBeforeCapture.x, 4);
    expect(cameraWithAspect.position.y).toBeCloseTo(positionBeforeCapture.y, 4);
    expect(cameraWithAspect.position.z).toBeCloseTo(positionBeforeCapture.z, 4);
    expectPointInFrame(cameraWithAspect, new Vector3(0, 520, 0));
  });

  it('should keep an off-axis distant next target in frame in Aligned mode for landscape and portrait viewports', () => {
    const aspectRatios = [16 / 9, 9 / 16];
    for (const aspect of aspectRatios) {
      const portalPosition = new Vector3(600, 600, 0);
      const offAxisTarget = new Vector3(-250, 520, 0);
      const alignedSystemRef = {
        current: {
          planets: [
            { isSun: true, position: new Vector3(0, 0, 0) },
            { id: 'p1', position: new Vector3(100, 100, 0) },
            { id: 'p2', position: offAxisTarget },
          ],
          counter: 1,
        },
      } as unknown as RefObject<SystemRefData>;
      const alignedSpaceshipRef = {
        current: {
          position: new Vector3(120, 80, 0),
          quaternion: new Quaternion(),
          userData: { resetCounter: 1 },
        },
      } as unknown as RefObject<Mesh>;
      const cameraWithAspect = {
        position: new Vector3(),
        up: new Vector3(0, 1, 0),
        aspect,
        lookAt: vi.fn(),
      };
      vi.mocked(useThree).mockReturnValue({
        camera: cameraWithAspect,
      } as unknown as FiberType.RootState);

      const state0 = {
        annihilatedPlanets: new Set<number>(),
        isFinishing: false,
        orbitingPlanetIndex: 1,
        lastPlanetIndex: 1,
        portalPosition,
        resetCounter: 0,
        settings: { cameraMode: 'aligned', sfxVolume: 1.0, musicVolume: 1.0 },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state0),
      );
      (useGameStore as any).__mockState = state0;

      const { rerender } = renderHook(() =>
        useCameraEffects({ spaceshipRef: alignedSpaceshipRef, systemRef: alignedSystemRef }),
      );

      const state1 = { ...state0, resetCounter: 1 } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state1),
      );
      (useGameStore as any).__mockState = state1;

      rerender();
      frameCallback({} as unknown as FiberType.RootState, 0.016);

      expectPointInFrame(cameraWithAspect, offAxisTarget);
    }
  });

  it('should zoom out beyond baseline distance in Ship mode to keep a distant next target in frame', () => {
    const aspectRatios = [16 / 9, 9 / 16];
    const rotations = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4];

    for (const aspect of aspectRatios) {
      for (const angle of rotations) {
        const distantTarget = new Vector3(450, 300, 0);
        const shipSystemRef = {
          current: {
            planets: [
              { isSun: true, position: new Vector3(0, 0, 0) },
              { id: 'p1', position: new Vector3(50, 0, 0) },
              { id: 'p2', position: distantTarget },
            ],
            counter: 1,
          },
        } as unknown as RefObject<SystemRefData>;
        const shipQuaternion = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle);
        const rotatedSpaceshipRef = {
          current: {
            position: new Vector3(50, 0, 0),
            quaternion: shipQuaternion,
            userData: { resetCounter: 1 },
          },
        } as unknown as RefObject<Mesh>;
        const cameraWithAspect = {
          position: new Vector3(),
          up: new Vector3(0, 1, 0),
          aspect,
          lookAt: vi.fn(),
        };
        vi.mocked(useThree).mockReturnValue({
          camera: cameraWithAspect,
        } as unknown as FiberType.RootState);

        const state0 = {
          annihilatedPlanets: new Set<number>(),
          isFinishing: false,
          orbitingPlanetIndex: 1,
          lastPlanetIndex: 1,
          portalPosition: new Vector3(800, 600, 0),
          resetCounter: 0,
          settings: { cameraMode: 'ship', sfxVolume: 1.0, musicVolume: 1.0 },
        } as unknown as GameState;
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state0),
        );
        (useGameStore as any).__mockState = state0;

        const { rerender } = renderHook(() =>
          useCameraEffects({ spaceshipRef: rotatedSpaceshipRef, systemRef: shipSystemRef }),
        );

        const state1 = { ...state0, resetCounter: 1 } as unknown as GameState;
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state1),
        );
        (useGameStore as any).__mockState = state1;

        rerender();
        frameCallback({} as unknown as FiberType.RootState, 0.016);

        expect(cameraWithAspect.position.z).toBeGreaterThan(CAMERA_CONFIG_SHIP.dist);
        expectPointInFrame(cameraWithAspect, distantTarget);
      }
    }
  });

  it('should clamp camera zoom-out at CAMERA_MAX_DIST and keep the Spaceship in frame across all modes', () => {
    const modes: Array<'heliocentric' | 'aligned' | 'ship'> = ['heliocentric', 'aligned', 'ship'];

    for (const cameraMode of modes) {
      const extremelyFarTarget = new Vector3(25000, 18000, 0);
      const shipPosition = new Vector3(100, 100, 0);
      const extremeSystemRef = {
        current: {
          planets: [
            { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
            { id: 'p1', position: shipPosition.clone(), atmosphereRadius: 20 },
            { id: 'p2', position: extremelyFarTarget, atmosphereRadius: 20 },
          ],
          counter: 1,
        },
      } as unknown as RefObject<SystemRefData>;
      const extremeSpaceshipRef = {
        current: {
          position: shipPosition.clone(),
          quaternion: new Quaternion(),
          userData: { resetCounter: 1 },
        },
      } as unknown as RefObject<Mesh>;
      const updateProjectionMatrix = vi.fn();
      const cameraWithAspect = {
        position: new Vector3(),
        up: new Vector3(0, 1, 0),
        aspect: 16 / 9,
        far: CAMERA_FAR,
        lookAt: vi.fn(),
        updateProjectionMatrix,
      };
      vi.mocked(useThree).mockReturnValue({
        camera: cameraWithAspect,
      } as unknown as FiberType.RootState);

      const offscreenTargetRef = {
        current: {
          visible: false,
          normalizedDeviceX: 0,
          normalizedDeviceY: 0,
          angleRadians: 0,
          distance: 0,
          isPortal: false,
        },
      } as RefObject<OffscreenTargetIndicatorState>;

      const state0 = {
        annihilatedPlanets: new Set<number>(),
        gameOver: false,
        gameStarted: true,
        isFinishing: false,
        isLoadingLevel: false,
        orbitingPlanetIndex: 1,
        lastPlanetIndex: 1,
        portalPosition: new Vector3(30000, 22000, 0),
        resetCounter: 0,
        settings: { cameraMode, sfxVolume: 1.0, musicVolume: 1.0 },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state0),
      );
      (useGameStore as any).__mockState = state0;

      const { rerender } = renderHook(() =>
        useCameraEffects({
          spaceshipRef: extremeSpaceshipRef,
          systemRef: extremeSystemRef,
          offscreenTargetRef,
        }),
      );

      const state1 = { ...state0, resetCounter: 1 } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state1),
      );
      (useGameStore as any).__mockState = state1;

      rerender();
      frameCallback({} as unknown as FiberType.RootState, 0.016);

      // camera distance is capped at CAMERA_MAX_DIST
      expect(cameraWithAspect.position.z).toBeLessThanOrEqual(CAMERA_MAX_DIST);
      // Spaceship stays inside the viewport even when next target is far outside
      expectPointInFrame(cameraWithAspect, shipPosition);
      // far plane always clears the ecliptic plane and deep background margin
      expect(cameraWithAspect.far).toBeGreaterThanOrEqual(
        Math.max(CAMERA_FAR, cameraWithAspect.position.z + CAMERA_FAR_DEPTH_MARGIN),
      );
      // heliocentric mode still leans toward the distant target instead of centering strictly on ship
      if (cameraMode === 'heliocentric') {
        expect(cameraWithAspect.position.x).toBeGreaterThan(shipPosition.x);
        expect(cameraWithAspect.position.y).toBeGreaterThan(shipPosition.y);
      }
      // offscreen indicator reports the distant planet target
      expect(offscreenTargetRef.current.visible).toBe(true);
      expect(offscreenTargetRef.current.isPortal).toBe(false);
      expect(offscreenTargetRef.current.distance).toBeCloseTo(
        shipPosition.distanceTo(extremelyFarTarget),
        1,
      );
      expect(Number.isFinite(offscreenTargetRef.current.angleRadians)).toBe(true);
    }
  });

  it('should hide offscreen target indicator when on-screen or during non-playing states and mark portal targets', () => {
    const portalPosition = new Vector3(30000, 0, 0);
    const shipPosition = new Vector3(0, 0, 0);
    const portalSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
          { id: 'p1', position: new Vector3(0, 0, 0), atmosphereRadius: 20 },
        ],
        counter: 1,
      },
    } as unknown as RefObject<SystemRefData>;
    const portalSpaceshipRef = {
      current: {
        position: shipPosition.clone(),
        quaternion: new Quaternion(),
        userData: { resetCounter: 1 },
      },
    } as unknown as RefObject<Mesh>;
    const cameraWithAspect = {
      position: new Vector3(),
      up: new Vector3(0, 1, 0),
      aspect: 16 / 9,
      far: CAMERA_FAR,
      lookAt: vi.fn(),
    };
    vi.mocked(useThree).mockReturnValue({
      camera: cameraWithAspect,
    } as unknown as FiberType.RootState);

    const offscreenTargetRef = {
      current: {
        visible: false,
        normalizedDeviceX: 0,
        normalizedDeviceY: 0,
        angleRadians: 0,
        distance: 0,
        isPortal: false,
      },
    } as RefObject<OffscreenTargetIndicatorState>;

    const baseState = {
      annihilatedPlanets: new Set<number>([1]),
      gameOver: false,
      gameStarted: true,
      isFinishing: false,
      isLoadingLevel: false,
      orbitingPlanetIndex: null,
      lastPlanetIndex: 1,
      portalPosition,
      resetCounter: 1,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(baseState),
    );
    (useGameStore as any).__mockState = baseState;

    renderHook(() =>
      useCameraEffects({
        spaceshipRef: portalSpaceshipRef,
        systemRef: portalSystemRef,
        offscreenTargetRef,
      }),
    );

    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(offscreenTargetRef.current.visible).toBe(true);
    expect(offscreenTargetRef.current.isPortal).toBe(true);
    expect(offscreenTargetRef.current.angleRadians).toBeCloseTo(0, 4);

    // hidden on start screen, loading, game over, and finish screens
    const hiddenOverrides: Array<Partial<GameState>> = [
      { gameStarted: false },
      { isLoadingLevel: true },
      { gameOver: true },
      { isFinishing: true },
    ];
    for (const override of hiddenOverrides) {
      const nextState = { ...baseState, ...override } as GameState;
      (useGameStore as any).__mockState = nextState;
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(offscreenTargetRef.current.visible).toBe(false);
    }

    // hidden when target is inside the visible viewport
    const closeState = {
      ...baseState,
      portalPosition: new Vector3(120, 0, 0),
    } as GameState;
    (useGameStore as any).__mockState = closeState;
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(offscreenTargetRef.current.visible).toBe(false);
  });

  it('should zoom out proportionally with Spaceship velocity across all camera modes', () => {
    const modes: Array<'heliocentric' | 'aligned' | 'ship'> = ['heliocentric', 'aligned', 'ship'];
    const intermediateVelocity =
      (CAMERA_SPEED_ZOOM_MIN_VELOCITY + CAMERA_SPEED_ZOOM_MAX_VELOCITY) / 2;

    for (const cameraMode of modes) {
      const measureDistanceAtVelocity = (velocity: number, resetCounterValue: number): number => {
        const cameraWithAspect = {
          position: new Vector3(),
          up: new Vector3(0, 1, 0),
          aspect: 16 / 9,
          far: CAMERA_FAR,
          lookAt: vi.fn(),
        };
        vi.mocked(useThree).mockReturnValue({
          camera: cameraWithAspect,
        } as unknown as FiberType.RootState);

        const localSpaceshipRef = {
          current: {
            position: new Vector3(50, 0, 0),
            quaternion: new Quaternion(),
            userData: { resetCounter: resetCounterValue },
          },
        } as unknown as RefObject<Mesh>;
        const localSystemRef = {
          current: {
            planets: [
              { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
              { id: 'p1', position: new Vector3(0, 100, 0), atmosphereRadius: 20 },
            ],
            counter: resetCounterValue,
          },
        } as unknown as RefObject<SystemRefData>;

        const state0 = {
          annihilatedPlanets: new Set<number>(),
          isFinishing: false,
          portalPosition: new Vector3(0, 500, 0),
          resetCounter: resetCounterValue - 1,
          velocity,
          settings: { cameraMode, sfxVolume: 1.0, musicVolume: 1.0 },
        } as unknown as GameState;
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state0),
        );
        (useGameStore as any).__mockState = state0;

        const { rerender } = renderHook(() =>
          useCameraEffects({ spaceshipRef: localSpaceshipRef, systemRef: localSystemRef }),
        );

        const state1 = { ...state0, resetCounter: resetCounterValue } as unknown as GameState;
        vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
          selector(state1),
        );
        (useGameStore as any).__mockState = state1;

        rerender();
        frameCallback({} as unknown as FiberType.RootState, 0.016);
        return cameraWithAspect.position.z;
      };

      const minVelocityDistance = measureDistanceAtVelocity(CAMERA_SPEED_ZOOM_MIN_VELOCITY, 1);
      const midVelocityDistance = measureDistanceAtVelocity(intermediateVelocity, 2);
      const maxVelocityDistance = measureDistanceAtVelocity(CAMERA_SPEED_ZOOM_MAX_VELOCITY, 3);

      expect(midVelocityDistance).toBeCloseTo(
        minVelocityDistance + CAMERA_SPEED_ZOOM_MAX_ADD_DIST / 2,
        1,
      );
      expect(maxVelocityDistance).toBeCloseTo(
        minVelocityDistance + CAMERA_SPEED_ZOOM_MAX_ADD_DIST,
        1,
      );
      expect(midVelocityDistance).toBeGreaterThan(minVelocityDistance);
      expect(maxVelocityDistance).toBeGreaterThan(midVelocityDistance);
    }
  });

  it('should apply no speed zoom-out at or below CAMERA_SPEED_ZOOM_MIN_VELOCITY', () => {
    const measureShipDistance = (velocity: number, resetCounterValue: number): number => {
      const cameraWithAspect = {
        position: new Vector3(),
        up: new Vector3(0, 1, 0),
        aspect: 16 / 9,
        far: CAMERA_FAR,
        lookAt: vi.fn(),
      };
      vi.mocked(useThree).mockReturnValue({
        camera: cameraWithAspect,
      } as unknown as FiberType.RootState);

      const localSpaceshipRef = {
        current: {
          position: new Vector3(50, 0, 0),
          quaternion: new Quaternion(),
          userData: { resetCounter: resetCounterValue },
        },
      } as unknown as RefObject<Mesh>;
      const localSystemRef = {
        current: {
          planets: [
            { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
            { id: 'p1', position: new Vector3(0, 100, 0), atmosphereRadius: 20 },
          ],
          counter: resetCounterValue,
        },
      } as unknown as RefObject<SystemRefData>;

      const state0 = {
        annihilatedPlanets: new Set<number>(),
        isFinishing: false,
        portalPosition: new Vector3(0, 500, 0),
        resetCounter: resetCounterValue - 1,
        velocity,
        settings: { cameraMode: 'ship', sfxVolume: 1.0, musicVolume: 1.0 },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state0),
      );
      (useGameStore as any).__mockState = state0;

      const { rerender } = renderHook(() =>
        useCameraEffects({ spaceshipRef: localSpaceshipRef, systemRef: localSystemRef }),
      );

      const state1 = { ...state0, resetCounter: resetCounterValue } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state1),
      );
      (useGameStore as any).__mockState = state1;

      rerender();
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      return cameraWithAspect.position.z;
    };

    const zeroVelocityDistance = measureShipDistance(0, 1);
    const minVelocityDistance = measureShipDistance(CAMERA_SPEED_ZOOM_MIN_VELOCITY, 2);

    expect(zeroVelocityDistance).toBeCloseTo(CAMERA_CONFIG_SHIP.dist, 1);
    expect(minVelocityDistance).toBeCloseTo(zeroVelocityDistance, 1);
  });

  it('should clamp speed zoom offset above max velocity and never exceed CAMERA_MAX_DIST', () => {
    const measureShipDistance = (
      velocity: number,
      targetPosition: Vector3,
      resetCounterValue: number,
    ): number => {
      const cameraWithAspect = {
        position: new Vector3(),
        up: new Vector3(0, 1, 0),
        aspect: 16 / 9,
        far: CAMERA_FAR,
        lookAt: vi.fn(),
      };
      vi.mocked(useThree).mockReturnValue({
        camera: cameraWithAspect,
      } as unknown as FiberType.RootState);

      const localSpaceshipRef = {
        current: {
          position: new Vector3(50, 0, 0),
          quaternion: new Quaternion(),
          userData: { resetCounter: resetCounterValue },
        },
      } as unknown as RefObject<Mesh>;
      const localSystemRef = {
        current: {
          planets: [
            { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
            { id: 'p1', position: targetPosition, atmosphereRadius: 20 },
          ],
          counter: resetCounterValue,
        },
      } as unknown as RefObject<SystemRefData>;

      const state0 = {
        annihilatedPlanets: new Set<number>(),
        isFinishing: false,
        portalPosition: new Vector3(0, 500, 0),
        resetCounter: resetCounterValue - 1,
        velocity,
        settings: { cameraMode: 'ship', sfxVolume: 1.0, musicVolume: 1.0 },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state0),
      );
      (useGameStore as any).__mockState = state0;

      const { rerender } = renderHook(() =>
        useCameraEffects({ spaceshipRef: localSpaceshipRef, systemRef: localSystemRef }),
      );

      const state1 = { ...state0, resetCounter: resetCounterValue } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state1),
      );
      (useGameStore as any).__mockState = state1;

      rerender();
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      return cameraWithAspect.position.z;
    };

    const atMaxVelocity = measureShipDistance(
      CAMERA_SPEED_ZOOM_MAX_VELOCITY,
      new Vector3(0, 100, 0),
      1,
    );
    const aboveMaxVelocity = measureShipDistance(
      CAMERA_SPEED_ZOOM_MAX_VELOCITY + 500,
      new Vector3(0, 100, 0),
      2,
    );
    const farTargetAtMaxVelocity = measureShipDistance(
      CAMERA_SPEED_ZOOM_MAX_VELOCITY + 500,
      new Vector3(25000, 18000, 0),
      3,
    );

    expect(aboveMaxVelocity).toBeCloseTo(atMaxVelocity, 1);
    expect(farTargetAtMaxVelocity).toBeLessThanOrEqual(CAMERA_MAX_DIST);
  });

  it('should slowly lerp speed zoom offset on sudden velocity spikes without swinging', () => {
    const cameraWithAspect = {
      position: new Vector3(),
      up: new Vector3(0, 1, 0),
      aspect: 16 / 9,
      far: CAMERA_FAR,
      lookAt: vi.fn(),
    };
    vi.mocked(useThree).mockReturnValue({
      camera: cameraWithAspect,
    } as unknown as FiberType.RootState);

    const localSpaceshipRef = {
      current: {
        position: new Vector3(50, 0, 0),
        quaternion: new Quaternion(),
        userData: { resetCounter: 1 },
      },
    } as unknown as RefObject<Mesh>;
    const localSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
          { id: 'p1', position: new Vector3(0, 100, 0), atmosphereRadius: 20 },
        ],
        counter: 1,
      },
    } as unknown as RefObject<SystemRefData>;

    const state0 = {
      annihilatedPlanets: new Set<number>(),
      isFinishing: false,
      portalPosition: new Vector3(0, 500, 0),
      resetCounter: 0,
      velocity: CAMERA_SPEED_ZOOM_MIN_VELOCITY,
      settings: { cameraMode: 'ship', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state0),
    );
    (useGameStore as any).__mockState = state0;

    const { rerender } = renderHook(() =>
      useCameraEffects({ spaceshipRef: localSpaceshipRef, systemRef: localSystemRef }),
    );

    // snap baseline distance on level load at minimum velocity
    const baselineState = { ...state0, resetCounter: 1 } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(baselineState),
    );
    (useGameStore as any).__mockState = baselineState;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    const baselineDistance = cameraWithAspect.position.z;

    // spike velocity mid-level without changing resetCounter
    const spikedState = {
      ...baselineState,
      velocity: CAMERA_SPEED_ZOOM_MAX_VELOCITY,
    } as unknown as GameState;
    (useGameStore as any).__mockState = spikedState;

    frameCallback({} as unknown as FiberType.RootState, 0.016);
    const oneFrameDelta = cameraWithAspect.position.z - baselineDistance;

    // first frame moves only a tiny fraction proportional to CAMERA_SPEED_ZOOM_SMOOTHING
    expect(oneFrameDelta).toBeGreaterThan(0);
    expect(oneFrameDelta).toBeLessThan(CAMERA_SPEED_ZOOM_MAX_ADD_DIST * 0.1);
    expect(oneFrameDelta).toBeLessThan(
      CAMERA_SPEED_ZOOM_MAX_ADD_DIST * CAMERA_SPEED_ZOOM_SMOOTHING,
    );

    // converges smoothly over time to the full speed zoom offset
    for (let frameIndex = 0; frameIndex < 600; frameIndex++) {
      frameCallback({} as unknown as FiberType.RootState, 0.016);
    }
    expect(cameraWithAspect.position.z).toBeCloseTo(
      baselineDistance + CAMERA_SPEED_ZOOM_MAX_ADD_DIST,
      0,
    );
  });

  it('should publish projected Spaceship NDC including rotated camera modes', () => {
    const cameraWithAspect = {
      position: new Vector3(),
      up: new Vector3(0, 1, 0),
      aspect: 16 / 9,
      lookAt: vi.fn(),
    };
    vi.mocked(useThree).mockReturnValue({
      camera: cameraWithAspect,
    } as unknown as FiberType.RootState);

    const localSpaceshipRef = {
      current: {
        position: new Vector3(100, 0, 0),
        quaternion: new Quaternion(),
        userData: { resetCounter: 1 },
      },
    } as unknown as RefObject<Mesh>;
    const localSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(0, 0, 0), atmosphereRadius: 0 },
          { id: 'p1', position: new Vector3(-100, 0, 0), atmosphereRadius: 20 },
        ],
        counter: 1,
      },
    } as unknown as RefObject<SystemRefData>;
    const spaceshipScreenPositionRef: RefObject<SpaceshipScreenPositionState> = {
      current: {
        visible: false,
        normalizedDeviceX: 0,
        normalizedDeviceY: 0,
      },
    };

    // align camera 'up' along +X so the Spaceship at (+100, 0) projects toward the top edge
    const state0 = {
      annihilatedPlanets: new Set<number>(),
      gameStarted: true,
      isLoadingLevel: false,
      isDying: false,
      isFinishing: false,
      gameOver: false,
      portalPosition: new Vector3(500, 0, 0),
      resetCounter: 0,
      settings: { cameraMode: 'aligned', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state0),
    );
    (useGameStore as any).__mockState = state0;

    const { rerender } = renderHook(() =>
      useCameraEffects({
        spaceshipRef: localSpaceshipRef,
        systemRef: localSystemRef,
        spaceshipScreenPositionRef,
      }),
    );

    const activeState = { ...state0, resetCounter: 1 } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(activeState),
    );
    (useGameStore as any).__mockState = activeState;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    const halfHeight = cameraWithAspect.position.z * Math.tan((CAMERA_FOV * Math.PI) / 360);
    const halfWidth = halfHeight * cameraWithAspect.aspect;
    const expectedDeltaX = localSpaceshipRef.current.position.x - cameraWithAspect.position.x;
    const expectedDeltaY = localSpaceshipRef.current.position.y - cameraWithAspect.position.y;
    const expectedLocalHorizontalOffset =
      expectedDeltaX * cameraWithAspect.up.y - expectedDeltaY * cameraWithAspect.up.x;
    const expectedLocalVerticalOffset =
      expectedDeltaX * cameraWithAspect.up.x + expectedDeltaY * cameraWithAspect.up.y;

    expect(spaceshipScreenPositionRef.current.visible).toBe(true);
    expect(spaceshipScreenPositionRef.current.normalizedDeviceX).toBeCloseTo(
      expectedLocalHorizontalOffset / halfWidth,
      4,
    );
    expect(spaceshipScreenPositionRef.current.normalizedDeviceY).toBeCloseTo(
      expectedLocalVerticalOffset / halfHeight,
      4,
    );
    expect(spaceshipScreenPositionRef.current.normalizedDeviceY).toBeGreaterThan(0);
  });

  it.each([
    {
      gameStarted: false,
      isLoadingLevel: false,
      isDying: false,
      isFinishing: false,
      gameOver: false,
    },
    {
      gameStarted: true,
      isLoadingLevel: true,
      isDying: false,
      isFinishing: false,
      gameOver: false,
    },
    {
      gameStarted: true,
      isLoadingLevel: false,
      isDying: true,
      isFinishing: false,
      gameOver: false,
    },
    {
      gameStarted: true,
      isLoadingLevel: false,
      isDying: false,
      isFinishing: true,
      gameOver: false,
    },
    {
      gameStarted: true,
      isLoadingLevel: false,
      isDying: false,
      isFinishing: false,
      gameOver: true,
    },
  ])('should mark Spaceship screen position invisible for inactive state %j', (flags) => {
    const spaceshipScreenPositionRef: RefObject<SpaceshipScreenPositionState> = {
      current: {
        visible: true,
        normalizedDeviceX: 0.25,
        normalizedDeviceY: 0.9,
      },
    };

    const state = {
      annihilatedPlanets: new Set<number>(),
      portalPosition: new Vector3(0, 500, 0),
      resetCounter: 1,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
      ...flags,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    (useGameStore as any).__mockState = state;

    renderHook(() =>
      useCameraEffects({
        spaceshipRef,
        systemRef,
        spaceshipScreenPositionRef,
      }),
    );
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(spaceshipScreenPositionRef.current.visible).toBe(false);
  });

  it('should convert 60 FPS smoothing factors into frame-rate-independent alphas', () => {
    const baseAlpha = 0.06;
    expect(computeFrameRateIndependentAlpha(baseAlpha, 1 / 60)).toBeCloseTo(baseAlpha, 8);
    expect(computeFrameRateIndependentAlpha(0, 0.05)).toBe(0);
    expect(computeFrameRateIndependentAlpha(1, 0.008)).toBe(1);

    // two 120 Hz steps must yield the exact same decay as one 60 Hz step
    const alpha120 = computeFrameRateIndependentAlpha(baseAlpha, 1 / 120);
    const remainingAfterTwo120Steps = (1 - alpha120) ** 2;
    expect(1 - remainingAfterTwo120Steps).toBeCloseTo(baseAlpha, 8);

    // one 30 Hz step must yield the exact same decay as two 60 Hz steps
    const alpha30 = computeFrameRateIndependentAlpha(baseAlpha, 1 / 30);
    expect(alpha30).toBeCloseTo(1 - (1 - baseAlpha) ** 2, 8);
  });

  it('should interpolate systemRef portalPosition using physicsAlpha instead of reading the throttled store snapshot', () => {
    const interpolatedSystemRef = {
      current: {
        planets: [{ isSun: true, position: new Vector3(0, 0, 0) }],
        counter: 1,
        isFixedTimestepDriven: true,
        physicsAlpha: 0.5,
        portalPosition: new Vector3(0, 200, 0),
        previousPortalPosition: new Vector3(0, 100, 0),
        previousPlanetPositions: [new Vector3(0, 0, 0)],
      },
    } as unknown as RefObject<SystemRefData>;

    const interpolatedShipRef = {
      current: {
        position: new Vector3(0, 50, 0),
        quaternion: new Quaternion(),
        userData: { resetCounter: 1 },
      },
    } as unknown as RefObject<Mesh>;

    const state = {
      annihilatedPlanets: new Set<number>(),
      isFinishing: false,
      // stale 15 Hz store portal position intentionally far away from live ref
      portalPosition: new Vector3(0, 9999, 0),
      resetCounter: 1,
      settings: { cameraMode: 'heliocentric', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    (useGameStore as any).__mockState = state;

    const { rerender } = renderHook(() =>
      useCameraEffects({ spaceshipRef: interpolatedShipRef, systemRef: interpolatedSystemRef }),
    );
    // force snap on first frame using interpolated portal at (0, 150, 0)
    const nextState = { ...state, resetCounter: 2 } as unknown as GameState;
    interpolatedSystemRef.current.counter = 2;
    interpolatedShipRef.current!.userData.resetCounter = 2;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(nextState),
    );
    (useGameStore as any).__mockState = nextState;

    rerender();
    frameCallback({} as unknown as FiberType.RootState, 1 / 60);

    // midpoint of ship (0, 50) and interpolated portal (0, 150) is (0, 100)
    expect(mockCamera.position.x).toBeCloseTo(0, 5);
    expect(mockCamera.position.y).toBeCloseTo(100, 5);
  });

  it('subscribes only to settings.cameraMode rather than the full settings object', () => {
    const capturedSelectors: Array<(state: GameState) => unknown> = [];
    const baseState = {
      resetCounter: 0,
      settings: {
        cameraMode: 'heliocentric' as const,
        sfxVolume: 1.0,
        musicVolume: 1.0,
        detailLevel: 'high' as const,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) => {
      capturedSelectors.push(selector);
      return selector(baseState);
    });
    (useGameStore as any).__mockState = baseState;

    renderHook(() =>
      useCameraEffects({
        spaceshipRef: { current: null },
        systemRef,
      }),
    );

    const unrelatedSettingsChange = {
      ...baseState,
      settings: {
        ...baseState.settings,
        sfxVolume: 0.2,
        detailLevel: 'low' as const,
      },
    } as unknown as GameState;
    const cameraModeChange = {
      ...baseState,
      settings: {
        ...baseState.settings,
        cameraMode: 'aligned' as const,
      },
    } as unknown as GameState;

    // every selector must stay unchanged on unrelated settings updates
    for (const selector of capturedSelectors) {
      expect(Object.is(selector(unrelatedSettingsChange), selector(baseState))).toBe(true);
    }
    // cameraMode selector must react when cameraMode changes
    expect(
      capturedSelectors.some(
        (selector) => !Object.is(selector(cameraModeChange), selector(baseState)),
      ),
    ).toBe(true);
  });
});
