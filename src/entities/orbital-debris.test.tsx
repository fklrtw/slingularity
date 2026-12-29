import { type RenderCallback, useFrame } from '@react-three/fiber';
import { render } from '@testing-library/react';
import type { RefObject } from 'react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOrbitalDebrisPool } from '../physics/orbital-debris-physics';
import { type GameState, useGameStore } from '../store';
import {
  createOrbitalDebrisArcBuffers,
  OrbitalDebris,
  populateOrbitalDebrisArcBuffers,
} from './orbital-debris';
import { ORBITAL_DEBRIS_ARC_SEGMENTS } from './orbital-debris.config';
import type { SystemRefData } from './solar-system';

vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

describe('OrbitalDebris component and arc buffers', () => {
  let frameCallback: RenderCallback;

  const baseState = {
    resetCounter: 0,
    level: 1,
    settingsMenuOpen: false,
    privacyMenuOpen: false,
    creditsMenuOpen: false,
    isLoadingLevel: false,
    annihilatedPlanets: new Set<number>(),
    settings: { shaders: 'advanced' },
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

  it('populates predicted trajectory arcs for active chunks', () => {
    const pool = createOrbitalDebrisPool(4);
    pool.activeCount = 1;
    pool.positions[0] = 100;
    pool.positions[1] = 0;
    pool.velocities[0] = 0;
    pool.velocities[1] = 240;
    pool.radii[0] = 2;
    pool.colors[0] = 1;
    pool.colors[1] = 0.5;
    pool.colors[2] = 0.2;

    const arcBuffers = createOrbitalDebrisArcBuffers(4, ORBITAL_DEBRIS_ARC_SEGMENTS);
    const writtenVertices = populateOrbitalDebrisArcBuffers(
      pool,
      [
        {
          id: 'sun',
          position: new Vector3(0, 0, 0),
          velocity: new Vector3(0, 0, 0),
          mass: 20000,
          radius: 10,
          atmosphereRadius: 10,
          crashRadius: 10,
          isSun: true,
        },
      ],
      new Set(),
      arcBuffers,
      ORBITAL_DEBRIS_ARC_SEGMENTS,
      0.55,
    );

    expect(writtenVertices).toBe(ORBITAL_DEBRIS_ARC_SEGMENTS * 2);
    // first point starts at chunk position relative to the Sun
    expect(arcBuffers.positions[0]).toBeCloseTo(100, 4);
    expect(arcBuffers.positions[1]).toBeCloseTo(0, 4);
  });

  it('stays hidden when idle and updates when debris chunks become active', () => {
    const pool = createOrbitalDebrisPool(4);
    const systemRef = {
      current: {
        planets: [
          {
            id: 'sun',
            position: new Vector3(0, 0, 0),
            velocity: new Vector3(0, 0, 0),
            mass: 20000,
            radius: 10,
            atmosphereRadius: 10,
            crashRadius: 10,
            isSun: true,
          },
        ],
        portalDist: 250,
        portalPosition: new Vector3(250, 0, 0),
        shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
        counter: 0,
        physicsAlpha: 0.5,
        orbitalDebris: pool,
      },
    } as unknown as RefObject<SystemRefData>;

    const { container } = render(<OrbitalDebris systemRef={systemRef} />);
    const instancedElements = Array.from(container.querySelectorAll('instancedmesh')).map(
      (element) => {
        const stub = element as unknown as {
          setMatrixAt: ReturnType<typeof vi.fn>;
          setColorAt: ReturnType<typeof vi.fn>;
          instanceMatrix: { needsUpdate: boolean };
          instanceColor: { needsUpdate: boolean };
          count: number;
          visible: boolean;
        };
        stub.setMatrixAt = vi.fn();
        stub.setColorAt = vi.fn();
        stub.instanceMatrix = { needsUpdate: false };
        stub.instanceColor = { needsUpdate: false };
        return stub;
      },
    );
    const lineSegmentsElement = container.querySelector('linesegments') as unknown as {
      visible: boolean;
    };
    expect(instancedElements).toHaveLength(3);
    expect(lineSegmentsElement).not.toBeNull();

    // idle frame should execute cleanly without uploading any instance buffers
    expect(() => frameCallback({} as never, 0.016)).not.toThrow();
    for (const element of instancedElements) {
      expect(element.setMatrixAt).not.toHaveBeenCalled();
    }

    // activate one concave cratered chunk (variant 1) and verify compaction into its matching mesh
    pool.activeCount = 1;
    pool.previousPositions[0] = 90;
    pool.previousPositions[1] = 0;
    pool.positions[0] = 100;
    pool.positions[1] = 0;
    pool.velocities[0] = 0;
    pool.velocities[1] = 220;
    pool.radii[0] = 2.0;
    pool.colors[0] = 0.8;
    pool.colors[1] = 0.9;
    pool.colors[2] = 1.0;
    pool.shapeVariants[0] = 1;

    expect(() => frameCallback({} as never, 0.016)).not.toThrow();
    expect(instancedElements[0].setMatrixAt).not.toHaveBeenCalled();
    expect(instancedElements[1].setMatrixAt).toHaveBeenCalledTimes(1);
    expect(instancedElements[1].setColorAt).toHaveBeenCalledTimes(1);
    expect(instancedElements[1].count).toBe(1);
    expect(instancedElements[1].visible).toBe(true);
    expect(instancedElements[1].instanceMatrix.needsUpdate).toBe(true);
    expect(instancedElements[1].instanceColor.needsUpdate).toBe(true);
    expect(instancedElements[2].setMatrixAt).not.toHaveBeenCalled();
    expect(lineSegmentsElement.visible).toBe(true);

    // clearing the pool triggers the idle early-out hide path across all variant pools
    pool.activeCount = 0;
    expect(() => frameCallback({} as never, 0.016)).not.toThrow();
    for (const element of instancedElements) {
      expect(element.count).toBe(0);
      expect(element.visible).toBe(false);
    }
    expect(lineSegmentsElement.visible).toBe(false);
  });
});
