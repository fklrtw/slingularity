import { render } from '@testing-library/react';
import { BackSide, NormalBlending } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_MILKY_WAY_OPACITY,
  BACKGROUND_RENDER_ORDER_CONSTELLATIONS,
  BACKGROUND_RENDER_ORDER_GALAXIES,
  BACKGROUND_RENDER_ORDER_MILKYWAY,
  BACKGROUND_RENDER_ORDER_NEBULAE,
  BACKGROUND_RENDER_ORDER_STARS,
  BACKGROUND_SPHERE_RADIUS_CONSTELLATIONS,
  BACKGROUND_SPHERE_RADIUS_GALAXIES,
  BACKGROUND_SPHERE_RADIUS_MILKYWAY,
  BACKGROUND_SPHERE_RADIUS_NEBULAE,
  BACKGROUND_SPHERE_RADIUS_STARS,
} from '../../components/environment/background.config';
import { type GameState, useGameStore } from '../../store';
import {
  getJ2000GalacticRotation,
  getMilkyWayNoiseOctaves,
  getMilkyWayOpacity,
  MilkyWay,
} from './milky-way';

vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

vi.mock('../../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

vi.mock('../../hooks/use-theme-colors', () => ({
  useThemeColors: () => ({
    bgApp: '#05050f',
    envMilkyWay: '#e0f0ff',
    envMilkyWayCore: '#ffe0b2',
    envMilkyWayHalo: '#4a5ca8',
    envMilkyWayDust: '#a85c4a',
  }),
}));

describe('MilkyWay Component', () => {
  beforeEach(() => {
    const state = {
      resetCounter: 0,
      settings: {
        detailLevel: 'high',
        postProcessing: true,
        sfxVolume: 1.0,
        musicVolume: 1.0,
      },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (gameState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);
  });

  it('should render an inside-out sphere mesh with normal blending', () => {
    const { container } = render(<MilkyWay />);
    const meshes = container.querySelectorAll('mesh');
    const sphereGeometry = container.querySelector('spheregeometry');
    const shaderMaterial = container.querySelector('shadermaterial');

    expect(meshes.length).toBe(1);
    expect(meshes[0]?.getAttribute('renderorder')).toBe(String(BACKGROUND_RENDER_ORDER_MILKYWAY));
    expect(sphereGeometry).toBeTruthy();
    expect(shaderMaterial?.getAttribute('blending')).toBe(String(NormalBlending));
    expect(shaderMaterial?.getAttribute('side')).toBe(String(BackSide));
  });

  it('should select lower opacity when post-processing is enabled', () => {
    expect(getMilkyWayOpacity(true)).toBe(BACKGROUND_MILKY_WAY_OPACITY.high);
    expect(getMilkyWayOpacity(false)).toBe(BACKGROUND_MILKY_WAY_OPACITY.low);
    expect(BACKGROUND_MILKY_WAY_OPACITY.high).toBeLessThan(BACKGROUND_MILKY_WAY_OPACITY.low);
  });

  it('should scale noise octaves down for medium and low detail levels', () => {
    expect(getMilkyWayNoiseOctaves('high')).toBe(5);
    expect(getMilkyWayNoiseOctaves('medium')).toBe(3);
    expect(getMilkyWayNoiseOctaves('low')).toBe(3);
    expect(getMilkyWayNoiseOctaves('medium')).toBeLessThan(getMilkyWayNoiseOctaves('high'));
  });

  it('should update shader material uniforms in place when settings change', () => {
    const mockState = {
      resetCounter: 0,
      settings: {
        detailLevel: 'high',
        postProcessing: true,
        sfxVolume: 1.0,
        musicVolume: 1.0,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (gameState: GameState) => unknown) =>
      selector(mockState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(mockState);

    const { container, rerender } = render(<MilkyWay />);
    const shaderMaterialElement = container.querySelector('shadermaterial') as
      | (Element & { uniforms?: { opacity: { value: number }; octaves: { value: number } } })
      | null;
    expect(shaderMaterialElement).toBeTruthy();

    // attach mock uniforms onto rendered shadermaterial DOM node to observe live ref mutation
    if (shaderMaterialElement) {
      shaderMaterialElement.uniforms = {
        opacity: { value: 0 },
        octaves: { value: 0 },
      };
    }

    mockState.settings.postProcessing = false;
    mockState.settings.detailLevel = 'medium';
    rerender(<MilkyWay />);
    expect(shaderMaterialElement?.uniforms?.opacity.value).toBe(BACKGROUND_MILKY_WAY_OPACITY.low);
    expect(shaderMaterialElement?.uniforms?.octaves.value).toBe(3);

    mockState.settings.postProcessing = true;
    mockState.settings.detailLevel = 'high';
    rerender(<MilkyWay />);
    expect(shaderMaterialElement?.uniforms?.opacity.value).toBe(BACKGROUND_MILKY_WAY_OPACITY.high);
    expect(shaderMaterialElement?.uniforms?.octaves.value).toBe(5);
  });

  it('should compute a deterministic J2000 galactic plane rotation', () => {
    const firstRotation = getJ2000GalacticRotation();
    const secondRotation = getJ2000GalacticRotation();

    expect(firstRotation.x).toBeCloseTo(secondRotation.x);
    expect(firstRotation.y).toBeCloseTo(secondRotation.y);
    expect(firstRotation.z).toBeCloseTo(secondRotation.z);
    expect(Number.isFinite(firstRotation.x)).toBe(true);
    expect(Number.isFinite(firstRotation.y)).toBe(true);
    expect(Number.isFinite(firstRotation.z)).toBe(true);
  });

  it('should order concentric celestial spheres from foreground stars to distant galaxies', () => {
    expect(BACKGROUND_SPHERE_RADIUS_STARS).toBe(BACKGROUND_SPHERE_RADIUS_CONSTELLATIONS);
    expect(BACKGROUND_SPHERE_RADIUS_STARS).toBeLessThan(BACKGROUND_SPHERE_RADIUS_NEBULAE);
    expect(BACKGROUND_SPHERE_RADIUS_NEBULAE).toBeLessThan(BACKGROUND_SPHERE_RADIUS_MILKYWAY);
    expect(BACKGROUND_SPHERE_RADIUS_MILKYWAY).toBeLessThan(BACKGROUND_SPHERE_RADIUS_GALAXIES);
  });

  it('should order celestial sphere render orders back-to-front behind foreground transparents', () => {
    expect(BACKGROUND_RENDER_ORDER_GALAXIES).toBeLessThan(BACKGROUND_RENDER_ORDER_MILKYWAY);
    expect(BACKGROUND_RENDER_ORDER_MILKYWAY).toBeLessThan(BACKGROUND_RENDER_ORDER_NEBULAE);
    expect(BACKGROUND_RENDER_ORDER_NEBULAE).toBeLessThan(BACKGROUND_RENDER_ORDER_STARS);
    expect(BACKGROUND_RENDER_ORDER_STARS).toBeLessThan(BACKGROUND_RENDER_ORDER_CONSTELLATIONS);
    expect(BACKGROUND_RENDER_ORDER_CONSTELLATIONS).toBeLessThan(0);
  });
});
