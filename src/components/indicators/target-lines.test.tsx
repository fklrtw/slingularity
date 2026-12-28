/* biome-ignore-all lint/suspicious/noExplicitAny: test mocks for R3F and Zustand store */

import { render } from '@testing-library/react';
import React from 'react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SystemRefData } from '../../entities/solar-system';
import { type GameState, useGameStore } from '../../store';
import { TargetLines } from './target-lines';

// Mock @react-three/fiber
let capturedFrameCallback: ((state: any, delta: number) => void) | null = null;
vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: (state: any, delta: number) => void) => {
    capturedFrameCallback = callback;
    React.useEffect(() => {
      callback({} as any, 0.016);
    }, [callback]);
  },
}));

// Mock Store
vi.mock('../../store', () => {
  const mockGetState = vi.fn();
  const mockUseGameStore = vi.fn().mockImplementation((selector: any) => {
    return selector(mockGetState());
  }) as any;
  mockUseGameStore.getState = mockGetState;

  return {
    useGameStore: mockUseGameStore,
  };
});

describe('TargetLines Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const baseSystemData = {
    planets: [
      { isSun: true, position: new Vector3(0, 0, 0) },
      { id: 'p1', position: new Vector3(100, 0, 0), isPlanet: true },
      { id: 'p2', position: new Vector3(200, 0, 0), isPlanet: true },
    ],
    counter: 0,
    portalPosition: new Vector3(),
    portalDist: 300,
    shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
  } as unknown as SystemRefData;

  it('should return null if systemData is missing or counter does not match', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      annihilatedPlanets: new Set(),
      portalPosition: new Vector3(300, 0, 0),
      resetCounter: 1, // Mismatch
    } as unknown as GameState);

    const { container } = render(<TargetLines systemData={baseSystemData} />);
    expect(container.firstChild).toBeNull();
  });

  it('should calculate lines connecting consecutive planets and the portal', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      annihilatedPlanets: new Set(),
      portalPosition: new Vector3(300, 0, 0),
      resetCounter: 0,
    } as unknown as GameState);

    const { container } = render(<TargetLines systemData={baseSystemData} />);
    const geom = container.querySelector('buffergeometry') as any;
    expect(geom).not.toBeNull();

    // Verify connections were calculated and stored on ref for rendering
    expect(geom._testConnectionCount).toBe(2);

    // First connection (p1 -> p2)
    const points1 = Array.from(geom._testPositions.slice(0, 6));
    expect(points1).toEqual([100, 0, 0, 200, 0, 0]);

    // Second connection (p2 -> portal)
    const points2 = Array.from(geom._testPositions.slice(6, 12));
    expect(points2).toEqual([200, 0, 0, 300, 0, 0]);
  });

  it('should skip sun and annihilated planets', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      annihilatedPlanets: new Set([1]), // p1 is annihilated
      portalPosition: new Vector3(300, 0, 0),
      resetCounter: 0,
    } as unknown as GameState);

    const { container } = render(<TargetLines systemData={baseSystemData} />);
    const geom = container.querySelector('buffergeometry') as any;
    expect(geom).not.toBeNull();

    expect(geom._testConnectionCount).toBe(1);

    // Only p2 -> portal connection
    const points = Array.from(geom._testPositions.slice(0, 6));
    expect(points).toEqual([200, 0, 0, 300, 0, 0]);
  });

  it('should disable frustum culling and compute line distances on the lineSegments object', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      annihilatedPlanets: new Set(),
      portalPosition: new Vector3(300, 0, 0),
      resetCounter: 0,
    } as unknown as GameState);

    const { container } = render(<TargetLines systemData={baseSystemData} />);
    const lineSegmentsElement = container.querySelector('linesegments') as any;
    expect(lineSegmentsElement).not.toBeNull();
    const reactPropsKey = Object.keys(lineSegmentsElement).find((key) =>
      key.startsWith('__reactProps$'),
    );
    expect(reactPropsKey).toBeDefined();
    expect(lineSegmentsElement[reactPropsKey!].frustumCulled).toBe(false);
  });

  it('should fade out retired planet and portal target segments smoothly before removing them', () => {
    vi.mocked(useGameStore.getState).mockReturnValue({
      annihilatedPlanets: new Set(),
      isPortalAnnihilated: false,
      portalPosition: new Vector3(300, 0, 0),
      resetCounter: 0,
    } as unknown as GameState);

    const { container } = render(<TargetLines systemData={baseSystemData} />);
    const geom = container.querySelector('buffergeometry') as any;
    expect(geom._testConnectionCount).toBe(2);
    expect(geom._testColors[3]).toBe(1);
    expect(geom._testColors[11]).toBe(1);

    // annihilate planet 1 and the target portal
    vi.mocked(useGameStore.getState).mockReturnValue({
      annihilatedPlanets: new Set([1]),
      isPortalAnnihilated: true,
      portalPosition: new Vector3(300, 0, 0),
      resetCounter: 0,
    } as unknown as GameState);

    // step forward slightly: both segments stay rendered with reduced alpha
    capturedFrameCallback?.({} as any, 0.1);
    expect(geom._testConnectionCount).toBe(2);
    expect(geom._testColors[3]).toBeLessThan(1);
    expect(geom._testColors[3]).toBeGreaterThan(0);
    expect(geom._testColors[11]).toBeLessThan(1);
    expect(geom._testColors[11]).toBeGreaterThan(0);

    // step forward past the fade duration (with clamped dt steps of 0.033s)
    for (let step = 0; step < 50; step++) {
      capturedFrameCallback?.({} as any, 0.1);
    }
    expect(geom._testConnectionCount).toBe(0);
  });
});
