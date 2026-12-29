import { render, screen } from '@testing-library/react';
import type React from 'react';
import type { Mesh } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App, { GameLoop } from './app';
import type { SystemRefData } from './entities/solar-system';
import { useCameraEffects } from './hooks/use-camera-effects';
import { useSolarSystemSimulation } from './hooks/use-solar-system-simulation';
import { useGameStore } from './store';

vi.mock('./components/ui/vfx-board', () => ({
  VfxBoard: () => <div data-testid="mock-vfx-board">VFX Board</div>,
}));

// Mock R3F
vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
  useThree: vi.fn((selector) =>
    selector({
      invalidate: vi.fn(),
      gl: {
        info: {
          autoReset: true,
          render: { calls: 0, triangles: 0 },
          memory: { geometries: 0 },
          programs: [],
          reset: vi.fn(),
        },
      },
    }),
  ),
}));

// Mock the store
vi.mock('./store', () => {
  const mockState = {
    settings: {
      autoPerformance: true,
      shadows: true,
      shaders: 'advanced',
      detailLevel: 'high',
      resolutionScale: 'high',
      frameRateLimit: 'native',
      antialiasing: 'high',
      sfxVolume: 1.0,
      musicVolume: 1.0,
    },
    isDebug: false,
    gameStarted: true,
    isLoadingLevel: false,
    levelFinished: false,
    gameOver: false,
    sunStatus: 'normal',
    settingsMenuOpen: false,
    privacyMenuOpen: false,
    creditsMenuOpen: false,
    initLevel: vi.fn(),
    updateSettings: vi.fn(),
  };
  const mockStore = vi.fn((selector) => selector(mockState));
  // biome-ignore lint/suspicious/noExplicitAny: test mock for Zustand store getState
  (mockStore as any).getState = vi.fn(() => mockState);
  // biome-ignore lint/suspicious/noExplicitAny: test mock for Zustand store subscribe
  (mockStore as any).subscribe = vi.fn(() => vi.fn());
  return { useGameStore: mockStore };
});

// Mock simulation hooks
vi.mock('./hooks/use-solar-system-simulation', () => ({
  useSolarSystemSimulation: vi.fn(),
}));
vi.mock('./hooks/use-camera-effects', () => ({
  useCameraEffects: vi.fn(),
}));

describe('GameLoop Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should initialize simulation and camera hooks with correct references', () => {
    const systemRef = { current: { planets: [], counter: 0 } };
    const spaceshipRef = { current: null };

    render(
      <GameLoop
        systemRef={systemRef as unknown as React.RefObject<SystemRefData>}
        spaceshipRef={spaceshipRef as unknown as React.RefObject<Mesh | null>}
      />,
    );

    expect(useSolarSystemSimulation).toHaveBeenCalledWith(systemRef);
    expect(useCameraEffects).toHaveBeenCalledWith({ spaceshipRef, systemRef });
  });
});

describe('App hash routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.location.hash = '';
  });

  it('renders VfxBoard without running initLevel when hash is #vfxboard', async () => {
    window.location.hash = '#vfxboard';
    render(<App />);

    expect(await screen.findByTestId('mock-vfx-board')).toBeTruthy();
    expect(useGameStore.getState().initLevel).not.toHaveBeenCalled();
  });
});
