import { type RenderCallback, type RootState, useFrame, useThree } from '@react-three/fiber';
import { act, renderHook, waitFor } from '@testing-library/react';
import { Color, Group, ShaderMaterial } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_FALLBACK_STAR_COUNT,
  BACKGROUND_PAN_PARALLAX_FACTOR,
  BACKGROUND_SKY_DOME_Z_OFFSET,
  BACKGROUND_SPHERE_RADIUS_STARS,
  BACKGROUND_STAR_ATTENUATION_DIST,
} from '../components/environment/background.config';
import { type GameState, useGameStore } from '../store';
import {
  bvIndexToStarColor,
  clearCelestialDataCache,
  magnitudeToStarSize,
  parseDsoAngularSize,
  sphericalToCartesian,
  useBackgroundEffects,
} from './use-background-effects';

// mock @react-three/fiber
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
  useThree: vi.fn(),
}));

// mock store
vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

// mock hooks
vi.mock('./use-theme-colors', () => ({
  useThemeColors: () => ({
    galaxyPalette: ['#ff0000'],
    nebulaPalette: ['#6633dd', '#3366dd', '#dd3366', '#33dd66'],
    textMain: { getStyle: () => '#ffffff' },
  }),
}));

describe('useBackgroundEffects helpers', () => {
  it('should project spherical coordinates onto the exact target radius', () => {
    const equatorPoint = sphericalToCartesian(0, 0, BACKGROUND_SPHERE_RADIUS_STARS);
    expect(equatorPoint[0]).toBeCloseTo(0);
    expect(equatorPoint[1]).toBeCloseTo(0);
    expect(equatorPoint[2]).toBeCloseTo(-BACKGROUND_SPHERE_RADIUS_STARS);

    const arbitraryPoint = sphericalToCartesian(137.5, -42.3, BACKGROUND_SPHERE_RADIUS_STARS);
    const computedRadius = Math.hypot(arbitraryPoint[0], arbitraryPoint[1], arbitraryPoint[2]);
    expect(computedRadius).toBeCloseTo(BACKGROUND_SPHERE_RADIUS_STARS);
  });

  it('should map B-V color index to cooler blue-white and warmer amber star tints', () => {
    const hotStarColor = bvIndexToStarColor(-0.3, 1.0, new Color());
    const coolStarColor = bvIndexToStarColor(1.6, 1.0, new Color());

    expect(hotStarColor.b).toBeGreaterThan(hotStarColor.r);
    expect(coolStarColor.r).toBeGreaterThan(coolStarColor.b);
  });

  it('should compute strictly larger sizes for brighter (lower) magnitudes', () => {
    const brightStarSize = magnitudeToStarSize(0.5, false);
    const dimStarSize = magnitudeToStarSize(5.5, false);
    const constellationStarSize = magnitudeToStarSize(2.0, true);
    const nonConstellationStarSize = magnitudeToStarSize(2.0, false);

    expect(brightStarSize).toBeGreaterThan(dimStarSize);
    expect(constellationStarSize).toBeGreaterThan(nonConstellationStarSize);
  });

  it('should parse DSO angular dimensions safely', () => {
    expect(parseDsoAngularSize('178x63')).toBe(178);
    expect(parseDsoAngularSize('42.5')).toBeCloseTo(42.5);
    expect(parseDsoAngularSize(24)).toBe(24);
    expect(parseDsoAngularSize(undefined)).toBe(15);
    expect(parseDsoAngularSize('invalid')).toBe(15);
  });
});

