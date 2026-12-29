import type * as FiberType from '@react-three/fiber';
import { type RenderCallback, useFrame } from '@react-three/fiber';
import { renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import {
  CircleGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  type Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PLANETS_ATMOSPHERE_GLOW_INTENSITY,
  PLANETS_ATMOSPHERE_OVERSPEED_GLOW_MULTIPLIER,
  PLANETS_ATMOSPHERE_RELEASE_HINT_GLOW_MULTIPLIER,
} from '../entities/planet.config';
import {
  SHOCKWAVE_ANNIHILATION_PHASE1_DURATION,
  SHOCKWAVE_ANNIHILATION_PHASE2_DURATION,
  SHOCKWAVE_ANNIHILATION_PHASE3_DURATION,
  SHOCKWAVE_CONE_MIST_OPACITY,
} from '../entities/shockwave.config';
import type { SystemRefData } from '../entities/solar-system';
import {
  SOLAR_SYSTEM_CULLING_COMET_KEEP_DISTANCE,
  SOLAR_SYSTEM_CULLING_FRUSTUM_MARGIN,
  SOLAR_SYSTEM_CULLING_INTERVAL_SECONDS,
  SOLAR_SYSTEM_CULLING_MIN_SCREEN_PIXELS,
} from '../entities/solar-system.config';
import { SPACESHIP_SPEED_MULTIPLIER } from '../entities/spaceship.config';
import { type GameState, useGameStore } from '../store';
import {
  buildSolarSystemInstanceBuffers,
  isPlanetVisibleOnScreen,
  useSolarSystemEffects,
} from './use-solar-system-effects';

// mock @react-three/fiber
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

// mock store
vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

vi.mock('./use-theme-colors', () => ({
  useThemeColors: () => ({
    themeWarning: new Color('#ffaa00'),
    themeDanger: new Color('#ff3333'),
    themeSuccess: new Color('#33dd66'),
    textMain: new Color('#ffffff'),
  }),
}));

/**
 * Helper reading the scale X component from an InstancedMesh slot matrix
 * @param instancedMesh - Target InstancedMesh
 * @param slotIndex - Instance slot to inspect
 */
function getInstanceScaleX(instancedMesh: InstancedMesh, slotIndex: number): number {
  const matrix = new Matrix4();
  instancedMesh.getMatrixAt(slotIndex, matrix);
  const scale = new Vector3();
  scale.setFromMatrixScale(matrix);
  return scale.x;
}

/**
 * Helper reading the translation X component from an InstancedMesh slot matrix
 * @param instancedMesh - Target InstancedMesh
 * @param slotIndex - Instance slot to inspect
 */
function getInstancePositionX(instancedMesh: InstancedMesh, slotIndex: number): number {
  const matrix = new Matrix4();
  instancedMesh.getMatrixAt(slotIndex, matrix);
  return matrix.elements[12];
}

describe('useSolarSystemEffects (InstancedMesh pools)', () => {
  let frameCallback: RenderCallback;

  const baseState = {
    gameStarted: true,
    annihilatedPlanets: new Set(),
    annihilatedRings: new Set(),
    level: 1,
    sunRadius: 10,
    resetCounter: 0,
    settingsMenuOpen: false,
    isDebug: false,
    settings: { shaders: 'advanced', sfxVolume: 1.0, musicVolume: 1.0 },
  } as unknown as GameState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useFrame).mockImplementation((callback: RenderCallback) => {
      frameCallback = callback;
      return null;
    });

    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(baseState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(baseState);
  });

  const createAnnihilatorMesh = () =>
    ({
      position: new Vector3(),
      scale: new Vector3(1, 1, 1),
      rotation: { z: 0 },
      visible: false,
      material: new ShaderMaterial({
        uniforms: {
          uColor: { value: new Color() },
          uProgress: { value: 0 },
          uOpacity: { value: 1 },
          uConeHalfAngle: { value: Math.PI },
          uConeSoftness: { value: 0.14 },
          uForwardDeform: { value: 0 },
          uInnerProgress: { value: 0 },
          uSeed: { value: 0 },
        },
      }),
    }) as unknown as Mesh;

  const createInstancedSetup = (systemData: SystemRefData, useBasicMaterial = false) => {
    const instanceBuffers = buildSolarSystemInstanceBuffers(systemData.planets);
    const planetMaterial = useBasicMaterial
      ? new MeshBasicMaterial({ color: '#ffffff' })
      : new ShaderMaterial({ uniforms: {} });
    const ringMaterial = useBasicMaterial
      ? new MeshBasicMaterial({ color: '#ffffff' })
      : new ShaderMaterial({ uniforms: {} });
    const bandMaterial = useBasicMaterial
      ? new MeshBasicMaterial({ color: '#ffffff' })
      : new ShaderMaterial({ uniforms: { uGlowAngle: { value: 90 } } });

    const planetInstancedRef = {
      current:
        instanceBuffers.planetCount > 0
          ? new InstancedMesh(
              new SphereGeometry(1, 8, 8),
              planetMaterial,
              instanceBuffers.planetCount,
            )
          : null,
    } as RefObject<InstancedMesh | null>;
    const cometInstancedRef = {
      current:
        instanceBuffers.cometCount > 0
          ? new InstancedMesh(
              new SphereGeometry(1, 8, 8),
              planetMaterial,
              instanceBuffers.cometCount,
            )
          : null,
    } as RefObject<InstancedMesh | null>;
    const ringInstancedRef = {
      current:
        instanceBuffers.ringCount > 0
          ? new InstancedMesh(new CircleGeometry(1, 8), ringMaterial, instanceBuffers.ringCount)
          : null,
    } as RefObject<InstancedMesh | null>;
    const bandInstancedRef = {
      current:
        instanceBuffers.bandCount > 0
          ? new InstancedMesh(new CircleGeometry(1, 8), bandMaterial, instanceBuffers.bandCount)
          : null,
    } as RefObject<InstancedMesh | null>;
    const annihilatorPoolRefs = {
      current: Array.from({ length: 4 }, () => createAnnihilatorMesh()),
    } as RefObject<(Mesh | null)[]>;

    return {
      instanceBuffers,
      planetInstancedRef,
      cometInstancedRef,
      ringInstancedRef,
      bandInstancedRef,
      annihilatorPoolRefs,
    };
  };

  const systemRef = {
    current: {
      planets: [
        { isSun: true, position: new Vector3() },
        {
          id: 'p1',
          position: new Vector3(100, 0, 0),
          radius: 5,
          color: '#ff0000',
          atmosphereRadius: 20,
          crashRadius: 6,
          hasRings: false,
        },
      ],
      counter: 0,
    },
  } as unknown as RefObject<SystemRefData>;

  it('should sync instance matrix position, scale, and color attributes in normal mode', () => {
    const setup = createInstancedSetup(systemRef.current);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef,
        ...setup,
      }),
    );

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    const planetMesh = setup.planetInstancedRef.current!;
    expect(getInstancePositionX(planetMesh, 0)).toBeCloseTo(100);
    expect(getInstanceScaleX(planetMesh, 0)).toBeCloseTo(5);
    expect(setup.instanceBuffers.planetColors[0]).toBeCloseTo(1);
    expect(setup.instanceBuffers.planetColors[1]).toBeCloseTo(0);
    expect(setup.instanceBuffers.planetColors[2]).toBeCloseTo(0);
  });

  it('should reuse pre-parsed colors across steady-state frames without re-parsing color strings', () => {
    const setup = createInstancedSetup(systemRef.current);
    renderHook(() =>
      useSolarSystemEffects({
        systemRef,
        ...setup,
      }),
    );

    // first frame populates the render-side color cache
    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    const firstFramePlanetColors = Float32Array.from(setup.instanceBuffers.planetColors);
    const firstFrameBandColors = Float32Array.from(setup.instanceBuffers.bandColors);

    const setColorSpy = vi.spyOn(Color.prototype, 'set');
    try {
      vi.spyOn(performance, 'now').mockReturnValue(16);
      frameCallback({} as unknown as FiberType.RootState, 0.016);
      expect(setColorSpy).not.toHaveBeenCalled();
    } finally {
      setColorSpy.mockRestore();
    }

    expect(Array.from(setup.instanceBuffers.planetColors)).toEqual(
      Array.from(firstFramePlanetColors),
    );
    expect(Array.from(setup.instanceBuffers.bandColors)).toEqual(Array.from(firstFrameBandColors));
  });

  it('should handle annihilation phase 2, phase 3, and completion using the annihilator pool', () => {
    const setup = createInstancedSetup(systemRef.current);
    const state = { ...baseState, annihilatedPlanets: new Set([1]) };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef,
        ...setup,
      }),
    );

    const planetMesh = setup.planetInstancedRef.current!;
    const bandMesh = setup.bandInstancedRef.current!;
    const annihilator = setup.annihilatorPoolRefs.current[0]!;

    // start annihilation at t = 10s
    vi.spyOn(performance, 'now').mockReturnValue(10000);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    // phase 2: shockwave expands and planet/band counts drop to 0
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 +
        SHOCKWAVE_ANNIHILATION_PHASE1_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE2_DURATION * 0.5) *
        1000,
    );
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(planetMesh.count).toBe(0);
    expect(bandMesh.count).toBe(0);
    expect(annihilator.visible).toBe(true);
    expect((annihilator.material as ShaderMaterial).uniforms.uProgress.value).toBeCloseTo(0.5, 1);

    // phase 3: fade out
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 +
        SHOCKWAVE_ANNIHILATION_PHASE1_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE2_DURATION +
        0.1) *
        1000,
    );
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(planetMesh.count).toBe(0);
    expect(annihilator.visible).toBe(true);
    expect((annihilator.material as ShaderMaterial).uniforms.uOpacity.value).toBeLessThan(1.0);

    // completion: hide annihilator and release pool slot
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 +
        SHOCKWAVE_ANNIHILATION_PHASE1_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE2_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE3_DURATION +
        0.5) *
        1000,
    );
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(planetMesh.count).toBe(0);
    expect(bandMesh.count).toBe(0);
    expect(annihilator.visible).toBe(false);
  });

  it('should drift planets in phase 1 and anchor a forward-deformed circle in phases 2 and 3', () => {
    const velocity = new Vector3(100, 100, 0);
    const movingSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3() },
          {
            id: 'p-moving',
            position: new Vector3(100, 50, 0),
            velocity: velocity.clone(),
            radius: 5,
            color: '#00aaff',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: true,
            ringOuterRadius: 10,
            ringColor: '#ffffff',
          },
        ],
        counter: 0,
      },
    } as unknown as RefObject<SystemRefData>;
    const setup = createInstancedSetup(movingSystemRef.current);
    const state = { ...baseState, annihilatedPlanets: new Set([1]) };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: movingSystemRef,
        ...setup,
      }),
    );

    const planetMesh = setup.planetInstancedRef.current!;
    const ringMesh = setup.ringInstancedRef.current!;
    const annihilator = setup.annihilatorPoolRefs.current[0]!;
    const delta = 0.02;
    const stepX = velocity.x * delta * SPACESHIP_SPEED_MULTIPLIER;
    const bandRadius = 20 + 0.7 * 2.0;

    // phase 1: collapsing planet and ring drift without mutating planet.position
    vi.spyOn(performance, 'now').mockReturnValue(10000);
    frameCallback({} as unknown as FiberType.RootState, delta);
    expect(getInstancePositionX(planetMesh, 0)).toBeCloseTo(100 + stepX, 4);
    expect(getInstancePositionX(ringMesh, 0)).toBeCloseTo(100 + stepX, 4);
    expect(movingSystemRef.current.planets[1].position.x).toBe(100);

    // phase 2: planet renders a full forward-deformed circle anchored at implosion point
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 +
        SHOCKWAVE_ANNIHILATION_PHASE1_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE2_DURATION * 0.5) *
        1000,
    );
    frameCallback({} as unknown as FiberType.RootState, delta);

    const anchoredPositionX = 100 + stepX;
    const annihilatorUniforms = (annihilator.material as ShaderMaterial).uniforms;
    expect(annihilator.position.x).toBeCloseTo(anchoredPositionX, 4);
    expect(annihilator.rotation.z).toBeCloseTo(Math.atan2(velocity.y, velocity.x), 5);
    expect(annihilator.scale.x).toBeGreaterThan(bandRadius);
    expect(annihilatorUniforms.uConeHalfAngle.value).toBe(Math.PI);
    expect(annihilatorUniforms.uForwardDeform.value).toBeGreaterThan(0);

    // phase 3: stays anchored while fading out (planets keep uInnerProgress at 0)
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 +
        SHOCKWAVE_ANNIHILATION_PHASE1_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE2_DURATION +
        0.1) *
        1000,
    );
    frameCallback({} as unknown as FiberType.RootState, delta);
    expect(annihilator.position.x).toBeCloseTo(anchoredPositionX, 4);
    expect(annihilatorUniforms.uInnerProgress.value).toBe(0);
  });

  it('should drift comets in phase 1 and anchor a forward cone in phases 2 and 3', () => {
    const velocity = new Vector3(150, 150, 0);
    const cometSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3() },
          {
            id: 'c-moving',
            isComet: true,
            position: new Vector3(80, 40, 0),
            velocity: velocity.clone(),
            radius: 3,
            color: '#66eeff',
            atmosphereRadius: 15,
            crashRadius: 4,
            hasRings: false,
          },
        ],
        counter: 0,
      },
    } as unknown as RefObject<SystemRefData>;
    const setup = createInstancedSetup(cometSystemRef.current);
    const state = { ...baseState, annihilatedPlanets: new Set([1]) };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: cometSystemRef,
        ...setup,
      }),
    );

    const cometMesh = setup.cometInstancedRef.current!;
    const annihilator = setup.annihilatorPoolRefs.current[0]!;
    const delta = 0.02;
    const stepX = velocity.x * delta * SPACESHIP_SPEED_MULTIPLIER;
    const bandRadius = 15 + 0.7 * 2.0;

    // phase 1: collapsing comet drifts along its velocity
    vi.spyOn(performance, 'now').mockReturnValue(10000);
    frameCallback({} as unknown as FiberType.RootState, delta);
    expect(getInstancePositionX(cometMesh, 0)).toBeCloseTo(80 + stepX, 4);

    // phase 2: comet projects a forward cone anchored at implosion point
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 +
        SHOCKWAVE_ANNIHILATION_PHASE1_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE2_DURATION * 0.5) *
        1000,
    );
    frameCallback({} as unknown as FiberType.RootState, delta);

    const anchoredPositionX = 80 + stepX;
    const annihilatorUniforms = (annihilator.material as ShaderMaterial).uniforms;
    expect(annihilator.position.x).toBeCloseTo(anchoredPositionX, 4);
    expect(annihilator.rotation.z).toBeCloseTo(Math.atan2(velocity.y, velocity.x), 5);
    expect(annihilator.scale.x).toBeGreaterThan(bandRadius);
    expect(annihilatorUniforms.uConeHalfAngle.value).toBeLessThan(Math.PI);
    expect(annihilatorUniforms.uForwardDeform.value).toBe(0);
    expect(annihilatorUniforms.uInnerProgress.value).toBe(0);

    // phase 3: stays anchored and dissolves from the origin outward
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 +
        SHOCKWAVE_ANNIHILATION_PHASE1_DURATION +
        SHOCKWAVE_ANNIHILATION_PHASE2_DURATION +
        0.1) *
        1000,
    );
    frameCallback({} as unknown as FiberType.RootState, delta);
    expect(annihilator.position.x).toBeCloseTo(anchoredPositionX, 4);
    expect(annihilatorUniforms.uInnerProgress.value).toBeGreaterThan(0);
  });

  it('should emit phase 1 sparks and a phase 2 debris burst and set uSeed once', () => {
    const emitAnnihilationDebris = vi.fn();
    const seededSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3() },
          {
            id: 'p-debris',
            position: new Vector3(120, 0, 0),
            velocity: new Vector3(80, 40, 0),
            radius: 5,
            color: '#ff8844',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: true,
            ringColor: '#ffeeaa',
          },
        ],
        counter: 0,
        emitAnnihilationDebris,
      },
    } as unknown as RefObject<SystemRefData>;
    const setup = createInstancedSetup(seededSystemRef.current);
    const state = { ...baseState, annihilatedPlanets: new Set([1]) };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: seededSystemRef,
        ...setup,
      }),
    );

    const annihilator = setup.annihilatorPoolRefs.current[0]!;
    vi.spyOn(performance, 'now').mockReturnValue(10000);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(emitAnnihilationDebris).toHaveBeenCalledWith(
      expect.any(Number),
      expect.any(Number),
      0,
      80,
      40,
      5,
      Math.PI,
      '#ff8844',
      '#ffeeaa',
      'phase1-spark',
      1,
    );
    expect((annihilator.material as ShaderMaterial).uniforms.uSeed.value).not.toBe(0);

    // transition into Phase 2 triggers the main planet debris burst once
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 + SHOCKWAVE_ANNIHILATION_PHASE1_DURATION + 0.05) * 1000,
    );
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    const planetBurstCalls = emitAnnihilationDebris.mock.calls.filter(
      (call) => call[9] === 'planet',
    );
    expect(planetBurstCalls).toHaveLength(1);
  });

  it('should keep stationary annihilations circular with base bandRadius scale', () => {
    const stationarySystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3() },
          {
            id: 'p-still',
            position: new Vector3(100, 0, 0),
            velocity: new Vector3(0, 0, 0),
            radius: 5,
            color: '#ffaa00',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: false,
          },
        ],
        counter: 0,
      },
    } as unknown as RefObject<SystemRefData>;
    const setup = createInstancedSetup(stationarySystemRef.current);
    const state = { ...baseState, annihilatedPlanets: new Set([1]) };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: stationarySystemRef,
        ...setup,
      }),
    );

    const annihilator = setup.annihilatorPoolRefs.current[0]!;
    const bandRadius = 20 + 0.7 * 2.0;

    vi.spyOn(performance, 'now').mockReturnValue(10000);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    vi.spyOn(performance, 'now').mockReturnValue(
      (10.0 + SHOCKWAVE_ANNIHILATION_PHASE1_DURATION + 0.05) * 1000,
    );
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    expect(annihilator.position.x).toBeCloseTo(100, 5);
    expect(annihilator.scale.x).toBeCloseTo(bandRadius, 5);
    expect((annihilator.material as ShaderMaterial).uniforms.uConeHalfAngle.value).toBe(Math.PI);
  });

  it('should tint the orbited planet Atmosphere and boost glow on overspeed (advanced shader)', () => {
    const overspeedSystemRef = {
      current: {
        ...systemRef.current,
        orbitOverspeedFactor: 1,
        planets: [
          ...systemRef.current.planets,
          {
            id: 'p2',
            position: new Vector3(200, 0, 0),
            radius: 5,
            color: '#00ff00',
            atmosphereColor: '#ddffee',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: false,
          },
        ],
      },
    } as unknown as RefObject<SystemRefData>;
    const setup = createInstancedSetup(overspeedSystemRef.current);

    const state = {
      ...baseState,
      orbitingPlanetIndex: 1,
      gameOver: false,
      isSpaceshipAnnihilated: false,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
    };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: overspeedSystemRef,
        ...setup,
      }),
    );

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    const dangerColor = new Color('#ff3333');
    expect(setup.instanceBuffers.bandColors[0]).toBeCloseTo(dangerColor.r, 4);
    expect(setup.instanceBuffers.bandColors[1]).toBeCloseTo(dangerColor.g, 4);
    expect(setup.instanceBuffers.bandColors[2]).toBeCloseTo(dangerColor.b, 4);
    expect(setup.instanceBuffers.bandGlowIntensities[0]).toBeCloseTo(
      PLANETS_ATMOSPHERE_GLOW_INTENSITY * PLANETS_ATMOSPHERE_OVERSPEED_GLOW_MULTIPLIER,
      5,
    );

    // non-orbited planet keeps normal atmosphere color and glow intensity
    const normalOtherColor = new Color('#ddffee');
    expect(setup.instanceBuffers.bandColors[3]).toBeCloseTo(normalOtherColor.r, 4);
    expect(setup.instanceBuffers.bandColors[4]).toBeCloseTo(normalOtherColor.g, 4);
    expect(setup.instanceBuffers.bandColors[5]).toBeCloseTo(normalOtherColor.b, 4);
    expect(setup.instanceBuffers.bandGlowIntensities[1]).toBeCloseTo(
      PLANETS_ATMOSPHERE_GLOW_INTENSITY,
      5,
    );
  });

  it('should update instanceColor when shaders are basic or off', () => {
    const overspeedSystemRef = {
      current: {
        ...systemRef.current,
        orbitOverspeedFactor: 0.5,
      },
    } as unknown as RefObject<SystemRefData>;
    const setup = createInstancedSetup(overspeedSystemRef.current, true);

    const state = {
      ...baseState,
      orbitingPlanetIndex: 1,
      gameOver: false,
      isSpaceshipAnnihilated: false,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      settings: { shaders: 'basic', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: overspeedSystemRef,
        ...setup,
      }),
    );

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);

    const instanceColor = new Color();
    setup.bandInstancedRef.current!.getColorAt(0, instanceColor);
    expect(instanceColor.getHexString()).toBe(new Color('#ffaa00').getHexString());
  });

  it('should keep overspeed atmosphere warning active during surviving gameOver and clear when annihilated', () => {
    const overspeedSystemRef = {
      current: {
        ...systemRef.current,
        orbitOverspeedFactor: 1.0,
      },
    } as unknown as RefObject<SystemRefData>;
    const setup = createInstancedSetup(overspeedSystemRef.current);

    const survivingGameOverState = {
      ...baseState,
      orbitingPlanetIndex: 1,
      gameOver: true,
      isSpaceshipAnnihilated: false,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(survivingGameOverState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(survivingGameOverState);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: overspeedSystemRef,
        ...setup,
      }),
    );

    vi.spyOn(performance, 'now').mockReturnValue(0);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(setup.instanceBuffers.bandGlowIntensities[0]).toBeCloseTo(
      PLANETS_ATMOSPHERE_GLOW_INTENSITY * PLANETS_ATMOSPHERE_OVERSPEED_GLOW_MULTIPLIER,
      5,
    );

    // once the Spaceship is Annihilated the warning clears
    const annihilatedState = {
      ...survivingGameOverState,
      isSpaceshipAnnihilated: true,
    } as unknown as GameState;
    vi.mocked(useGameStore.getState).mockReturnValue(annihilatedState);
    frameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(setup.instanceBuffers.bandGlowIntensities[0]).toBeCloseTo(
      PLANETS_ATMOSPHERE_GLOW_INTENSITY,
      5,
    );
  });

  it('should cull distant tiny planets via zero-scale matrices and respect the never-cull set and 15 Hz throttle', () => {
    const makeBody = (id: string, x: number, isPlanet: boolean, isComet = false) => ({
      id,
      position: new Vector3(x, 0, 0),
      radius: 5,
      color: '#ffffff',
      atmosphereRadius: 10,
      crashRadius: 6,
      hasRings: true,
      isPlanet,
      isComet,
    });

    const cullingSystemRef = {
      current: {
        counter: 0,
        planets: [
          { isSun: true, position: new Vector3() },
          makeBody('p1-orbited', 50000, true), // planet slot 0 (always keep)
          makeBody('p2-adjacent-before', 50000, true), // planet slot 1 (annihilated)
          makeBody('p3-target', 50000, true), // planet slot 2 (next target, always keep)
          makeBody('p4-adjacent-after', 50000, true), // planet slot 3 (always keep)
          makeBody('p5-far', 50000, true), // planet slot 4 (culled)
          makeBody('c6-near-comet', 200, false, true), // comet slot 0 (always keep)
          makeBody('c7-far-comet', 50000, false, true), // comet slot 1 (culled)
        ],
      },
    } as unknown as RefObject<SystemRefData>;

    const setup = createInstancedSetup(cullingSystemRef.current);

    const state = {
      ...baseState,
      orbitingPlanetIndex: 1,
      annihilatedPlanets: new Set([2]),
    };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    const frameState = {
      camera: {
        position: new Vector3(0, 0, 200),
        fov: 60,
      },
      size: {
        width: 1280,
        height: 720,
      },
    } as unknown as FiberType.RootState;

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: cullingSystemRef,
        ...setup,
      }),
    );

    const planetMesh = setup.planetInstancedRef.current!;
    const cometMesh = setup.cometInstancedRef.current!;
    const ringMesh = setup.ringInstancedRef.current!;
    const bandMesh = setup.bandInstancedRef.current!;

    vi.spyOn(performance, 'now').mockReturnValue(1000);
    frameCallback(frameState, 0.016);

    // only visible/always-keep bodies are compacted into slots 0..count-1
    // planets: orbited (1) + collapsing phase-1 (2) + next target (3) + adjacent after (4) = 4
    // comets: nearby comet (6) = 1
    // rings: p1 + p2 (phase-1) + p3 + p4 + c6 = 5
    expect(planetMesh.count).toBe(4);
    expect(cometMesh.count).toBe(1);
    expect(ringMesh.count).toBe(5);
    expect(bandMesh.count).toBe(4);

    // move far planet under camera before 15 Hz throttle expires -> count stays unchanged
    cullingSystemRef.current.planets[5].position.set(0, 0, 0);
    vi.spyOn(performance, 'now').mockReturnValue(
      1000 + SOLAR_SYSTEM_CULLING_INTERVAL_SECONDS * 500,
    );
    frameCallback(frameState, 0.016);
    expect(planetMesh.count).toBe(4);

    // advance past 15 Hz throttle interval -> far planet is included again
    vi.spyOn(performance, 'now').mockReturnValue(
      1000 + SOLAR_SYSTEM_CULLING_INTERVAL_SECONDS * 1100,
    );
    frameCallback(frameState, 0.016);
    expect(planetMesh.count).toBe(5);
    expect(bandMesh.count).toBe(5);
  });
});

