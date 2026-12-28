import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../store';
import { Sun, sunFragmentShader } from './sun';

vi.mock('../store', () => {
  const store = {
    settings: { shaders: 'advanced', detailLevel: 'high', sfxVolume: 1.0, musicVolume: 1.0 },
    sunStatus: 'normal',
    sunRemnant: 'white-dwarf',
  };
  return {
    useGameStore: vi.fn((selector) => selector(store)),
  };
});

vi.mock('../hooks/use-theme-colors', () => ({
  useThemeColors: () => ({ themeHighlight: '#ff0000', sunColorScale: vi.fn() }),
}));

vi.mock('../hooks/use-sun-effects', () => ({
  useSunEffects: vi.fn(),
}));

describe('Sun Component Shaders', () => {
  it('should implement turbulent 3D fBM solar granulation and convection cells', () => {
    expect(sunFragmentShader).toContain('float sunFbm3D(vec3 coordinates)');
    expect(sunFragmentShader).toContain('hotGranules');
    expect(sunFragmentShader).toContain('coolSpots');
  });

  it('should implement limb darkening and coronal fresnel rim lighting', () => {
    expect(sunFragmentShader).toContain('limbDarkening');
    expect(sunFragmentShader).toContain('float fresnel = pow(1.0 - centerFactor, 1.5);');
    expect(sunFragmentShader).toContain('vec3 rim = rimColor * smoothstep(0.25, 0.92, fresnel)');
  });

  it('should include time-based animation uniforms', () => {
    expect(sunFragmentShader).toContain('uniform float time;');
    expect(sunFragmentShader).toContain('uniform vec3 uColor;');
  });
});

describe('Sun Component', () => {
  it('should render the Sun group, light, core and glow layers', () => {
    const { container } = render(<Sun />);

    const pointLights = container.querySelectorAll('pointLight');
    expect(pointLights.length).toBe(1);

    const meshes = container.querySelectorAll('mesh');
    expect(meshes.length).toBeGreaterThan(0);
  });

  it('should render the brilliant white flash overlay during supernova_flash', () => {
    // biome-ignore lint/suspicious/noExplicitAny: test mock for Zustand selector
    vi.mocked(useGameStore).mockImplementation((selector: any) =>
      selector({
        settings: { shaders: 'advanced', detailLevel: 'high' },
        sunStatus: 'supernova_flash',
        sunRemnant: 'white-dwarf',
      }),
    );

    const { container } = render(<Sun />);
    const meshes = container.querySelectorAll('mesh');
    // core (1) + glow layers (3) + flash overlay (1) = 5
    expect(meshes.length).toBe(5);
  });
});
