import { act, type RenderResult, render } from '@testing-library/react';
import type React from 'react';
import { Euler } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../../store';
import { Background } from './background';
import {
  BACKGROUND_RENDER_ORDER_CONSTELLATIONS,
  BACKGROUND_RENDER_ORDER_STARS,
} from './background.config';

// mock r3f
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
  useThree: () => ({ size: { width: 1000, height: 1000 } }),
  useMemo: (fn: () => unknown) => fn(),
}));

// mock drei
vi.mock('@react-three/drei', () => ({
  Points: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="points">{children}</div>
  ),
  Line: () => <div data-testid="line" />,
}));

// mock entities
vi.mock('../../entities/background/nebulae', () => ({
  Nebulae: () => <div data-testid="nebulae" />,
}));
vi.mock('../../entities/background/milky-way', () => ({
  MilkyWay: () => <div data-testid="milkyway" />,
  getJ2000GalacticRotation: () => new Euler(0, 0, 0),
}));
vi.mock('../../entities/background/galaxies', () => ({
  Galaxies: () => <div data-testid="galaxies" />,
}));

// mock global fetch
vi.stubGlobal(
  'fetch',
  vi.fn().mockImplementation(() =>
    Promise.resolve({
      json: () => Promise.resolve({ features: [] }),
    }),
  ),
);

describe('Background', () => {
  beforeEach(() => {
    useGameStore.setState({
      settings: {
        ...useGameStore.getState().settings,
        shaders: 'advanced',
        detailLevel: 'high',
      },
    });
  });

  it('renders all deep-sky layers on high detail', async () => {
    let result: RenderResult | undefined;
    await act(async () => {
      result = render(<Background />);
    });

    expect(result?.getByTestId('nebulae')).toBeTruthy();
    expect(result?.getByTestId('milkyway')).toBeTruthy();
    expect(result?.getByTestId('galaxies')).toBeTruthy();
    expect(result?.container.querySelector('points')?.getAttribute('renderorder')).toBe(
      String(BACKGROUND_RENDER_ORDER_STARS),
    );
    expect(result?.container.querySelector('linesegments')?.getAttribute('renderorder')).toBe(
      String(BACKGROUND_RENDER_ORDER_CONSTELLATIONS),
    );
  });

  it('renders galaxies on medium detail and hides deep-sky layers on low detail', async () => {
    useGameStore.setState({
      settings: {
        ...useGameStore.getState().settings,
        shaders: 'advanced',
        detailLevel: 'medium',
      },
    });

    let mediumResult: RenderResult | undefined;
    await act(async () => {
      mediumResult = render(<Background />);
    });

    expect(mediumResult?.getByTestId('galaxies')).toBeTruthy();
    expect(mediumResult?.getByTestId('milkyway')).toBeTruthy();
    expect(mediumResult?.getByTestId('nebulae')).toBeTruthy();
    mediumResult?.unmount();

    useGameStore.setState({
      settings: {
        ...useGameStore.getState().settings,
        shaders: 'advanced',
        detailLevel: 'low',
      },
    });

    let lowResult: RenderResult | undefined;
    await act(async () => {
      lowResult = render(<Background />);
    });

    expect(lowResult?.queryByTestId('galaxies')).toBeNull();
    expect(lowResult?.queryByTestId('milkyway')).toBeNull();
    expect(lowResult?.queryByTestId('nebulae')).toBeNull();
  });

  it('hides individual layers when visibility props are false', async () => {
    let result: RenderResult | undefined;
    await act(async () => {
      result = render(
        <Background
          showStars={false}
          showConstellations={false}
          showNebulae={false}
          showMilkyWay={false}
          showGalaxies={false}
        />,
      );
    });

    expect(result?.queryByTestId('galaxies')).toBeNull();
    expect(result?.queryByTestId('milkyway')).toBeNull();
    expect(result?.queryByTestId('nebulae')).toBeNull();
    expect(result?.container.querySelector('points')).toBeNull();
    expect(result?.container.querySelector('linesegments')).toBeNull();
  });
});
