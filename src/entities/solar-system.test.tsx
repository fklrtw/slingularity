import { render } from '@testing-library/react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type GameState, useGameStore } from '../store';
import type { SystemRefData } from './solar-system';
import { SolarSystem } from './solar-system';
import { SOLAR_SYSTEM_ANNIHILATOR_POOL_SIZE } from './solar-system.config';

// mock dependencies
vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

vi.mock('./comet-tail', () => ({
  CometTail: () => <mesh data-testid="comet-tail" />,
}));

vi.mock('../hooks/use-theme-colors', () => ({
  useThemeColors: () => ({
    themePrimarySoft: { getStyle: () => '#ff0000' },
  }),
}));

vi.mock('../hooks/use-solar-system-effects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hooks/use-solar-system-effects')>();
  return {
    ...actual,
    useSolarSystemEffects: vi.fn(),
  };
});

describe('SolarSystem Component', () => {
  const baseState = {
    resetCounter: 0,
    annihilatedPlanets: new Set(),
    isDebug: false,
    settings: {
      shadows: true,
      shaders: 'advanced',
      detailLevel: 'high',
      autoPerformance: true,
      sfxVolume: 1.0,
      musicVolume: 1.0,
    },
  } as unknown as GameState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(baseState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(baseState);
  });

  const baseSystemData = {
    planets: [
      { id: 'sun', isSun: true, position: new Vector3(0, 0, 0) },
      { id: 'p1', position: new Vector3(100, 0, 0), hasRings: true },
      { id: 'p2', position: new Vector3(200, 0, 0), hasRings: false },
    ],
    counter: 0,
    portalPosition: new Vector3(),
    portalDist: 300,
    shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
  } as unknown as SystemRefData;

  const systemRef = { current: baseSystemData };

  it('keeps all 4 instancedMesh pools mounted for shader warmup', () => {
    const { container } = render(<SolarSystem systemData={baseSystemData} systemRef={systemRef} />);

    // all 4 pools remain mounted so ShaderWarmup compiles every shader on Level 1
    const instancedMeshes = container.querySelectorAll('instancedmesh');
    expect(instancedMeshes.length).toBe(4);
    expect(container.querySelector('[name="planets-instanced"]')).toBeTruthy();
    expect(container.querySelector('[name="comets-instanced"]')).toBeTruthy();
    expect(container.querySelector('[name="rings-instanced"]')).toBeTruthy();
    expect(container.querySelector('[name="bands-instanced"]')).toBeTruthy();

    // fixed-size annihilator shockwave pool
    const meshes = container.querySelectorAll('mesh');
    expect(meshes.length).toBe(SOLAR_SYSTEM_ANNIHILATOR_POOL_SIZE);
  });

  it('keeps all 4 instancedMesh pools mounted alongside CometTail components when only a Comet is present', () => {
    const systemWithComet = {
      planets: [
        { id: 'sun', isSun: true, position: new Vector3(0, 0, 0) },
        {
          id: 'c1',
          isComet: true,
          position: new Vector3(150, 0, 0),
          radius: 2,
          velocity: new Vector3(0, 100, 0),
        },
      ],
      counter: 0,
      portalPosition: new Vector3(),
      portalDist: 300,
      shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
    } as unknown as SystemRefData;

    const { container, getAllByTestId } = render(
      <SolarSystem systemData={systemWithComet} systemRef={{ current: systemWithComet }} />,
    );

    expect(container.querySelectorAll('instancedmesh').length).toBe(4);
    expect(getAllByTestId('comet-tail')).toHaveLength(1);
  });

  it('keeps all 4 instancedMesh pools mounted on resetCounter mismatch', () => {
    const mismatchState = { ...baseState, resetCounter: 1 };
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(mismatchState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(mismatchState);

    const { container } = render(<SolarSystem systemData={baseSystemData} systemRef={systemRef} />);

    expect(container.querySelectorAll('instancedmesh').length).toBe(4);
    expect(container.querySelectorAll('mesh').length).toBe(SOLAR_SYSTEM_ANNIHILATOR_POOL_SIZE);
  });
});
