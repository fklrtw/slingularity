import { render } from '@testing-library/react';
import type { RefObject } from 'react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type GameState, useGameStore } from '../store';
import {
  AnnihilationDebris,
  clearDebrisPoolState,
  createDebrisPoolState,
  spawnDebrisBurst,
  stepDebrisPool,
} from './annihilation-debris';
import type { SystemRefData } from './solar-system';

vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

describe('AnnihilationDebris pool engine', () => {
  it('should spawn cone-constrained bursts and wrap cleanly at pool capacity', () => {
    const pool = createDebrisPoolState(5);
    const deterministicValues = [0.2, 0.8, 0.5, 0.3, 0.7, 0.4];
    let randomIndex = 0;
    const randomFn = () => {
      const value = deterministicValues[randomIndex % deterministicValues.length];
      randomIndex++;
      return value;
    };

    spawnDebrisBurst(pool, {
      count: 7,
      originX: 50,
      originY: 0,
      originZ: 0,
      velocityX: 200,
      velocityY: 0,
      spawnJitterRadius: 1,
      coneHalfAngle: 0.5,
      minSpeed: 20,
      maxSpeed: 40,
      minLifetime: 1.0,
      maxLifetime: 1.5,
      minScale: 0.5,
      maxScale: 1.0,
      maxSpinRate: 0,
      primaryColorHex: '#ff4444',
      secondaryColorHex: '#00ffff',
      randomFn,
    });

    // capacity is clamped at 5 via ring overwrite
    expect(pool.activeCount).toBe(5);
    // every particle travels predominantly forward (+X) inside the cone
    for (let index = 0; index < pool.activeCount; index++) {
      const offset = index * 3;
      expect(pool.velocities[offset]).toBeGreaterThan(0);
    }
  });

  it('should offset 3D chunks forward in +Z above the z = 0 mist cone plane', () => {
    const pool = createDebrisPoolState(3);
    spawnDebrisBurst(pool, {
      count: 2,
      originX: 0,
      originY: 0,
      originZ: 0,
      velocityX: 100,
      velocityY: 0,
      spawnJitterRadius: 0,
      coneHalfAngle: Math.PI,
      minSpeed: 10,
      maxSpeed: 20,
      minLifetime: 1.0,
      maxLifetime: 1.0,
      minScale: 0.5,
      maxScale: 0.5,
      maxSpinRate: 5.0,
      primaryColorHex: '#ffffff',
      secondaryColorHex: '#ff4444',
      randomFn: () => 0.5,
    });

    expect(pool.positions[2]).toBeGreaterThan(0);
    expect(pool.velocities[2]).toBeGreaterThanOrEqual(0);
  });

  it('should apply solar-wind push away from the Sun, drag, and O(1) swap compaction', () => {
    const pool = createDebrisPoolState(4);
    spawnDebrisBurst(pool, {
      count: 2,
      originX: 100,
      originY: 0,
      originZ: 0,
      velocityX: 0,
      velocityY: 0,
      spawnJitterRadius: 0,
      coneHalfAngle: Math.PI,
      minSpeed: 0,
      maxSpeed: 0,
      minLifetime: 0.5,
      maxLifetime: 0.5,
      minScale: 1,
      maxScale: 1,
      maxSpinRate: 0,
      primaryColorHex: '#ffffff',
      secondaryColorHex: '#ffffff',
      randomFn: () => 0.5,
    });

    // give slot 0 a short lifetime so it expires and gets compacted by slot 1
    pool.lifetimes[0] = 0.05;
    pool.lifetimes[1] = 1.0;

    const initialX = pool.positions[3];
    const remainingCount = stepDebrisPool(pool, 0.1, 20, 1.0);
    expect(remainingCount).toBe(1);
    expect(pool.activeCount).toBe(1);
    // surviving particle moved outward along +X due to solar wind
    expect(pool.positions[0]).toBeGreaterThan(initialX);

    clearDebrisPoolState(pool);
    expect(pool.activeCount).toBe(0);
    expect(pool.writeCursor).toBe(0);
  });
});

describe('AnnihilationDebris component', () => {
  const createMockState = (detailLevel: 'low' | 'medium' | 'high') =>
    ({
      level: 1,
      resetCounter: 0,
      settings: {
        detailLevel,
      },
    }) as unknown as GameState;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should omit the 3D chunk pool on low detail and register emitter on systemRef', () => {
    const state = createMockState('low');
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    const systemRef = {
      current: {
        planets: [],
        portalDist: 100,
        portalPosition: new Vector3(),
        shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
        counter: 0,
      },
    } as RefObject<SystemRefData>;

    const { container } = render(<AnnihilationDebris systemRef={systemRef} />);
    expect(container.querySelectorAll('instancedmesh')).toHaveLength(1);
    expect(typeof systemRef.current.emitAnnihilationDebris).toBe('function');
  });

  it('should mount both chunk and spark InstancedMesh pools on high detail', () => {
    const state = createMockState('high');
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    const systemRef = {
      current: {
        planets: [],
        portalDist: 100,
        portalPosition: new Vector3(),
        shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
        counter: 0,
      },
    } as RefObject<SystemRefData>;

    const { container } = render(<AnnihilationDebris systemRef={systemRef} />);
    expect(container.querySelectorAll('instancedmesh')).toHaveLength(2);
    expect(typeof systemRef.current.emitAnnihilationDebris).toBe('function');
  });
});
