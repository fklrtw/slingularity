import { render } from '@testing-library/react';
import { DataTexture } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_NEBULA_DENSITY,
  BACKGROUND_NEBULA_OPACITY,
  BACKGROUND_RENDER_ORDER_NEBULAE,
} from '../../components/environment/background.config';
import { type GameState, useGameStore } from '../../store';
import { generateNoiseTexture, getCachedNoiseTexture, getNebulaOpacity, Nebulae } from './nebulae';

vi.mock('../../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

vi.mock('../../hooks/use-theme-colors', () => ({
  useThemeColors: () => ({ nebulaPalette: ['#ff0000', '#00ff00'] }),
}));

describe('Nebulae Component', () => {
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

  it('should render a group with nebula meshes', () => {
    const { container } = render(<Nebulae />);
    const groups = container.querySelectorAll('group');
    const meshes = container.querySelectorAll('mesh');

    expect(groups.length).toBeGreaterThan(0);
    expect(meshes.length).toBeGreaterThan(0); // Driven by BACKGROUND_NEBULA_COUNT
    for (const mesh of meshes) {
      expect(mesh.getAttribute('renderorder')).toBe(String(BACKGROUND_RENDER_ORDER_NEBULAE));
    }
  });

  it('should generate a noise texture', () => {
    const rng = vi.fn().mockReturnValue(0.5);
    const tex = generateNoiseTexture(4, rng);
    expect(tex).toBeDefined();
    expect(tex.image.width).toBe(4);
    expect(tex.image.height).toBe(4);
    expect(tex.image.data).toBeInstanceOf(Uint8Array);
  });

  it('should select lower opacity when post-processing is enabled', () => {
    // verify post-processing keeps nebulae subtle with negative density
    expect(getNebulaOpacity(true)).toBe(BACKGROUND_NEBULA_OPACITY.high);
    expect(getNebulaOpacity(false)).toBe(BACKGROUND_NEBULA_OPACITY.low);
    expect(BACKGROUND_NEBULA_OPACITY.high).toBeLessThan(BACKGROUND_NEBULA_OPACITY.low);
    expect(BACKGROUND_NEBULA_DENSITY).toBeLessThan(0);
  });

  it('should update shader material opacity uniforms when post-processing is toggled', () => {
    const mockState = {
      resetCounter: 0,
      settings: {
        detailLevel: 'high',
        postProcessing: true,
        sfxVolume: 1.0,
        musicVolume: 1.0,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(mockState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(mockState);

    const { container, rerender } = render(<Nebulae />);
    const shaderMaterialElements = Array.from(
      container.querySelectorAll('shadermaterial'),
    ) as Array<Element & { uniforms?: { opacity: { value: number } } }>;
    expect(shaderMaterialElements.length).toBeGreaterThan(0);

    // attach mock uniforms onto rendered shadermaterial DOM nodes to observe live ref mutation
    for (const shaderMaterialElement of shaderMaterialElements) {
      shaderMaterialElement.uniforms = { opacity: { value: 0 } };
    }

    mockState.settings.postProcessing = false;
    rerender(<Nebulae />);
    for (const shaderMaterialElement of shaderMaterialElements) {
      expect(shaderMaterialElement.uniforms?.opacity.value).toBe(BACKGROUND_NEBULA_OPACITY.low);
    }

    mockState.settings.postProcessing = true;
    rerender(<Nebulae />);
    for (const shaderMaterialElement of shaderMaterialElements) {
      expect(shaderMaterialElement.uniforms?.opacity.value).toBe(BACKGROUND_NEBULA_OPACITY.high);
    }
  });

  it('should reuse the cached DataTexture across resetCounter changes without disposing on unmount', () => {
    const firstTexture = getCachedNoiseTexture(16);
    const secondTexture = getCachedNoiseTexture(16);
    expect(secondTexture).toBe(firstTexture);

    const disposeSpy = vi.spyOn(DataTexture.prototype, 'dispose');
    const { unmount } = render(<Nebulae />);

    unmount();
    expect(disposeSpy).not.toHaveBeenCalled();
    disposeSpy.mockRestore();
  });
});
