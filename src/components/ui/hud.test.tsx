import { fireEvent, render, screen } from '@testing-library/react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import packageJson from '../../../package.json' with { type: 'json' };
import type { DifficultyPreset } from '../../difficulty.config';
import type { SystemRefData } from '../../entities/solar-system';
import { type GameState, useGameStore } from '../../store';
import {
  TEXT_HUD_DEBUG_COPIED,
  TEXT_HUD_DEBUG_COPY_DEMO_LOG,
  TEXT_HUD_DEBUG_COPY_STATS,
  TEXT_HUD_DEBUG_LEVEL_APPLY,
  TEXT_HUD_DIFFICULTY,
  TEXT_HUD_DISTANCE,
  TEXT_HUD_LEVEL,
  TEXT_HUD_SCORE,
  TEXT_HUD_SUN_EXPANSION,
  TEXT_HUD_VELOCITY,
  TEXT_RESTART_HINT,
  TEXT_RETURN_TO_START_HINT,
} from '../../text.config';
import { Hud } from './hud';
import { HUD_DEBUG_LEVEL_MAX } from './hud.config';

// mock the store
vi.mock('../../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

// mock theme colors hook
vi.mock('../../hooks/use-theme-colors', () => ({
  useThemeColors: () => ({
    themePrimary: { getStyle: () => '#ffffff' },
    themeHighlight: { getStyle: () => '#ffffff' },
    themeDanger: { getStyle: () => '#ffffff' },
    sunColorScale: () => ({ hex: () => '#ffffff' }),
    velocityColorScale: () => ({ hex: () => '#0099ff' }),
  }),
}));

describe('Hud component', () => {
  const mockSystemRef = {
    current: {
      planets: [],
      counter: 0,
      portalPosition: new Vector3(),
      portalDist: 0,
      shipParams: { pos: new Vector3(), vel: new Vector3(), dir: 1 },
    },
  } as unknown as React.RefObject<SystemRefData>;

  const defaultState = {
    level: 1,
    totalPlanets: 5,
    resetGame: vi.fn(),
    isDebug: false,
    settings: {
      sfxVolume: 1.0,
      musicVolume: 1.0,
      difficultyPreset: 'normal' as DifficultyPreset,
      demoPlayer: {
        enabled: false,
        skipStrategy: 'opportunistic',
        avoidFullOrbits: true,
        useComets: true,
        autoAdvance: true,
        showTrajectory: true,
      },
    },
    updateDemoPlayerSettings: vi.fn(),
    score: { integerValue: () => ({ toString: () => '10000' }), toNumber: () => 10000 },
    sunRadius: 10,
    lastPlanetDist: 500,
    distToSun: 0,
    velocity: 0,
    distanceTraveled: 0,
    annihilatedPlanets: new Set(),
  } as unknown as GameState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useGameStore).mockImplementation((selector: (state: GameState) => unknown) =>
      selector(defaultState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(defaultState);
  });

  it('should render game stats', () => {
    render(<Hud systemRef={mockSystemRef} />);
    expect(screen.getByText(TEXT_HUD_LEVEL, { exact: false })).toBeTruthy();
    expect(screen.getByText(TEXT_HUD_SCORE, { exact: false })).toBeTruthy();
  });

  it('should show clickable DEMO badge when Demo Player is enabled', () => {
    const updateDemoPlayerSettings = vi.fn();
    const resetGame = vi.fn();
    const state = {
      ...defaultState,
      updateDemoPlayerSettings,
      resetGame,
      settings: {
        ...defaultState.settings,
        demoPlayer: { ...defaultState.settings.demoPlayer, enabled: true },
      },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    render(<Hud systemRef={mockSystemRef} />);
    const demoBadge = screen.getByRole('button', { name: /demo/i });
    fireEvent.click(demoBadge);
    expect(updateDemoPlayerSettings).toHaveBeenCalledWith({ enabled: false });
    expect(resetGame).toHaveBeenCalledWith(false);
  });

  it('should render cockpit telemetry instruments and difficulty label', () => {
    render(<Hud systemRef={mockSystemRef} />);
    expect(screen.getByText(TEXT_HUD_DIFFICULTY, { exact: false })).toBeTruthy();
    expect(screen.getByText('Normal')).toBeTruthy();
    expect(screen.getByText(TEXT_HUD_VELOCITY, { exact: false })).toBeTruthy();
    expect(screen.getByText(TEXT_HUD_DISTANCE, { exact: false })).toBeTruthy();
    expect(screen.getByText(TEXT_HUD_SUN_EXPANSION, { exact: false })).toBeTruthy();
  });

  it('should organize cockpit telemetry into exactly four instrument bays', () => {
    const { container } = render(<Hud systemRef={mockSystemRef} />);
    const instrumentBays = container.querySelectorAll('.hud-cockpit-bar .hud-instrument-bay');
    expect(instrumentBays.length).toBe(4);

    // bay 1: level, planets, and difficulty
    expect(instrumentBays[0]?.textContent).toContain(TEXT_HUD_LEVEL);
    expect(instrumentBays[0]?.textContent).toContain('Planets');
    expect(instrumentBays[0]?.textContent).toContain(TEXT_HUD_DIFFICULTY);

    // bay 2: score and distance
    expect(instrumentBays[1]?.textContent).toContain(TEXT_HUD_SCORE);
    expect(instrumentBays[1]?.textContent).toContain(TEXT_HUD_DISTANCE);

    // bay 3: velocity
    expect(instrumentBays[2]?.textContent).toContain(TEXT_HUD_VELOCITY);

    // bay 4: sun expansion
    expect(instrumentBays[3]?.textContent).toContain(TEXT_HUD_SUN_EXPANSION);
  });

  it('should place the Demo badge outside the cockpit bar and above the disclaimer', () => {
    const state = {
      ...defaultState,
      settings: {
        ...defaultState.settings,
        demoPlayer: { ...defaultState.settings.demoPlayer, enabled: true },
      },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    const { container } = render(<Hud systemRef={mockSystemRef} />);
    expect(container.querySelector('.hud-cockpit-bar .hud-demo-badge')).toBeNull();

    const bottomRightContainer = container.querySelector('.hud-bottom-right');
    const demoBadge = bottomRightContainer?.querySelector('.hud-demo-badge');
    const disclaimer = bottomRightContainer?.querySelector('.hud-disclaimer');
    expect(demoBadge).toBeTruthy();
    expect(disclaimer).toBeTruthy();
    expect(
      Boolean(
        demoBadge &&
          disclaimer &&
          demoBadge.compareDocumentPosition(disclaimer) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  });

  it('should stack bottom-left action buttons with home, settings, and restart at the bottom', () => {
    const { container } = render(<Hud systemRef={mockSystemRef} />);
    const controlButtons = container.querySelectorAll('.hud-controls-container button');
    expect(controlButtons.length).toBe(3);
    expect(controlButtons[0]?.getAttribute('title')).toBe(TEXT_RETURN_TO_START_HINT);
    expect(controlButtons[1]?.getAttribute('title')).toBe('Settings');
    expect(controlButtons[2]?.getAttribute('title')).toBe(TEXT_RESTART_HINT);
  });

  it('should render the velocity arc linear gradient with four color stops', () => {
    const { container } = render(<Hud systemRef={mockSystemRef} />);
    const gradientElement = container.querySelector('#hud-velocity-gradient');
    expect(gradientElement).toBeTruthy();
    const stopElements = gradientElement?.querySelectorAll('stop');
    expect(stopElements?.length).toBe(4);
    expect(stopElements?.[0]?.getAttribute('offset')).toBe('0%');
    expect(stopElements?.[1]?.getAttribute('offset')).toBe('33%');
    expect(stopElements?.[2]?.getAttribute('offset')).toBe('66%');
    expect(stopElements?.[3]?.getAttribute('offset')).toBe('100%');
  });

  it('should render planet markers inside the sun expansion gauge and dim annihilated ones', () => {
    const planetsSystemRef = {
      current: {
        ...mockSystemRef.current,
        planets: [
          { id: 'sun', isSun: true, position: new Vector3(0, 0, 0) },
          {
            id: 'p1',
            isPlanet: true,
            position: new Vector3(0, 100, 0),
            color: 'rgb(51, 102, 255)',
          },
          {
            id: 'p2',
            isPlanet: true,
            position: new Vector3(0, 250, 0),
            color: 'rgb(255, 153, 51)',
          },
        ],
      },
    } as unknown as React.RefObject<SystemRefData>;

    const state = {
      ...defaultState,
      lastPlanetDist: 500,
      annihilatedPlanets: new Set([1]),
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    vi.spyOn(window, 'requestAnimationFrame')
      .mockImplementationOnce((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      })
      .mockImplementation(() => 0);

    const { container } = render(<Hud systemRef={planetsSystemRef} />);
    const markersContainer = container.querySelector('.hud-sun-gauge-track .hud-planet-markers');
    expect(markersContainer).toBeTruthy();

    const markerElements = markersContainer?.querySelectorAll<HTMLDivElement>('.hud-planet-marker');
    expect(markerElements?.length).toBe(2);
    expect(markerElements?.[0]?.style.left).toBe('20%');
    expect(markerElements?.[0]?.classList.contains('hud-planet-marker--annihilated')).toBe(true);
    expect(markerElements?.[1]?.style.left).toBe('50%');
    expect(markerElements?.[1]?.classList.contains('hud-planet-marker--annihilated')).toBe(false);
  });

  it.each([
    ['easy', 'Easy'],
    ['normal', 'Normal'],
    ['hard', 'Hard'],
    ['custom', 'Custom'],
  ] as const)(
    'should display the %s difficulty preset badge',
    (difficultyPreset, expectedLabel) => {
      const state = {
        ...defaultState,
        settings: { ...defaultState.settings, difficultyPreset },
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      render(<Hud systemRef={mockSystemRef} />);
      const badgeElement = screen.getByText(expectedLabel);
      expect(badgeElement.className).toContain(`hud-difficulty-badge--${difficultyPreset}`);
    },
  );

  it('should call resetGame when restart button is clicked', () => {
    const resetGameSpy = vi.fn();
    const state = { ...defaultState, resetGame: resetGameSpy };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    render(<Hud systemRef={mockSystemRef} />);
    const restartButton = screen.getByTitle(TEXT_RESTART_HINT, { exact: false });
    fireEvent.click(restartButton);
    expect(resetGameSpy).toHaveBeenCalled();
  });

  it('should return to the start screen by force resetting the game', () => {
    const resetGameSpy = vi.fn();
    const state = { ...defaultState, resetGame: resetGameSpy };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    render(<Hud systemRef={mockSystemRef} />);
    fireEvent.click(screen.getByTitle(TEXT_RETURN_TO_START_HINT));
    expect(resetGameSpy).toHaveBeenCalledWith(true);
  });

  it('should hide planet count when totalPlanets is 1 or less', () => {
    const state = { ...defaultState, totalPlanets: 1 };
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    const { queryByText } = render(<Hud systemRef={mockSystemRef} />);
    expect(queryByText('planets', { exact: false })).toBeNull();
  });

  it('should render Debug Hud when debug setting is true', async () => {
    const state = {
      ...defaultState,
      isDebug: true,
      settings: {
        ...defaultState.settings,
        sfxVolume: 1.0,
        musicVolume: 1.0,
        difficultyPreset: 'normal' as DifficultyPreset,
      },
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    // mock requestAnimationFrame to run once and then stop to avoid infinite recursion
    vi.spyOn(window, 'requestAnimationFrame')
      .mockImplementationOnce((callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      })
      .mockImplementation(() => 0);

    render(<Hud systemRef={mockSystemRef} />);

    expect(screen.getByText(/DEBUG Hud/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: TEXT_HUD_DEBUG_COPY_DEMO_LOG })).toBeTruthy();
  });

  it('should copy Demo Player debug log JSON when Copy demo log is clicked', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const debugSystemRef = {
      current: {
        ...mockSystemRef.current,
        demoDebugLog: {
          entries: [
            {
              timestampMs: 42,
              type: 'plan',
              level: 1,
              sourcePlanetIndex: 1,
              details: { targetType: 'portal' },
            },
          ],
          maxEntries: 24,
          lastReleaseHeadingErrorDeg: 0.5,
          lastReleasePositionError: 1.2,
          lastOutcomeText: 'portal_reached',
        },
      },
    } as unknown as React.RefObject<SystemRefData>;
    const state = {
      ...defaultState,
      isDebug: true,
    } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    render(<Hud systemRef={debugSystemRef} />);
    fireEvent.click(screen.getByRole('button', { name: TEXT_HUD_DEBUG_COPY_DEMO_LOG }));
    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedJson = JSON.parse(writeText.mock.calls[0][0] as string);
    expect(copiedJson.summary.lastOutcomeText).toBe('portal_reached');
    expect(copiedJson.entries[0].type).toBe('plan');
  });

  describe('debug level input', () => {
    /**
     * Renders the Hud in debug mode with a spy for the setLevel action
     * @param level - level shown in the Hud
     * @returns the setLevel spy and the rendered level input
     */
    const renderDebugHud = (level = 4) => {
      const setLevel = vi.fn();
      const state = {
        ...defaultState,
        level,
        setLevel,
        isDebug: true,
      } as unknown as GameState;
      vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
      const { container } = render(<Hud systemRef={mockSystemRef} />);
      const input = container.querySelector('.hud-debug-level-input') as HTMLInputElement;
      return { setLevel, input, container };
    };

    it('should not render the level input when debug is disabled', () => {
      const { container } = render(<Hud systemRef={mockSystemRef} />);
      expect(container.querySelector('.hud-debug-level-input')).toBeNull();
    });

    it('should show the current level in the input', () => {
      const { input } = renderDebugHud(4);
      expect(input.value).toBe('4');
    });

    it('should call setLevel with the entered level on submit', () => {
      const { setLevel, input } = renderDebugHud();
      fireEvent.change(input, { target: { value: '9' } });
      fireEvent.click(screen.getByText(TEXT_HUD_DEBUG_LEVEL_APPLY));
      expect(setLevel).toHaveBeenCalledWith(9);
    });

    it('should clamp the entered level to the supported range', () => {
      const { setLevel, input } = renderDebugHud();
      fireEvent.change(input, { target: { value: '999' } });
      fireEvent.click(screen.getByText(TEXT_HUD_DEBUG_LEVEL_APPLY));
      expect(setLevel).toHaveBeenLastCalledWith(HUD_DEBUG_LEVEL_MAX);
      fireEvent.change(input, { target: { value: '0' } });
      fireEvent.click(screen.getByText(TEXT_HUD_DEBUG_LEVEL_APPLY));
      expect(setLevel).toHaveBeenLastCalledWith(1);
    });

    it('should ignore an empty input', () => {
      const { setLevel, input } = renderDebugHud();
      fireEvent.change(input, { target: { value: '' } });
      fireEvent.click(screen.getByText(TEXT_HUD_DEBUG_LEVEL_APPLY));
      expect(setLevel).not.toHaveBeenCalled();
    });

    it('should not let key presses in the input reach the global input handler', () => {
      const { input } = renderDebugHud();
      const windowListener = vi.fn();
      window.addEventListener('keydown', windowListener);
      fireEvent.keyDown(input, { code: 'KeyR', key: 'r' });
      window.removeEventListener('keydown', windowListener);
      expect(windowListener).not.toHaveBeenCalled();
    });
  });

  describe('debug copy stats button', () => {
    it('should not render the copy stats button when debug is disabled', () => {
      render(<Hud systemRef={mockSystemRef} />);
      expect(screen.queryByText(TEXT_HUD_DEBUG_COPY_STATS)).toBeNull();
    });

    it('should copy formatted render stats and settings when clicked and show copied feedback', async () => {
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: writeTextSpy },
        configurable: true,
      });

      const debugState = {
        ...defaultState,
        level: 15,
        totalPlanets: 987,
        isDebug: true,
        settings: {
          ...defaultState.settings,
          shadows: 'advanced',
          shaders: 'advanced',
          postProcessing: true,
          detailLevel: 'high',
          resolutionScale: 'high',
          frameRateLimit: 'native',
          antialiasing: 'high',
        },
      } as unknown as GameState;

      vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
        selector(debugState),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(debugState);
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);

      const renderStatsRef = {
        current: {
          calls: 2400,
          triangles: 120000,
          geometries: 14,
          programs: 9,
          cpuTimeMs: 3.4,
          frameTimeMs: 16.7,
          maxFrameTimeMs: 24.5,
        },
      };

      render(<Hud systemRef={mockSystemRef} renderStatsRef={renderStatsRef} />);

      const copyButton = screen.getByRole('button', { name: TEXT_HUD_DEBUG_COPY_STATS });
      fireEvent.click(copyButton);

      expect(writeTextSpy).toHaveBeenCalledTimes(1);
      const copiedText = writeTextSpy.mock.calls[0]?.[0] as string;
      expect(copiedText).toContain('Level: 15 (987 planets)');
      expect(copiedText).toContain('FPS: 0');
      expect(copiedText).toContain('CPU: 3.4ms | Frame: 16.7ms (max 24.5ms)');
      expect(copiedText).toContain('Calls: 2400');
      expect(copiedText).toContain('Triangles: 120000');
      expect(copiedText).toContain('Geometries: 14');
      expect(copiedText).toContain('Programs: 9');
      expect(copiedText).toContain('shadows=advanced');
      expect(copiedText).toContain('shaders=advanced');
      expect(copiedText).toContain('postProcessing=on');
      expect(copiedText).toContain('fpsLimit=native');

      expect(await screen.findByText(TEXT_HUD_DEBUG_COPIED)).toBeTruthy();
    });
  });

  it('displays the version from package.json', () => {
    render(<Hud systemRef={mockSystemRef} />);

    expect(screen.getByText(`v${packageJson.version} | Made with Gemini`)).toBeTruthy();
  });
});
