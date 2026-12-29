import { useFrame } from '@react-three/fiber';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIO_CONFIG } from '../audio.config';
import { type GameState, useGameStore } from '../store';
import { music, useProceduralMusic } from './use-procedural-music';

vi.mock('@react-three/fiber', () => ({
  useFrame: vi.fn(),
}));

const mockStrudelEvaluate = vi.fn();
const mockStrudelStop = vi.fn();
const mockStrudelOn = vi.fn();
const mockStrudelScheduler = { latency: 0.1 };
const mockInitStrudel = vi.fn().mockResolvedValue({
  evaluate: mockStrudelEvaluate,
  stop: mockStrudelStop,
  on: mockStrudelOn,
  scheduler: mockStrudelScheduler,
});

const mockDestinationGainConnect = vi.fn();
const mockDestinationGain = { connect: mockDestinationGainConnect };
const mockGetSuperdoughAudioController = vi.fn().mockReturnValue({
  output: {
    destinationGain: mockDestinationGain,
  },
});
const mockWebaudioOutput = vi.fn();

vi.mock('@strudel/web', () => ({
  initStrudel: mockInitStrudel,
  getSuperdoughAudioController: mockGetSuperdoughAudioController,
  webaudioOutput: mockWebaudioOutput,
  superdough: vi.fn(),
  hw: vi.fn(),
}));

const mockAnalyzer = {};
const mockAudioContext = { state: 'running' };
const mockMusicOutput = { connect: vi.fn() };
const mockSfxInit = vi.fn();
const mockSfxGetCtx = vi.fn().mockReturnValue(mockAudioContext);
const mockSfxGetMusicOutput = vi.fn().mockReturnValue(mockMusicOutput);
const mockSfxGetAnalyzer = vi.fn().mockReturnValue(mockAnalyzer);
const mockSfxResume = vi.fn();

vi.mock('./use-audio-effects', () => ({
  sfx: {
    getCtx: mockSfxGetCtx,
    getMusicOutput: mockSfxGetMusicOutput,
    getAnalyzer: mockSfxGetAnalyzer,
    resume: mockSfxResume,
    init: mockSfxInit,
  },
}));

vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