describe('useBackgroundEffects', () => {
  let frameCallback: RenderCallback;

  beforeEach(() => {
    vi.clearAllMocks();
    clearCelestialDataCache();

    vi.mocked(useFrame).mockImplementation((callback: RenderCallback) => {
      frameCallback = callback;
      return null;
    });

    vi.mocked(useThree).mockReturnValue({
      size: { width: 1920, height: 1080 },
    } as unknown as ReturnType<typeof useThree>);

    const state = {
      resetCounter: 0,
      settingsMenuOpen: false,
      creditsMenuOpen: false,
      settings: {
        detailLevel: 'high',
        resolutionScale: 'high',
        antialiasing: 'high',
        sfxVolume: 1.0,
        musicVolume: 1.0,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (gameState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    // mock fetch for GeoJSON data including B-V color index
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('stars')) {
        return Promise.resolve({
          json: () =>
            Promise.resolve({
              features: [
                {
                  geometry: { type: 'Point', coordinates: [10, 20] },
                  properties: { mag: 1, bv: -0.2 },
                },
                {
                  geometry: { type: 'Point', coordinates: [30, 40] },
                  properties: { mag: 5, bv: 1.4 },
                },
              ],
            }),
        });
      }
      if (url.includes('constellations')) {
        return Promise.resolve({
          json: () =>
            Promise.resolve({
              features: [
                {
                  geometry: {
                    type: 'LineString',
                    coordinates: [
                      [10, 20],
                      [30, 40],
                    ],
                  },
                },
                {
                  geometry: {
                    type: 'MultiLineString',
                    coordinates: [
                      [
                        [50, 60],
                        [70, 80],
                      ],
                    ],
                  },
                },
              ],
            }),
        });
      }
      if (url.includes('dsos')) {
        return Promise.resolve({
          json: () =>
            Promise.resolve({
              features: [
                {
                  geometry: { type: 'Point', coordinates: [10.68, 41.27] },
                  properties: { desig: 'M31', type: 's', mag: 3.4, dim: '178x63', bv: 0.63 },
                },
                {
                  geometry: { type: 'Point', coordinates: [120, 10] },
                  properties: { desig: 'NO_MAG', type: 's', mag: 999, dim: '10x5' },
                },
                {
                  geometry: { type: 'Point', coordinates: [83.82, -5.39] },
                  properties: { desig: 'M42', type: 'en', mag: 4.0, dim: '85x60' },
                },
              ],
            }),
        });
      }
      return Promise.resolve({ json: () => Promise.resolve({ features: [] }) });
    });
  });

  it('should initialize galaxy data, sky rotation, and geometry after fetch', async () => {
    const groupRef = { current: new Group() };
    const materialRef = {
      current: new ShaderMaterial({
        uniforms: { viewportHeight: { value: 0 }, time: { value: 0 } },
      }),
    };

    const { result } = renderHook(() => useBackgroundEffects({ groupRef, materialRef }));

    expect(result.current.galaxyData).toBeDefined();
    expect(result.current.galaxyData.length).toBeGreaterThan(0);
    expect(result.current.skyRotation).toBeDefined();
    expect(result.current.starUniforms).toBeDefined();
    expect(result.current.starUniforms.attenuationDist.value).toBe(
      BACKGROUND_STAR_ATTENUATION_DIST,
    );

    await waitFor(() => {
      expect(result.current.starGeometry).not.toBeNull();
      expect(result.current.constellationGeometry).not.toBeNull();
    });
  });

  it('should cache fetched GeoJSON across resetCounter changes', async () => {
    const mockState = {
      resetCounter: 0,
      settingsMenuOpen: false,
      creditsMenuOpen: false,
      settings: {
        detailLevel: 'high',
        resolutionScale: 'high',
        antialiasing: 'high',
        sfxVolume: 1.0,
        musicVolume: 1.0,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (gameState: GameState) => unknown) =>
      selector(mockState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(mockState);

    const groupRef = { current: new Group() };
    const materialRef = {
      current: new ShaderMaterial({
        uniforms: { viewportHeight: { value: 0 }, time: { value: 0 } },
      }),
    };

    const { rerender, result } = renderHook(() => useBackgroundEffects({ groupRef, materialRef }));

    await waitFor(() => {
      expect(result.current.starGeometry).not.toBeNull();
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(3);

    mockState.resetCounter = 1;
    rerender();

    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  it('should build real catalog galaxies and nebulae while filtering mag 999 entries', async () => {
    const groupRef = { current: new Group() };
    const materialRef = {
      current: new ShaderMaterial({
        uniforms: { viewportHeight: { value: 0 }, time: { value: 0 } },
      }),
    };

    const { result } = renderHook(() => useBackgroundEffects({ groupRef, materialRef }));

    await waitFor(() => {
      expect(result.current.starGeometry).not.toBeNull();
      expect(result.current.galaxyData.length).toBe(1);
      expect(result.current.nebulaData.length).toBe(1);
    });

    // verify Andromeda (M31) is placed at its spherical coordinate and uses spiral type 0
    expect(result.current.galaxyData[0].type).toBe(0);
    expect(result.current.nebulaData[0].size).toBeGreaterThanOrEqual(900);
  });

  it('should fall back to a procedural 3D starfield when fetch fails', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('network offline'));

    const groupRef = { current: new Group() };
    const materialRef = {
      current: new ShaderMaterial({
        uniforms: { viewportHeight: { value: 0 }, time: { value: 0 } },
      }),
    };

    const { result } = renderHook(() => useBackgroundEffects({ groupRef, materialRef }));

    await waitFor(() => {
      expect(result.current.starGeometry).not.toBeNull();
    });

    const positionAttribute = result.current.starGeometry?.getAttribute('position');
    expect(positionAttribute?.count).toBe(BACKGROUND_FALLBACK_STAR_COUNT);
    expect(result.current.constellationGeometry).toBeNull();
  });

  it('should update group drift, camera Z tracking, and material uniforms on frame', async () => {
    const groupRef = { current: new Group() };
    const materialRef = {
      current: new ShaderMaterial({
        uniforms: { viewportHeight: { value: 0 }, time: { value: 0 } },
      }),
    };

    await act(async () => {
      renderHook(() => useBackgroundEffects({ groupRef, materialRef }));
    });

    act(() => {
      frameCallback(
        {
          camera: { position: { x: 100, y: 100, z: 200 } },
        } as unknown as RootState,
        0.016,
      );
    });

    expect(groupRef.current.position.x).not.toBe(0);
    expect(groupRef.current.position.y).not.toBe(0);
    expect(groupRef.current.position.z).toBe(200 + BACKGROUND_SKY_DOME_Z_OFFSET);
    expect(materialRef.current.uniforms.viewportHeight.value).toBe(1080);
    expect(materialRef.current.uniforms.time.value).toBeGreaterThan(0);
  });

  it('should apply attenuated camera pan parallax while tracking camera Z', async () => {
    const groupRef = { current: new Group() };
    const materialRef = {
      current: new ShaderMaterial({
        uniforms: { viewportHeight: { value: 0 }, time: { value: 0 } },
      }),
    };

    await act(async () => {
      renderHook(() => useBackgroundEffects({ groupRef, materialRef }));
    });

    act(() => {
      frameCallback(
        {
          camera: { position: { x: 0, y: 0, z: 200 } },
        } as unknown as RootState,
        0,
      );
    });

    const baselineX = groupRef.current.position.x;
    const baselineY = groupRef.current.position.y;

    act(() => {
      frameCallback(
        {
          camera: { position: { x: 400, y: -200, z: 700 } },
        } as unknown as RootState,
        0,
      );
    });

    const expectedFollowFactor = 1 - BACKGROUND_PAN_PARALLAX_FACTOR;
    expect(groupRef.current.position.x - baselineX).toBeCloseTo(400 * expectedFollowFactor);
    expect(groupRef.current.position.y - baselineY).toBeCloseTo(-200 * expectedFollowFactor);
    expect(groupRef.current.position.z).toBe(700 + BACKGROUND_SKY_DOME_Z_OFFSET);
  });

  it('should clamp drift cleanly to the origin without oscillating', async () => {
    const groupRef = { current: new Group() };
    const materialRef = {
      current: new ShaderMaterial({
        uniforms: { viewportHeight: { value: 0 }, time: { value: 0 } },
      }),
    };

    await act(async () => {
      renderHook(() => useBackgroundEffects({ groupRef, materialRef }));
    });

    // advance with a large delta so drift reaches and clamps to origin
    for (let stepIndex = 0; stepIndex < 4; stepIndex++) {
      act(() => {
        frameCallback(
          {
            camera: { position: { x: 0, y: 0, z: 300 } },
          } as unknown as RootState,
          5000,
        );
      });
    }

    expect(groupRef.current.position.x).toBe(0);
    expect(groupRef.current.position.y).toBe(0);
    expect(groupRef.current.position.z).toBe(300 + BACKGROUND_SKY_DOME_Z_OFFSET);
  });
});
