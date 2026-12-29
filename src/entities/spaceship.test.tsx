import { useGLTF, useTexture } from '@react-three/drei';
import { render } from '@testing-library/react';
import type React from 'react';
import type { Mesh } from 'three';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type GameState, useGameStore } from '../store';
import type { SystemRefData } from './solar-system';
import { Spaceship } from './spaceship';

vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

// Mock the store
vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

// Mock simulation hooks
vi.mock('../hooks/use-spaceship-simulation', () => ({
  useSpaceshipSimulation: vi.fn(() => ({
    shockwaveRef: { current: null },
    spaceshipMeshRef: { current: null },
    laserPoints: null,
    trailRef: { current: null },
    boostIntensityRef: { current: 0 },
    boostEventCounterRef: { current: 0 },
    boostPlumesGroupRef: { current: null },
    boostPlumeOuterMaterialRef: { current: null },
    boostPlumeInnerMaterialRef: { current: null },
  })),
}));

// Mock app.config to provide missing constants
vi.mock('../app.config', () => ({
  APP_MIN_LAST_PLANET_DIST: 500,
  APP_SUN_POS: new Vector3(0, 0, 0),
}));

vi.mock('@react-three/drei', async () => {
  const actual = await vi.importActual('@react-three/drei');
  return {
    ...actual,
    Line: () => null,
    useGLTF: vi.fn().mockReturnValue({ scene: { clone: () => ({ traverse: vi.fn() }) } }),
    useTexture: vi.fn().mockReturnValue({ clone: () => ({ wrapS: 0, wrapT: 0 }) }),
  };
});

describe('Spaceship component', () => {
  const initialPosition = new Vector3(100, 0, 0);
  const initialVelocity = new Vector3(0, 10, 0);
  const systemRef = {
    current: { planets: [], counter: 0 },
  } as unknown as React.RefObject<SystemRefData>;
  const spaceshipRef = { current: null } as React.RefObject<Mesh | null>;

  const defaultState = {
    isDebug: false,
    settings: { sfxVolume: 1.0, musicVolume: 1.0 },
  } as unknown as GameState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(defaultState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(defaultState);
  });

  it('should render a group with cones', () => {
    const { container } = render(
      <Spaceship
        initialPosition={initialPosition}
        initialVelocity={initialVelocity}
        initialOrbitDirection={1}
        systemRef={systemRef}
        spaceshipRef={spaceshipRef}
        resetCounter={0}
      />,
    );

    const group = container.querySelector('group');
    expect(group).toBeTruthy();
  });

  it('should resolve model and texture paths relative to Vite base URL', () => {
    render(
      <Spaceship
        initialPosition={initialPosition}
        initialVelocity={initialVelocity}
        initialOrbitDirection={1}
        systemRef={systemRef}
        spaceshipRef={spaceshipRef}
        resetCounter={0}
      />,
    );

    expect(useGLTF).toHaveBeenCalledWith(
      `${import.meta.env.BASE_URL}models/low_poly_space_ship.glb`,
    );
    expect(useTexture).toHaveBeenCalledWith(
      `${import.meta.env.BASE_URL}models/textures/Material_baseColor.png`,
    );
  });

  it('keeps the mounted pointLight count identical across high and low detail tiers and tier switches', () => {
    const setDetailState = (spaceshipDetail: 'low' | 'high') => {
      const nextState = {
        ...defaultState,
        settings: {
          ...defaultState.settings,
          spaceshipDetail,
        },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
        selector(nextState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(nextState);
    };

    setDetailState('high');
    const { container, rerender } = render(
      <Spaceship
        initialPosition={initialPosition}
        initialVelocity={initialVelocity}
        initialOrbitDirection={1}
        systemRef={systemRef}
        spaceshipRef={spaceshipRef}
        resetCounter={0}
      />,
    );
    const highLights = Array.from(container.querySelectorAll('pointLight'));
    expect(highLights.length).toBe(2);
    expect(highLights.map((light) => light.getAttribute('intensity'))).toEqual(['150', '15']);

    // switch to low detail: same mounted pointLight count, zero intensity
    setDetailState('low');
    rerender(
      <Spaceship
        initialPosition={initialPosition}
        initialVelocity={initialVelocity}
        initialOrbitDirection={1}
        systemRef={systemRef}
        spaceshipRef={spaceshipRef}
        resetCounter={0}
      />,
    );
    const lowLights = Array.from(container.querySelectorAll('pointLight'));
    expect(lowLights.length).toBe(2);
    expect(lowLights.map((light) => light.getAttribute('intensity'))).toEqual(['0', '0']);

    // switch back to high detail: still the same mounted pointLight count
    setDetailState('high');
    rerender(
      <Spaceship
        initialPosition={initialPosition}
        initialVelocity={initialVelocity}
        initialOrbitDirection={1}
        systemRef={systemRef}
        spaceshipRef={spaceshipRef}
        resetCounter={0}
      />,
    );
    const restoredHighLights = Array.from(container.querySelectorAll('pointLight'));
    expect(restoredHighLights.length).toBe(2);
    expect(restoredHighLights.map((light) => light.getAttribute('intensity'))).toEqual([
      '150',
      '15',
    ]);
  });
});
