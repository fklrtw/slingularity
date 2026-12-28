import { render } from '@testing-library/react';
import { Color, Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_GALAXY_OPACITY,
  BACKGROUND_RENDER_ORDER_GALAXIES,
} from '../../components/environment/background.config';
import { type GameState, useGameStore } from '../../store';
import { Galaxies, getGalaxyOpacity } from './galaxies';

vi.mock('../../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

describe('Galaxies Component', () => {
  beforeEach(() => {
    const state = {
      settings: {
        postProcessing: true,
      },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (gameState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);
  });

  it('should return null if data is empty', () => {
    const { container } = render(<Galaxies data={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it('should render galaxies based on data', () => {
    const data = [
      { position: new Vector3(0, 0, 0), color: new Color('#ff0000'), size: 10, type: 0 },
      { position: new Vector3(10, 0, 0), color: new Color('#00ff00'), size: 20, type: 1 },
    ];

    const { container } = render(<Galaxies data={data} />);
    const meshes = container.querySelectorAll('mesh');
    expect(meshes.length).toBe(2);
    for (const mesh of meshes) {
      expect(mesh.getAttribute('renderorder')).toBe(String(BACKGROUND_RENDER_ORDER_GALAXIES));
    }
  });

  it('should select lower opacity when post-processing is enabled', () => {
    expect(getGalaxyOpacity(true)).toBe(BACKGROUND_GALAXY_OPACITY.high);
    expect(getGalaxyOpacity(false)).toBe(BACKGROUND_GALAXY_OPACITY.low);
    expect(BACKGROUND_GALAXY_OPACITY.high).toBeLessThan(BACKGROUND_GALAXY_OPACITY.low);
  });

  it('should update shader material opacity uniforms in place when post-processing is toggled', () => {
    const mockState = {
      settings: {
        postProcessing: true,
      },
    } as unknown as GameState;

    vi.mocked(useGameStore).mockImplementation((selector: (gameState: GameState) => unknown) =>
      selector(mockState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(mockState);

    const data = [
      { position: new Vector3(0, 0, 0), color: new Color('#ff0000'), size: 10, type: 0 },
    ];

    const { container, rerender } = render(<Galaxies data={data} />);
    const shaderMaterialElement = container.querySelector('shadermaterial') as
      | (Element & { uniforms?: { opacity: { value: number } } })
      | null;
    expect(shaderMaterialElement).toBeTruthy();

    if (shaderMaterialElement) {
      shaderMaterialElement.uniforms = { opacity: { value: 0 } };
    }

    mockState.settings.postProcessing = false;
    rerender(<Galaxies data={data} />);
    expect(shaderMaterialElement?.uniforms?.opacity.value).toBe(BACKGROUND_GALAXY_OPACITY.low);

    mockState.settings.postProcessing = true;
    rerender(<Galaxies data={data} />);
    expect(shaderMaterialElement?.uniforms?.opacity.value).toBe(BACKGROUND_GALAXY_OPACITY.high);
  });
});