describe('useProceduralMusic', () => {
  const createState = (overrides: Partial<GameState>) =>
    ({
      settings: { musicEnabled: true, sfxEnabled: true, sfxVolume: 1.0, musicVolume: 1.0 },
      gameStarted: true,
      isStarting: false,
      isFinishing: false,
      gameOver: false,
      lastPlanetIndex: 1,
      velocity: 0,
      ...overrides,
    }) as GameState;

  beforeEach(() => {
    vi.clearAllMocks();
    // @ts-expect-error Resetting singleton private state for tests
    music.initPromise = null;
    // @ts-expect-error Resetting singleton private state for tests
    music.strudel = null;
    // @ts-expect-error Resetting singleton private state for tests
    music.strudelWebModule = null;
    // @ts-expect-error Resetting singleton private state for tests
    music.connectedAnalyzerSource = null;
    music.currentDifficultyPreset = 'normal';
    music.lastCps = 1.0;
    mockStrudelScheduler.latency = 0.1;
    mockSfxGetAnalyzer.mockReturnValue(mockAnalyzer);
    mockGetSuperdoughAudioController.mockReturnValue({
      output: {
        destinationGain: mockDestinationGain,
      },
    });
  });

  it('loads Strudel early if music is enabled even if game is not started', async () => {
    const state = createState({
      gameStarted: false,
      settings: { ...createState({}).settings, musicEnabled: true },
    });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() => useProceduralMusic());
    await waitFor(() => {
      expect(mockInitStrudel).toHaveBeenCalled();
    });
  });

  it('does not load Strudel if both music and sfx are disabled', () => {
    const state = createState({
      gameStarted: false,
      settings: { ...createState({}).settings, musicEnabled: false, sfxEnabled: false },
    });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() => useProceduralMusic());
    expect(mockInitStrudel).not.toHaveBeenCalled();
  });

  it('evaluates game over sequence when game over triggers', async () => {
    // Initial state: not game over
    const state = createState({ gameOver: false });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    const { rerender } = renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockInitStrudel).toHaveBeenCalled();
      expect(mockStrudelEvaluate).toHaveBeenCalled();
    });

    mockStrudelEvaluate.mockClear();

    // Update state to game over
    const newState = createState({ gameOver: true });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(newState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(newState);

    rerender();

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(expect.stringContaining(`note("0 2 4")`));
    });
  });

  it('plays victory variation when level is finishing', async () => {
    // Initial state
    const state = createState({ isFinishing: false });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    const { rerender } = renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockInitStrudel).toHaveBeenCalled();
    });

    // Update state to finishing
    const newState = createState({ isFinishing: true });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(newState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(newState);

    rerender();

    await waitFor(() => {
      const evaluateCalls = mockStrudelEvaluate.mock.calls.map((call) => call[0]);
      expect(
        evaluateCalls.some(
          (code) => code.includes("variation === 'victory'") || code.includes('C:major'),
        ),
      ).toBeTruthy();
    });
  });

  it('applies quadratic volume mapping to music gain', async () => {
    // 50% slider volume
    const state = createState({ settings: { ...createState({}).settings, musicVolume: 0.5 } });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalled();
      const lastCall = mockStrudelEvaluate.mock.calls[mockStrudelEvaluate.mock.calls.length - 1][0];
      // 0.5^2 = 0.25
      expect(lastCall).toContain('.gain(0.25)');
    });
  });

  it('scales tempo linearly from 400->60 BPM to 1000->80 BPM', async () => {
    let currentTimestampMs = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => currentTimestampMs);

    try {
      let frameCallback: (() => void) | null = null;
      vi.mocked(useFrame).mockImplementation((callback) => {
        frameCallback = () => callback({} as never, 0.016);
        return null;
      });

      const state = createState({ velocity: 700 });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useProceduralMusic());

      await waitFor(() => {
        expect(mockInitStrudel).toHaveBeenCalled();
        expect(mockStrudelEvaluate).toHaveBeenCalled();
      });

      mockStrudelEvaluate.mockClear();
      expect(frameCallback).not.toBeNull();
      frameCallback!();

      // midpoint velocity 700 maps to 70 BPM = 70 / 60 cycles per second
      const expectedCps = 70 / 60;
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${expectedCps})`),
      );

      // upper clamp at velocity >= 1000 maps to 80 BPM = 80 / 60 cycles per second
      mockStrudelEvaluate.mockClear();
      currentTimestampMs += AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS;
      state.velocity = 1200;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${80 / 60})`),
      );

      // lower clamp at velocity <= 400 maps to 60 BPM = 1 cycles per second
      mockStrudelEvaluate.mockClear();
      currentTimestampMs += AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS;
      state.velocity = 200;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(expect.stringContaining('setcps(1)'));
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('prefers direct setCps over evaluate when available', () => {
    const mockSetCps = vi.fn();
    // @ts-expect-error Injecting mock strudel instance for tests
    music.strudel = {
      evaluate: mockStrudelEvaluate,
      setCps: mockSetCps,
    };

    music.setTempo(1.5);

    expect(mockSetCps).toHaveBeenCalledWith(1.5);
    expect(mockStrudelEvaluate).not.toHaveBeenCalled();
  });

  it('uses Eb major scale for orbit capture without skips', async () => {
    const initialState = createState({ lastPlanetIndex: 1 });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(initialState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(initialState);

    const { rerender } = renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockInitStrudel).toHaveBeenCalled();
      expect(mockStrudelEvaluate).toHaveBeenCalled();
    });

    mockStrudelEvaluate.mockClear();

    const nextState = createState({ lastPlanetIndex: 2 });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(nextState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(nextState);

    rerender();

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining('.scale("Eb:major")'),
      );
    });
  });

  it('uses G major scale when planets are skipped', async () => {
    const initialState = createState({ lastPlanetIndex: 1 });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(initialState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(initialState);

    const { rerender } = renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockInitStrudel).toHaveBeenCalled();
      expect(mockStrudelEvaluate).toHaveBeenCalled();
    });

    mockStrudelEvaluate.mockClear();

    const nextState = createState({ lastPlanetIndex: 3 });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(nextState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(nextState);

    rerender();

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining('.scale("G:major")'),
      );
    });
  });

  it('keeps the original C minor arrangement for normal difficulty', async () => {
    const state = createState({
      settings: {
        ...createState({}).settings,
        difficultyPreset: 'normal',
      },
    });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalled();
    });

    const evaluatedCode = mockStrudelEvaluate.mock.calls[0][0];
    expect(evaluatedCode).toContain('.scale("C:minor")');
    expect(evaluatedCode).toContain('note(irand(12).segment(8))');
    expect(evaluatedCode).toContain('note(irand(12).segment(4))');
    expect(evaluatedCode).toContain('note("0")');
  });

  it('uses C lydian arrangement and 54-72 BPM range for easy difficulty', async () => {
    let currentTimestampMs = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => currentTimestampMs);

    try {
      let frameCallback: (() => void) | null = null;
      vi.mocked(useFrame).mockImplementation((callback) => {
        frameCallback = () => callback({} as never, 0.016);
        return null;
      });

      const state = createState({
        velocity: 700,
        settings: {
          ...createState({}).settings,
          difficultyPreset: 'easy',
        },
      });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useProceduralMusic());

      await waitFor(() => {
        expect(mockStrudelEvaluate).toHaveBeenCalled();
      });

      const initialCode = mockStrudelEvaluate.mock.calls[0][0];
      expect(initialCode).toContain('.scale("C:lydian")');
      expect(initialCode).toContain('note(irand(8).segment(4))');
      expect(initialCode).toContain('note("0 4")');

      // midpoint velocity 700 maps to 63 BPM = 63 / 60 cycles per second
      mockStrudelEvaluate.mockClear();
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${63 / 60})`),
      );

      // upper clamp at velocity >= 1000 maps to 72 BPM
      mockStrudelEvaluate.mockClear();
      currentTimestampMs += AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS;
      state.velocity = 1200;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${72 / 60})`),
      );

      // lower clamp at velocity <= 400 maps to 54 BPM
      mockStrudelEvaluate.mockClear();
      currentTimestampMs += AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS;
      state.velocity = 200;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${54 / 60})`),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('uses D minor melodic arrangement and 64-84 BPM range for hard difficulty', async () => {
    let currentTimestampMs = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => currentTimestampMs);

    try {
      let frameCallback: (() => void) | null = null;
      vi.mocked(useFrame).mockImplementation((callback) => {
        frameCallback = () => callback({} as never, 0.016);
        return null;
      });

      const state = createState({
        velocity: 700,
        settings: {
          ...createState({}).settings,
          difficultyPreset: 'hard',
        },
      });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useProceduralMusic());

      await waitFor(() => {
        expect(mockStrudelEvaluate).toHaveBeenCalled();
      });

      const initialCode = mockStrudelEvaluate.mock.calls[0][0];
      expect(initialCode).toContain('.scale("D:minor")');
      expect(initialCode).toContain('note("0 2 4 7 5 4 2 0")');
      expect(initialCode).toContain('note("0 0 5 3")');

      // midpoint velocity 700 maps to 74 BPM = 74 / 60 cycles per second
      mockStrudelEvaluate.mockClear();
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${74 / 60})`),
      );

      // upper clamp at velocity >= 1000 maps to 84 BPM
      mockStrudelEvaluate.mockClear();
      currentTimestampMs += AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS;
      state.velocity = 1200;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${84 / 60})`),
      );

      // lower clamp at velocity <= 400 maps to 64 BPM
      mockStrudelEvaluate.mockClear();
      currentTimestampMs += AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS;
      state.velocity = 200;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining(`setcps(${64 / 60})`),
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('uses C dorian polyrhythmic arrangement for custom difficulty', async () => {
    const state = createState({
      settings: {
        ...createState({}).settings,
        difficultyPreset: 'custom',
      },
    });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);

    renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalled();
    });

    const evaluatedCode = mockStrudelEvaluate.mock.calls[0][0];
    expect(evaluatedCode).toContain('.scale("C:dorian")');
    expect(evaluatedCode).toContain('note(irand(12).segment(6))');
    expect(evaluatedCode).toContain('note(irand(12).segment(5))');
    expect(evaluatedCode).toContain('note("0 ~ 4 2")');
  });

  it('re-evaluates active music immediately when difficultyPreset changes mid-game', async () => {
    const initialState = createState({
      settings: {
        ...createState({}).settings,
        difficultyPreset: 'normal',
      },
    });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(initialState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(initialState);

    const { rerender } = renderHook(() => useProceduralMusic());

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalled();
    });

    mockStrudelEvaluate.mockClear();

    const updatedState = createState({
      settings: {
        ...createState({}).settings,
        difficultyPreset: 'hard',
      },
    });
    vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
      selector(updatedState),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(updatedState);

    rerender();

    await waitFor(() => {
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining('.scale("D:minor")'),
      );
    });
  });

  it('uses event scale with active preset bass and reverts to active preset after timeout', () => {
    vi.useFakeTimers();
    try {
      // @ts-expect-error Injecting mock strudel instance for tests
      music.strudel = {
        evaluate: mockStrudelEvaluate,
      };
      const state = createState({
        settings: {
          ...createState({}).settings,
          difficultyPreset: 'hard',
        },
      });
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      music.playEvent('orbit', 0, 'hard');
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining('.scale("F:major")'),
      );
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(expect.stringContaining('note("0 0 5 3")'));

      mockStrudelEvaluate.mockClear();
      vi.advanceTimersByTime(1000);

      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining('.scale("D:minor")'),
      );
      expect(mockStrudelEvaluate).toHaveBeenCalledWith(
        expect.stringContaining('note("0 2 4 7 5 4 2 0")'),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('dynamically loads and initializes use-audio-effects when sfx-proxy has no active AudioContext', async () => {
    mockSfxGetCtx.mockReturnValue(mockAudioContext);
    mockSfxGetMusicOutput.mockReturnValue(mockMusicOutput);

    // sfx-proxy starts unbound in this test suite, so sfx.getCtx() returns undefined
    await music.init();

    expect(mockSfxInit).toHaveBeenCalled();
    expect(mockInitStrudel).toHaveBeenCalledWith(
      expect.objectContaining({
        audioContext: mockAudioContext,
        output: mockMusicOutput,
      }),
    );
  });

  it('matches event cue scales and melodies to each difficulty preset', () => {
    vi.useFakeTimers();
    try {
      // @ts-expect-error Injecting mock strudel instance for tests
      music.strudel = {
        evaluate: mockStrudelEvaluate,
      };
      const baseState = createState({});
      vi.mocked(useGameStore.getState).mockReturnValue(baseState);

      // easy preset cues
      music.playEvent('orbit', 0, 'easy');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("G:major")'),
      );
      music.playEvent('skip', 3, 'easy');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("D:major")'),
      );
      music.playEvent('victory', 0, 'easy');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('note("C5 E5 F#5 G5")'),
      );
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("C:lydian")'),
      );
      music.playEvent('gameover', 0, 'easy');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("A:minor")'),
      );

      // hard preset cues
      music.playEvent('orbit', 0, 'hard');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("F:major")'),
      );
      music.playEvent('skip', 3, 'hard');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("A:major")'),
      );
      music.playEvent('victory', 0, 'hard');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('note("D5 F#5 A5 D6")'),
      );
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(expect.stringContaining('note("D3")'));
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("D:major")'),
      );
      music.playEvent('gameover', 0, 'hard');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("D:minor")'),
      );

      // custom preset cues
      music.playEvent('orbit', 0, 'custom');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("F:major")'),
      );
      music.playEvent('skip', 3, 'custom');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("Bb:major")'),
      );
      music.playEvent('victory', 0, 'custom');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('note("C5 D5 G5 C6")'),
      );
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("C:major")'),
      );
      music.playEvent('gameover', 0, 'custom');
      expect(mockStrudelEvaluate).toHaveBeenLastCalledWith(
        expect.stringContaining('.scale("C:minor")'),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('taps superdough destinationGain into sfx analyzer once across init and evaluateCode', async () => {
    const proxyModule = await import('../audio/sfx-proxy');
    proxyModule.setSfxEngine({
      getCtx: mockSfxGetCtx,
      getMusicOutput: mockSfxGetMusicOutput,
      getAnalyzer: mockSfxGetAnalyzer,
      resume: mockSfxResume,
      init: mockSfxInit,
    } as never);

    try {
      await music.init();
      expect(mockDestinationGainConnect).toHaveBeenCalledTimes(1);
      expect(mockDestinationGainConnect).toHaveBeenCalledWith(mockAnalyzer);

      music.evaluateCode('normal');
      expect(mockDestinationGainConnect).toHaveBeenCalledTimes(1);
    } finally {
      proxyModule.setSfxEngine(null as never);
    }
  });

  it('forwards scheduled haps to hapListeners and webaudioOutput via onSchedule', async () => {
    const hapListener = vi.fn();
    const removeListener = music.addHapListener(hapListener);

    try {
      await music.init();
      const initOptions = mockInitStrudel.mock.calls[0][0];
      expect(typeof initOptions.onSchedule).toBe('function');

      const sampleHap = { value: { note: 'C4' } };
      initOptions.onSchedule(sampleHap, 1.25, 1.0);

      expect(hapListener).toHaveBeenCalledWith(sampleHap);
      expect(mockWebaudioOutput).toHaveBeenCalledWith(sampleHap, 1.25, 1.0);
    } finally {
      removeListener();
    }
  });

  it('configures Strudel scheduler latency cushion during initialization', async () => {
    await music.init();
    expect(mockStrudelScheduler.latency).toBe(AUDIO_CONFIG.MUSIC.SCHEDULER_LATENCY_SECONDS);
  });

  it('throttles rapid tempo updates inside UPDATE_INTERVAL_MS', async () => {
    let currentTimestampMs = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => currentTimestampMs);

    try {
      let frameCallback: (() => void) | null = null;
      vi.mocked(useFrame).mockImplementation((callback) => {
        frameCallback = () => callback({} as never, 0.016);
        return null;
      });

      const state = createState({ velocity: 700 });
      vi.mocked(useGameStore).mockImplementation((selector: (s: GameState) => unknown) =>
        selector(state),
      );
      vi.mocked(useGameStore.getState).mockReturnValue(state);

      renderHook(() => useProceduralMusic());

      await waitFor(() => {
        expect(mockInitStrudel).toHaveBeenCalled();
        expect(mockStrudelEvaluate).toHaveBeenCalled();
      });

      mockStrudelEvaluate.mockClear();
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledTimes(1);

      // update inside throttle interval must be skipped
      currentTimestampMs += AUDIO_CONFIG.MUSIC.TEMPO.UPDATE_INTERVAL_MS - 1;
      state.velocity = 1200;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledTimes(1);

      // update once throttle interval elapses must run
      currentTimestampMs += 1;
      frameCallback!();
      expect(mockStrudelEvaluate).toHaveBeenCalledTimes(2);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
