import type * as FiberType from '@react-three/fiber';
import { type RenderCallback, useFrame } from '@react-three/fiber';
import { act, renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import {
  Color,
  type Group,
  type Mesh,
  type MeshBasicMaterial,
  MeshStandardMaterial,
  ShaderMaterial,
  Vector3,
} from 'three';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { GAME_OVER_SCREEN_TRANSITION_DIE_DELAY } from '../components/ui/game-over-screen.config';
import {
  calculateAnnihilationConeParameters,
  calculateShockwaveExpansionDuration,
} from '../entities/shockwave';
import {
  SHOCKWAVE_CONE_EDGE_SOFTNESS,
  SHOCKWAVE_CONE_MIST_OPACITY,
  SHOCKWAVE_MAX_SCALE,
  SHOCKWAVE_SPACESHIP_EXPANSION_DURATION,
} from '../entities/shockwave.config';
import type { SystemRefData } from '../entities/solar-system';
import { SPACESHIP_BOOST_EFFECT_DURATION } from '../entities/spaceship.config';
import { type GameState, useGameStore } from '../store';
import { useSpaceshipEffects } from './use-spaceship-effects';

// Mock @react-three/fiber
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

// Mock Store
vi.mock('../store', () => {
  const storeFn = vi.fn();
  // biome-ignore lint/suspicious/noExplicitAny: test mock for Zustand store getState
  (storeFn as any).getState = vi.fn(() => (storeFn as any).__mockState || {});
  return { useGameStore: storeFn };
});

describe('useSpaceshipEffects', () => {
  let frameCallback: RenderCallback;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFrame).mockImplementation((cb: RenderCallback) => {
      frameCallback = cb;
      return null;
    });

    // Default store state
    const __stateDef = {
      gameStarted: true,
      isDying: false,
      isSpaceshipAnnihilated: false,
      isFinishing: false,
      gameOver: false,
      levelFinished: false,
      isStarting: false,
      triggerGameOver: vi.fn(),
      gameOverReason: '',
      laserEvent: null,
      orbitingPlanetIndex: null,
      setVelocity: vi.fn(),
      setDistToSun: vi.fn(),
      settingsMenuOpen: false,
      settings: { shaders: 'advanced', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__stateDef),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = __stateDef;
  });

  const posRef = { current: new Vector3() };
  const velRef = { current: new Vector3(10, 0, 0) };
  const systemRef = {
    current: {
      planets: [{ isSun: true, position: new Vector3() }],
      counter: 0,
      portalPosition: new Vector3(100, 0, 0),
      portalDist: 100,
      shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
    },
  } as unknown as RefObject<SystemRefData>;

  const spaceshipRef = {
    current: { position: new Vector3(), scale: { set: vi.fn() }, quaternion: { slerp: vi.fn() } },
  } as unknown as RefObject<Mesh | null>;
  const currentOrbitRadiusRef = { current: null } as RefObject<number | null>;
  const triggerBoostRef = { current: false } as RefObject<boolean>;

  it('should update spaceship position to match posRef', () => {
    posRef.current.set(123, 456, 0);
    renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(spaceshipRef.current?.position.x).toBe(123);
    expect(spaceshipRef.current?.position.y).toBe(456);
  });

  it('should keep spaceship scale constant and drive afterburner plumes and boost refs during boost', () => {
    triggerBoostRef.current = true;
    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const mockPlumesGroup = { visible: false, scale: { set: vi.fn() } } as unknown as Group;
    const mockOuterMaterial = { opacity: 0 } as unknown as MeshBasicMaterial;
    const mockInnerMaterial = { opacity: 0 } as unknown as MeshBasicMaterial;
    result.current.boostPlumesGroupRef.current = mockPlumesGroup;
    result.current.boostPlumeOuterMaterialRef.current = mockOuterMaterial;
    result.current.boostPlumeInnerMaterialRef.current = mockInnerMaterial;
    const initialBoostEventCount = result.current.boostEventCounterRef.current;

    // first frame triggers boost
    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(result.current.boostEventCounterRef.current).toBe(initialBoostEventCount + 1);
    expect(result.current.boostIntensityRef.current).toBeGreaterThan(0);
    expect(mockPlumesGroup.visible).toBe(true);
    expect(mockOuterMaterial.opacity).toBeGreaterThan(0);
    expect(mockInnerMaterial.opacity).toBeGreaterThan(0);

    // mid-boost frame keeps hull scale strictly at (1, 1, 1)
    frameCallback({} as unknown as FiberType.RootState, SPACESHIP_BOOST_EFFECT_DURATION * 0.5);

    const scaleSetMock = spaceshipRef.current?.scale.set as unknown as Mock;
    const lastCall = scaleSetMock.mock.calls[scaleSetMock.mock.calls.length - 1];
    expect(lastCall).toEqual([1, 1, 1]);

    // advance past boost duration and step once more to execute the idle-hide transition
    frameCallback({} as unknown as FiberType.RootState, SPACESHIP_BOOST_EFFECT_DURATION);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(result.current.boostIntensityRef.current).toBe(0);
    expect(mockPlumesGroup.visible).toBe(false);
    expect(mockOuterMaterial.opacity).toBe(0);
    expect(mockInnerMaterial.opacity).toBe(0);
  });

  it('should hide spaceship when level is finished', () => {
    const __state1 = {
      levelFinished: true,
      gameStarted: true,
      settingsMenuOpen: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state1),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = __state1;

    renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const ship = spaceshipRef.current as Mesh;
    ship.visible = true;

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(ship.visible).toBe(false);
  });

  it('should hide spaceship immediately when isFinishing is true', () => {
    const __state2 = {
      isFinishing: true,
      gameStarted: true,
      settingsMenuOpen: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state2),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = __state2;

    renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const ship = spaceshipRef.current as Mesh;
    ship.visible = true;

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(ship.visible).toBe(false);
  });

  it('should trigger laser beam visualization on laserEvent', () => {
    vi.useFakeTimers();
    let laserEventObj: { targetIndex: number } | null = null;
    const __state3 = {
      gameStarted: true,
      get laserEvent() {
        return laserEventObj;
      },
      settingsMenuOpen: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state3),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = __state3;

    const { result, rerender } = renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    // Initially null
    expect(result.current.laserPoints).toBeNull();

    // Trigger laser event
    laserEventObj = { targetIndex: 0 };
    act(() => {
      rerender();
    });

    expect(result.current.laserPoints).not.toBeNull();
    act(() => {
      vi.runAllTimers();
    });
    expect(result.current.laserPoints).toBeNull();
    vi.useRealTimers();
  });

  it('should play shockwave animation during dying sequence', () => {
    const __state4 = {
      isDying: true,
      gameOver: false,
      gameStarted: true,
      settingsMenuOpen: false,
      sunStatus: 'supernova_expanding',
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state4),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = __state4;

    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    // Start with a tiny opacity so it drains immediately on one frame
    const sw = {
      visible: false,
      position: new Vector3(),
      scale: { addScaledVector: vi.fn(), set: vi.fn() },
      material: { opacity: 0.001 },
    };
    if (result.current.shockwaveRef) {
      (result.current.shockwaveRef as RefObject<unknown>).current = sw;
    }

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.5); // Provide delta

    expect(sw.visible).toBe(true);
    expect(spaceshipRef.current?.visible).toBe(false);
  });

  it('should keep fallback shockwave anchored at origin during dying sequence', () => {
    const localPosRef = { current: new Vector3(10, 20, 0) };
    const localVelRef = { current: new Vector3(300, 0, 0) };
    const dyingState = {
      isDying: true,
      gameOver: false,
      gameStarted: true,
      settingsMenuOpen: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(dyingState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = dyingState;

    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef: localPosRef,
        velRef: localVelRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const shockwaveMock = {
      visible: false,
      position: new Vector3(),
      scale: { addScaledVector: vi.fn(), set: vi.fn() },
      material: { opacity: 1.0 },
    };
    if (result.current.shockwaveRef) {
      (result.current.shockwaveRef as RefObject<unknown>).current = shockwaveMock;
    }

    frameCallback({} as unknown as FiberType.RootState, 0.02);
    expect(shockwaveMock.position.x).toBe(10);
    expect(shockwaveMock.position.y).toBe(20);
  });

  it('should orient anchored shader shockwave cone toward velocity and sweep progress/opacity', () => {
    const localPosRef = { current: new Vector3(5, 15, 0) };
    const localVelRef = { current: new Vector3(0, 400, 0) };
    const dyingState = {
      isDying: true,
      gameOver: false,
      gameStarted: true,
      settingsMenuOpen: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(dyingState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = dyingState;

    const emitAnnihilationDebris = vi.fn();
    const localSystemRef = {
      current: {
        ...systemRef.current,
        emitAnnihilationDebris,
      },
    } as unknown as RefObject<SystemRefData>;

    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef: localPosRef,
        velRef: localVelRef,
        systemRef: localSystemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const shaderMaterial = new ShaderMaterial({
      uniforms: {
        uColor: { value: new Color('#00ffff') },
        uProgress: { value: 0 },
        uInnerProgress: { value: 0 },
        uOpacity: { value: 1.0 },
        uConeHalfAngle: { value: Math.PI },
        uConeSoftness: { value: SHOCKWAVE_CONE_EDGE_SOFTNESS },
        uSeed: { value: 0 },
      },
    });
    const shockwaveMock = {
      visible: false,
      position: new Vector3(),
      rotation: { z: 0 },
      scale: new Vector3(1, 1, 1),
      material: shaderMaterial,
    };
    if (result.current.shockwaveRef) {
      (result.current.shockwaveRef as RefObject<unknown>).current = shockwaveMock;
    }

    const delta = 0.02;
    frameCallback({} as unknown as FiberType.RootState, delta);

    const expectedConeParameters = calculateAnnihilationConeParameters(400);
    const expectedConeReach = SHOCKWAVE_MAX_SCALE * expectedConeParameters.coneLengthMultiplier;
    const expectedExpansionDuration = calculateShockwaveExpansionDuration(
      expectedConeReach,
      400,
      SHOCKWAVE_SPACESHIP_EXPANSION_DURATION,
    );

    expect(shockwaveMock.visible).toBe(true);
    expect(shockwaveMock.rotation.z).toBeCloseTo(Math.PI / 2, 5);
    expect(shockwaveMock.scale.x).toBeGreaterThan(SHOCKWAVE_MAX_SCALE);
    expect(shaderMaterial.uniforms.uConeHalfAngle.value).toBeLessThan(Math.PI);
    expect(shaderMaterial.uniforms.uProgress.value).toBeCloseTo(
      delta / expectedExpansionDuration,
      4,
    );
    expect(shaderMaterial.uniforms.uInnerProgress.value).toBe(0);
    expect(shaderMaterial.uniforms.uOpacity.value).toBeLessThanOrEqual(SHOCKWAVE_CONE_MIST_OPACITY);
    expect(shockwaveMock.position.x).toBe(5);
    expect(shockwaveMock.position.y).toBe(15);
    expect(emitAnnihilationDebris).toHaveBeenCalledTimes(1);
    expect(emitAnnihilationDebris.mock.calls[0][9]).toBe('spaceship');

    // advancing past half of expansion starts fading out from the origin
    for (let stepIndex = 0; stepIndex < 10; stepIndex++) {
      frameCallback({} as unknown as FiberType.RootState, delta);
    }
    expect(shaderMaterial.uniforms.uInnerProgress.value).toBeGreaterThan(0);
  });

  it('should hide shader shockwave and stop drifting once fade completes', () => {
    const localPosRef = { current: new Vector3(0, 0, 0) };
    const localVelRef = { current: new Vector3(200, 0, 0) };
    const dyingState = {
      isDying: true,
      gameOver: false,
      gameStarted: true,
      settingsMenuOpen: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(dyingState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = dyingState;

    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef: localPosRef,
        velRef: localVelRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const shaderMaterial = new ShaderMaterial({
      uniforms: {
        uColor: { value: new Color('#00ffff') },
        uProgress: { value: 0 },
        uOpacity: { value: 1.0 },
        uConeHalfAngle: { value: Math.PI },
        uConeSoftness: { value: SHOCKWAVE_CONE_EDGE_SOFTNESS },
      },
    });
    const shockwaveMock = {
      visible: false,
      position: new Vector3(),
      rotation: { z: 0 },
      scale: new Vector3(1, 1, 1),
      material: shaderMaterial,
    };
    if (result.current.shockwaveRef) {
      (result.current.shockwaveRef as RefObject<unknown>).current = shockwaveMock;
    }

    // advance clamped frames until the full fade duration elapses
    const stepDelta = 0.03;
    const stepCount = Math.ceil(GAME_OVER_SCREEN_TRANSITION_DIE_DELAY / stepDelta) + 1;
    for (let stepIndex = 0; stepIndex < stepCount; stepIndex++) {
      frameCallback({} as unknown as FiberType.RootState, stepDelta);
    }

    expect(shockwaveMock.visible).toBe(false);
    expect(shaderMaterial.uniforms.uOpacity.value).toBe(0);

    const finalPositionX = shockwaveMock.position.x;
    frameCallback({} as unknown as FiberType.RootState, stepDelta);
    expect(shockwaveMock.position.x).toBe(finalPositionX);
  });

  it('should adjust emissive intensity based on proximity to planet (warming glow)', () => {
    const __state5 = {
      gameStarted: true,
      orbitingPlanetIndex: 1, // Will look at planets[1]
      settingsMenuOpen: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(__state5),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = __state5;

    systemRef.current.planets.push({
      id: 'p1',
      position: new Vector3(),
      atmosphereRadius: 50,
      crashRadius: 10,
      velocity: new Vector3(),
    } as unknown as SystemRefData['planets'][0]);

    currentOrbitRadiusRef.current = 20; // Between crash(10) and atmosphere(50)

    const mockMat = new MeshStandardMaterial();
    mockMat.emissiveIntensity = 0;
    const mockSpaceshipMesh = {
      material: mockMat,
      isMesh: true,
      traverse: vi.fn(function (this: Mesh, cb: (obj: Mesh) => void) {
        cb(this);
      }),
    } as unknown as Mesh;

    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    if (result.current.spaceshipMeshRef) {
      (result.current.spaceshipMeshRef as RefObject<unknown>).current = mockSpaceshipMesh;
    }

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(mockMat.emissiveIntensity).toBeGreaterThan(1.0); // Expect it to be boosted by the glow
  });

  it('should adjust orientation based on velocity', () => {
    renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef,
        spaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    // Ship has velocity (10, 0, 0)
    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(spaceshipRef.current?.quaternion.slerp).toHaveBeenCalled();
  });

  it('should orient along world velocity (local + planet) with smooth slerp when orbiting a moving planet', () => {
    const slerpMock = vi.fn();
    const localSpaceshipRef = {
      current: {
        position: new Vector3(),
        scale: { set: vi.fn() },
        quaternion: { slerp: slerpMock },
      },
    } as unknown as RefObject<Mesh | null>;
    const localVelRef = { current: new Vector3(0, 300, 0) };
    const localSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3(), velocity: new Vector3() },
          {
            isSun: false,
            isPlanet: true,
            position: new Vector3(100, 0, 0),
            velocity: new Vector3(200, 0, 0),
            atmosphereRadius: 50,
            crashRadius: 10,
          },
        ],
        counter: 0,
        portalPosition: new Vector3(300, 0, 0),
        portalDist: 300,
        shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
      },
    } as unknown as RefObject<SystemRefData>;

    const mockState = {
      gameStarted: true,
      isDying: false,
      isSpaceshipAnnihilated: false,
      isFinishing: false,
      gameOver: false,
      levelFinished: false,
      isStarting: false,
      orbitingPlanetIndex: 1,
      sunRadius: 15,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      settings: { shaders: 'advanced', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(mockState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = mockState;

    renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef: localVelRef,
        systemRef: localSystemRef,
        spaceshipRef: localSpaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(slerpMock).toHaveBeenCalledTimes(1);
    const [targetQuaternion, smoothingFactor] = slerpMock.mock.calls[0];
    // orbiting orientation aligns along world velocity (localVel + planetVel = (200, 300, 0))
    const expectedDirection = new Vector3(200, 300, 0).normalize();
    const forward = new Vector3(0, 1, 0).applyQuaternion(targetQuaternion);
    expect(forward.x).toBeCloseTo(expectedDirection.x, 5);
    expect(forward.y).toBeCloseTo(expectedDirection.y, 5);
    expect(smoothingFactor).toBeGreaterThan(0);
    expect(smoothingFactor).toBeLessThan(1.0);
  });

  it('should keep spaceship visible and skip shockwave during gameOver when not annihilated', () => {
    const emitAnnihilationDebris = vi.fn();
    const localSystemRef = {
      current: {
        planets: [{ isSun: true, position: new Vector3() }],
        counter: 0,
        portalPosition: new Vector3(100, 0, 0),
        portalDist: 100,
        shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
        emitAnnihilationDebris,
      },
    } as unknown as RefObject<SystemRefData>;
    const localSpaceshipRef = {
      current: {
        visible: false,
        position: new Vector3(),
        scale: { set: vi.fn() },
        quaternion: { slerp: vi.fn() },
      },
    } as unknown as RefObject<Mesh | null>;
    const localPosRef = { current: new Vector3(42, 24, 0) };

    const survivingGameOverState = {
      gameStarted: true,
      isDying: false,
      isSpaceshipAnnihilated: false,
      isFinishing: false,
      gameOver: true,
      levelFinished: false,
      isStarting: false,
      orbitingPlanetIndex: null,
      sunRadius: 15,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      settings: { shaders: 'advanced', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(survivingGameOverState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = survivingGameOverState;

    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef: localPosRef,
        velRef,
        systemRef: localSystemRef,
        spaceshipRef: localSpaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const shockwaveMesh = {
      visible: false,
      position: new Vector3(),
      rotation: { z: 0 },
      scale: { set: vi.fn(), addScaledVector: vi.fn() },
      material: new MeshStandardMaterial({ opacity: 1 }),
    } as unknown as Mesh;
    (result.current.shockwaveRef as RefObject<Mesh | null>).current = shockwaveMesh;

    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(localSpaceshipRef.current?.visible).toBe(true);
    expect(localSpaceshipRef.current?.position.x).toBe(42);
    expect(localSpaceshipRef.current?.position.y).toBe(24);
    expect(shockwaveMesh.visible).toBe(false);
    expect(emitAnnihilationDebris).not.toHaveBeenCalled();
  });

  it('should hide spaceship and trigger shockwave when isSpaceshipAnnihilated is true', () => {
    const emitAnnihilationDebris = vi.fn();
    const localSystemRef = {
      current: {
        planets: [{ isSun: true, position: new Vector3() }],
        counter: 0,
        portalPosition: new Vector3(100, 0, 0),
        portalDist: 100,
        shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
        emitAnnihilationDebris,
      },
    } as unknown as RefObject<SystemRefData>;
    const localSpaceshipRef = {
      current: {
        visible: true,
        position: new Vector3(),
        scale: { set: vi.fn() },
        quaternion: { slerp: vi.fn() },
      },
    } as unknown as RefObject<Mesh | null>;

    const annihilatedGameOverState = {
      gameStarted: true,
      isDying: false,
      isSpaceshipAnnihilated: true,
      isFinishing: false,
      gameOver: true,
      levelFinished: false,
      isStarting: false,
      orbitingPlanetIndex: null,
      sunRadius: 15,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
      settings: { shaders: 'advanced', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(annihilatedGameOverState),
    );
    // biome-ignore lint/suspicious/noExplicitAny: attach mock state to mocked store
    (useGameStore as any).__mockState = annihilatedGameOverState;

    const { result } = renderHook(() =>
      useSpaceshipEffects({
        posRef,
        velRef,
        systemRef: localSystemRef,
        spaceshipRef: localSpaceshipRef,
        currentOrbitRadiusRef,
        triggerBoostRef,
        resetCounter: 0,
      }),
    );

    const shockwaveMesh = {
      visible: false,
      position: new Vector3(),
      rotation: { z: 0 },
      scale: { set: vi.fn(), addScaledVector: vi.fn() },
      material: new MeshStandardMaterial({ opacity: 1 }),
    } as unknown as Mesh;
    (result.current.shockwaveRef as RefObject<Mesh | null>).current = shockwaveMesh;

    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(localSpaceshipRef.current?.visible).toBe(false);
    expect(shockwaveMesh.visible).toBe(true);
    expect(emitAnnihilationDebris).toHaveBeenCalledTimes(1);
  });
});
