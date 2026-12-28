import { render } from '@testing-library/react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemRefData } from '../../entities/solar-system';
import { useOrbitLinesEffects } from '../../hooks/use-orbit-lines-effects';
import { type GameState, useGameStore } from '../../store';
import { OrbitLines } from './orbit-lines';

// mock store
vi.mock('../../store', () => ({
  useGameStore: vi.fn(),
}));

// mock useThemeColors
vi.mock('../../hooks/use-theme-colors', () => ({
  useThemeColors: () => ({ themePrimaryDim: '#555555' }),
}));

// mock useOrbitLinesEffects while keeping the real buffer builder
vi.mock('../../hooks/use-orbit-lines-effects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/use-orbit-lines-effects')>();
  return {
    ...actual,
    useOrbitLinesEffects: vi.fn(),
  };
});

describe('OrbitLines Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const baseSystemData = {
    planets: [
      {
        isSun: true,
        position: new Vector3(0, 0, 0),
        semiMajorAxis: 0,
        semiMinorAxis: 0,
        focusOffset: 0,
        id: 'sun',
      },
      {
        id: 'p1',
        position: new Vector3(100, 0, 0),
        semiMajorAxis: 100,
        semiMinorAxis: 80,
        focusOffset: 10,
        color: '#ff0000',
      },
      {
        id: 'p2',
        position: new Vector3(200, 0, 0),
        semiMajorAxis: 200,
        semiMinorAxis: 180,
        focusOffset: 20,
      },
    ],
    counter: 0,
  } as unknown as SystemRefData;

  it('should return null if systemData counter does not match resetCounter', () => {
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector({
        resetCounter: 1,
      } as unknown as GameState),
    );

    const { container } = render(<OrbitLines systemData={baseSystemData} />);
    expect(container.querySelector('lineSegments')).toBeNull();
  });

  it('should render a single merged lineSegments draw call with dashed material', () => {
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector({
        resetCounter: 0,
      } as unknown as GameState),
    );

    const { container } = render(<OrbitLines systemData={baseSystemData} />);

    const lineSegmentsElements = container.querySelectorAll('lineSegments');
    expect(lineSegmentsElements).toHaveLength(1);
    expect(container.querySelector('lineDashedMaterial')).toBeTruthy();

    expect(useOrbitLinesEffects).toHaveBeenCalledTimes(1);
    const callArgs = vi.mocked(useOrbitLinesEffects).mock.calls[0]?.[0];
    expect(callArgs?.bufferData?.planetIndices).toEqual([1, 2]);
    expect(callArgs?.geometry).toBeTruthy();
    expect(callArgs?.geometry?.getAttribute('color')?.itemSize).toBe(4);
  });
});