describe('isPlanetVisibleOnScreen', () => {
  const baseParams = {
    cameraPosition: new Vector3(0, 0, 200),
    cameraFovDegrees: 60,
    viewportHeight: 720,
    viewportAspect: 1280 / 720,
    minScreenPixels: SOLAR_SYSTEM_CULLING_MIN_SCREEN_PIXELS,
    frustumMargin: SOLAR_SYSTEM_CULLING_FRUSTUM_MARGIN,
    alwaysKeep: false,
  };

  it('should keep a near planet inside the viewport visible', () => {
    expect(
      isPlanetVisibleOnScreen({
        ...baseParams,
        planetPosition: new Vector3(20, 10, 0),
        outerRadius: 12,
      }),
    ).toBe(true);
  });

  it('should cull a far planet whose projected size is below the pixel threshold', () => {
    expect(
      isPlanetVisibleOnScreen({
        ...baseParams,
        planetPosition: new Vector3(0, 0, 0),
        outerRadius: 0.1,
        cameraPosition: new Vector3(0, 0, 50000),
      }),
    ).toBe(false);
  });

  it('should cull a planet outside the viewport frustum margin', () => {
    expect(
      isPlanetVisibleOnScreen({
        ...baseParams,
        planetPosition: new Vector3(2000, 0, 0),
        outerRadius: 12,
      }),
    ).toBe(false);
  });

  it('should always keep planets marked alwaysKeep even when far and tiny', () => {
    expect(
      isPlanetVisibleOnScreen({
        ...baseParams,
        planetPosition: new Vector3(SOLAR_SYSTEM_CULLING_COMET_KEEP_DISTANCE * 100, 0, 0),
        outerRadius: 0.01,
        alwaysKeep: true,
      }),
    ).toBe(true);
  });

  it('should tint the orbited planet Atmosphere green on easy with boosted glow', () => {
    let localFrameCallback: RenderCallback = () => {};
    vi.mocked(useFrame).mockImplementation((callback: RenderCallback) => {
      localFrameCallback = callback;
      return null;
    });

    const localSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3() },
          {
            id: 'p1',
            position: new Vector3(100, 0, 0),
            radius: 5,
            color: '#ff0000',
            atmosphereColor: '#ffffff',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: false,
          },
          {
            id: 'p2',
            position: new Vector3(200, 0, 0),
            radius: 5,
            color: '#0000ff',
            atmosphereColor: '#ddffee',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: false,
          },
        ],
        counter: 0,
        orbitOverspeedFactor: 0,
        orbitReleaseHintFactor: 1.0,
      },
    } as unknown as RefObject<SystemRefData>;

    const instanceBuffers = buildSolarSystemInstanceBuffers(localSystemRef.current.planets);
    const bandInstancedRef = {
      current: new InstancedMesh(
        new CircleGeometry(1, 8),
        new ShaderMaterial({ uniforms: { uGlowAngle: { value: 90 } } }),
        instanceBuffers.bandCount,
      ),
    } as RefObject<InstancedMesh | null>;

    const easyState = {
      gameStarted: true,
      annihilatedPlanets: new Set(),
      annihilatedRings: new Set(),
      level: 1,
      sunRadius: 10,
      resetCounter: 0,
      settingsMenuOpen: false,
      isDebug: false,
      orbitingPlanetIndex: 1,
      gameOver: false,
      isSpaceshipAnnihilated: false,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      settings: {
        shaders: 'advanced',
        difficultyPreset: 'easy',
        sfxVolume: 1.0,
        musicVolume: 1.0,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(easyState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(easyState);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: localSystemRef,
        planetInstancedRef: { current: null },
        cometInstancedRef: { current: null },
        ringInstancedRef: { current: null },
        bandInstancedRef,
        annihilatorPoolRefs: { current: [] },
        instanceBuffers,
      }),
    );

    vi.spyOn(performance, 'now').mockReturnValue(0);
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);

    const successColor = new Color('#33dd66');
    expect(instanceBuffers.bandColors[0]).toBeCloseTo(successColor.r, 4);
    expect(instanceBuffers.bandColors[1]).toBeCloseTo(successColor.g, 4);
    expect(instanceBuffers.bandColors[2]).toBeCloseTo(successColor.b, 4);
    expect(instanceBuffers.bandGlowIntensities[0]).toBeCloseTo(
      PLANETS_ATMOSPHERE_GLOW_INTENSITY * PLANETS_ATMOSPHERE_RELEASE_HINT_GLOW_MULTIPLIER,
      5,
    );

    // non-orbited planet keeps its normal atmosphere color and glow intensity
    const normalOtherColor = new Color('#ddffee');
    expect(instanceBuffers.bandColors[3]).toBeCloseTo(normalOtherColor.r, 4);
    expect(instanceBuffers.bandColors[4]).toBeCloseTo(normalOtherColor.g, 4);
    expect(instanceBuffers.bandColors[5]).toBeCloseTo(normalOtherColor.b, 4);
    expect(instanceBuffers.bandGlowIntensities[1]).toBeCloseTo(
      PLANETS_ATMOSPHERE_GLOW_INTENSITY,
      5,
    );

    // partial factor blends halfway between base atmosphere color and themeSuccess
    localSystemRef.current.orbitReleaseHintFactor = 0.5;
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);
    const midpointColor = new Color('#ffffff').lerp(successColor, 0.5);
    expect(instanceBuffers.bandColors[0]).toBeCloseTo(midpointColor.r, 4);
    expect(instanceBuffers.bandColors[1]).toBeCloseTo(midpointColor.g, 4);
    expect(instanceBuffers.bandColors[2]).toBeCloseTo(midpointColor.b, 4);

    // normal difficulty never applies the green release-timing hint
    const normalState = {
      ...easyState,
      settings: { ...easyState.settings, difficultyPreset: 'normal' },
    } as unknown as GameState;
    localSystemRef.current.orbitReleaseHintFactor = 1.0;
    vi.mocked(useGameStore.getState).mockReturnValue(normalState);
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(instanceBuffers.bandColors[0]).toBeCloseTo(1, 4);
    expect(instanceBuffers.bandColors[1]).toBeCloseTo(1, 4);
    expect(instanceBuffers.bandColors[2]).toBeCloseTo(1, 4);
    expect(instanceBuffers.bandGlowIntensities[0]).toBeCloseTo(
      PLANETS_ATMOSPHERE_GLOW_INTENSITY,
      5,
    );
  });

  it('should update band instanceColor for the green release hint when shaders are basic', () => {
    let localFrameCallback: RenderCallback = () => {};
    vi.mocked(useFrame).mockImplementation((callback: RenderCallback) => {
      localFrameCallback = callback;
      return null;
    });

    const localSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3() },
          {
            id: 'p1',
            position: new Vector3(100, 0, 0),
            radius: 5,
            color: '#ff0000',
            atmosphereColor: '#ffffff',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: false,
          },
        ],
        counter: 0,
        orbitOverspeedFactor: 0,
        orbitReleaseHintFactor: 1.0,
      },
    } as unknown as RefObject<SystemRefData>;

    const instanceBuffers = buildSolarSystemInstanceBuffers(localSystemRef.current.planets);
    const bandInstancedRef = {
      current: new InstancedMesh(
        new CircleGeometry(1, 8),
        new MeshBasicMaterial({ color: '#ffffff' }),
        instanceBuffers.bandCount,
      ),
    } as RefObject<InstancedMesh | null>;

    const easyBasicState = {
      gameStarted: true,
      annihilatedPlanets: new Set(),
      annihilatedRings: new Set(),
      level: 1,
      sunRadius: 10,
      resetCounter: 0,
      settingsMenuOpen: false,
      isDebug: false,
      orbitingPlanetIndex: 1,
      gameOver: false,
      isSpaceshipAnnihilated: false,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      settings: {
        shaders: 'basic',
        difficultyPreset: 'easy',
        sfxVolume: 1.0,
        musicVolume: 1.0,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(easyBasicState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(easyBasicState);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: localSystemRef,
        planetInstancedRef: { current: null },
        cometInstancedRef: { current: null },
        ringInstancedRef: { current: null },
        bandInstancedRef,
        annihilatorPoolRefs: { current: [] },
        instanceBuffers,
      }),
    );

    vi.spyOn(performance, 'now').mockReturnValue(0);
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);

    const instanceColor = new Color();
    bandInstancedRef.current!.getColorAt(0, instanceColor);
    expect(instanceColor.getHexString()).toBe(new Color('#33dd66').getHexString());
  });

  it('should skip submitting collapsing planet and ring instances when remaining scale drops below 0.01', () => {
    let localFrameCallback: RenderCallback = () => {};
    vi.mocked(useFrame).mockImplementation((callback: RenderCallback) => {
      localFrameCallback = callback;
      return null;
    });

    const localSystemRef = {
      current: {
        planets: [
          { isSun: true, position: new Vector3() },
          {
            id: 'p1',
            position: new Vector3(100, 0, 0),
            velocity: new Vector3(10, 0, 0),
            radius: 5,
            color: '#ff0000',
            ringColor: '#00ff00',
            atmosphereColor: '#ffffff',
            atmosphereRadius: 20,
            crashRadius: 6,
            hasRings: true,
            ringOuterRadius: 10,
          },
        ],
        counter: 0,
      },
    } as unknown as RefObject<SystemRefData>;

    const instanceBuffers = buildSolarSystemInstanceBuffers(localSystemRef.current.planets);
    const planetInstancedRef = {
      current: new InstancedMesh(
        new SphereGeometry(1, 8, 8),
        new MeshBasicMaterial({ color: '#ffffff' }),
        instanceBuffers.planetCount,
      ),
    } as RefObject<InstancedMesh | null>;
    const ringInstancedRef = {
      current: new InstancedMesh(
        new CircleGeometry(1, 8),
        new MeshBasicMaterial({ color: '#ffffff' }),
        instanceBuffers.ringCount,
      ),
    } as RefObject<InstancedMesh | null>;

    const annihilatedState = {
      gameStarted: true,
      annihilatedPlanets: new Set([1]),
      annihilatedRings: new Set(),
      level: 1,
      sunRadius: 10,
      resetCounter: 0,
      settingsMenuOpen: false,
      isDebug: false,
      orbitingPlanetIndex: null,
      gameOver: false,
      isSpaceshipAnnihilated: false,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
      settings: { shaders: 'advanced', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(annihilatedState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(annihilatedState);

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: localSystemRef,
        planetInstancedRef,
        cometInstancedRef: { current: null },
        ringInstancedRef,
        bandInstancedRef: { current: null },
        annihilatorPoolRefs: { current: [] },
        instanceBuffers,
      }),
    );

    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(1000);
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(planetInstancedRef.current!.count).toBe(1);
    expect(ringInstancedRef.current!.count).toBe(1);

    // advance to 99.8% of Phase 1 where 1 - easeIn < 0.01
    nowSpy.mockReturnValue(1000 + SHOCKWAVE_ANNIHILATION_PHASE1_DURATION * 0.998 * 1000);
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(planetInstancedRef.current!.count).toBe(0);
    expect(ringInstancedRef.current!.count).toBe(0);
  });

  it('uses impactConeVelocity for Comet cone direction and caps mist opacity', () => {
    const cometVelocity = new Vector3(10, 0, 0);
    const impactConeVelocity = new Vector3(0, 700, 0);
    const localSystemRef = {
      current: {
        planets: [
          {
            isSun: true,
            position: new Vector3(0, 0, 0),
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            mass: 20000,
            velocity: new Vector3(),
          },
          {
            id: 'c1',
            position: new Vector3(100, 0, 0),
            radius: 3,
            atmosphereRadius: 6,
            crashRadius: 3.5,
            mass: 440,
            isComet: true,
            isPlanet: false,
            velocity: cometVelocity,
            impactConeVelocity,
            isCollisionAnnihilation: true,
          },
        ],
        counter: 0,
        portalDist: 500,
        portalPosition: new Vector3(),
      },
    } as unknown as RefObject<SystemRefData>;

    const instanceBuffers = buildSolarSystemInstanceBuffers(localSystemRef.current.planets);
    const annihilator = {
      position: new Vector3(),
      scale: new Vector3(1, 1, 1),
      rotation: { z: 0 },
      visible: false,
      material: new ShaderMaterial({
        uniforms: {
          uColor: { value: new Color('#ffffff') },
          uProgress: { value: 0 },
          uInnerProgress: { value: 0 },
          uOpacity: { value: 1 },
          uConeHalfAngle: { value: Math.PI },
          uConeSoftness: { value: 0.14 },
          uForwardDeform: { value: 0 },
          uSeed: { value: 0 },
        },
      }),
    } as unknown as Mesh;
    const localBaseState = {
      gameStarted: true,
      level: 1,
      sunRadius: 10,
      resetCounter: 0,
      settingsMenuOpen: false,
      isDebug: false,
      settings: { shaders: 'advanced', sfxVolume: 1.0, musicVolume: 1.0 },
    } as unknown as GameState;
    const annihilatedState = {
      ...localBaseState,
      annihilatedPlanets: new Set([1]),
      annihilatedRings: new Set(),
      orbitingPlanetIndex: null,
      gameOver: false,
      isSpaceshipAnnihilated: false,
      levelFinished: false,
      isDying: false,
      isFinishing: false,
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(annihilatedState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(annihilatedState);

    let localFrameCallback!: RenderCallback;
    vi.mocked(useFrame).mockImplementation((callback: RenderCallback) => {
      localFrameCallback = callback;
      return null;
    });

    renderHook(() =>
      useSolarSystemEffects({
        systemRef: localSystemRef,
        planetInstancedRef: { current: null },
        cometInstancedRef: { current: null },
        ringInstancedRef: { current: null },
        bandInstancedRef: { current: null },
        annihilatorPoolRefs: { current: [annihilator] },
        instanceBuffers,
      }),
    );

    const nowSpy = vi.spyOn(performance, 'now');
    nowSpy.mockReturnValue(5000);
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(annihilator.rotation.z).toBeCloseTo(Math.PI / 2, 5);

    // Phase 2 starts well before the default 0.4 s non-collision Phase 1 duration
    nowSpy.mockReturnValue(5220);
    localFrameCallback({} as unknown as FiberType.RootState, 0.016);
    expect(annihilator.visible).toBe(true);
    expect((annihilator.material as ShaderMaterial).uniforms.uOpacity.value).toBeLessThanOrEqual(
      SHOCKWAVE_CONE_MIST_OPACITY,
    );
  });
});
