import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIFFICULTY_DEFAULT_PRESET, DIFFICULTY_PRESETS } from '../difficulty.config';
import { DEMO_PLAYER_DEFAULT_SETTINGS } from '../physics/demo-player.config';
import { useGameStore } from '../store';
import {
  getNextAutoPerformanceDowngrade,
  getPerformanceMonitorThresholds,
  resolveTargetFramesPerSecond,
  snapToStandardRefreshRate,
  usePerformanceMonitor,
} from './use-performance-monitor';
import {
  PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED,
  PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS,
  PERFORMANCE_MONITOR_DOWNGRADE_COOLDOWN_MS,
  PERFORMANCE_MONITOR_NATIVE_PROBE_SAMPLE_COUNT,
} from './use-performance-monitor.config';

// Mock useFrame from @react-three/fiber
let frameCallback: (state: unknown, delta: number) => void;
vi.mock('@react-three/fiber', () => ({
  useFrame: (cb: (state: unknown, delta: number) => void) => {
    frameCallback = cb;
  },
}));

describe('usePerformanceMonitor', () => {
  let currentTimestampMs = 1000;
  let pendingAnimationFrameCallbacks: Map<number, FrameRequestCallback>;
  let nextAnimationFrameId: number;
  let requestAnimationFrameSpy: ReturnType<typeof vi.spyOn>;
  let cancelAnimationFrameSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    currentTimestampMs = 1000;
    pendingAnimationFrameCallbacks = new Map();
    nextAnimationFrameId = 1;

    requestAnimationFrameSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        const frameId = nextAnimationFrameId++;
        pendingAnimationFrameCallbacks.set(frameId, callback);
        return frameId;
      });
    cancelAnimationFrameSpy = vi
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation((frameId: number) => {
        pendingAnimationFrameCallbacks.delete(frameId);
      });

    useGameStore.setState({
      settings: {
        autoPerformance: true,
        shadows: 'advanced',
        shaders: 'advanced',
        detailLevel: 'high',
        spaceshipDetail: 'high',
        resolutionScale: 'high',
        frameRateLimit: 'native',
        antialiasing: 'high',
        cameraMode: 'heliocentric',
        postProcessing: true,
        sfxEnabled: true,
        musicEnabled: true,
        sfxVolume: 1.0,
        musicVolume: 1.0,
        difficultyPreset: DIFFICULTY_DEFAULT_PRESET,
        difficultyParams: { ...DIFFICULTY_PRESETS.easy },
        demoPlayer: { ...DEMO_PLAYER_DEFAULT_SETTINGS },
      },
      gameStarted: true,
      levelFinished: false,
      gameOver: false,
      isDebug: false,
      isLoadingLevel: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
    });

    Object.defineProperty(document, 'hasFocus', {
      value: () => true,
      configurable: true,
    });
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });

    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(performance, 'now').mockImplementation(() => currentTimestampMs);
  });

  afterEach(() => {
    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  const advanceFrames = (count: number, msPerFrame: number) => {
    for (let frameIndex = 0; frameIndex < count; frameIndex++) {
      act(() => {
        frameCallback({}, msPerFrame / 1000);
      });
      currentTimestampMs += msPerFrame;
    }
  };

  const simulateSustainedSlowWindows = (
    windowCount: number,
    msPerFrame = 30,
    windowSampleCount = PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS,
  ) => {
    // first frame seeds lastFrameTimestampRef; subsequent frames fill the tumbling windows
    advanceFrames(1 + windowCount * windowSampleCount, msPerFrame);
  };

  const completeNativeRefreshRateProbe = (refreshRateHz: number) => {
    const intervalMs = 1000 / refreshRateHz;
    // first callback seeds previousTimestampMs; remaining callbacks collect probe intervals
    for (
      let sampleIndex = 0;
      sampleIndex <= PERFORMANCE_MONITOR_NATIVE_PROBE_SAMPLE_COUNT;
      sampleIndex++
    ) {
      const callbacksToRun = Array.from(pendingAnimationFrameCallbacks.values());
      pendingAnimationFrameCallbacks.clear();
      act(() => {
        for (const callback of callbacksToRun) {
          callback(sampleIndex * intervalMs);
        }
      });
    }
  };

  it('snaps measured refresh rates to standard tiers with a 60 Hz floor', () => {
    expect(snapToStandardRefreshRate(32)).toBe(60);
    expect(snapToStandardRefreshRate(59.9)).toBe(60);
    expect(snapToStandardRefreshRate(88)).toBe(90);
    expect(snapToStandardRefreshRate(118)).toBe(120);
    expect(snapToStandardRefreshRate(144)).toBe(144);
    expect(snapToStandardRefreshRate(160)).toBe(165);
    expect(snapToStandardRefreshRate(238)).toBe(240);
    expect(snapToStandardRefreshRate(Number.NaN)).toBe(60);
  });

  it('resolves target frame rate and relative thresholds', () => {
    expect(resolveTargetFramesPerSecond('native', 120)).toBe(120);
    expect(resolveTargetFramesPerSecond(60, 120)).toBe(60);
    expect(resolveTargetFramesPerSecond(30, 120)).toBe(30);

    const thresholds120 = getPerformanceMonitorThresholds(120);
    expect(thresholds120.minAcceptableFramesPerSecond).toBe(90);
    expect(thresholds120.maxAcceptableFrameDeltaMs).toBeCloseTo(1000 / 90, 5);
    expect(thresholds120.frameSampleCount).toBe(120);

    const thresholds30 = getPerformanceMonitorThresholds(30);
    expect(thresholds30.minAcceptableFramesPerSecond).toBe(22.5);
    expect(thresholds30.maxAcceptableFrameDeltaMs).toBeCloseTo(1000 / 22.5, 5);
    expect(thresholds30.frameSampleCount).toBe(30);
  });

  it('does not downgrade on isolated single-frame or few-frame spikes', () => {
    renderHook(() => usePerformanceMonitor());

    // seed baseline timestamp
    advanceFrames(1, 16);

    // repeat several windows where 3 huge 500ms spikes occur amidst normal 60 FPS frames
    for (let windowIndex = 0; windowIndex < 4; windowIndex++) {
      advanceFrames(20, 16);
      advanceFrames(3, 500);
      advanceFrames(37, 16);
    }

    const { settings } = useGameStore.getState();
    expect(settings.shadows).toBe('advanced');
    expect(settings.shaders).toBe('advanced');
    expect(settings.detailLevel).toBe('high');
  });

  it('does not downgrade on a single slow window and resets streak on a healthy window', () => {
    renderHook(() => usePerformanceMonitor());

    // two slow windows (one short of threshold)
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED - 1, 30);
    expect(useGameStore.getState().settings.shadows).toBe('advanced');

    // one healthy window resets the consecutive slow streak
    advanceFrames(PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS, 16);

    // two more slow windows should still not trigger a downgrade
    advanceFrames(
      (PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED - 1) *
        PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS,
      30,
    );
    expect(useGameStore.getState().settings.shadows).toBe('advanced');
  });

  it('downgrades one setting at a time in cost-prioritized order on 60 Hz', () => {
    renderHook(() => usePerformanceMonitor());

    const expectedSequence: Array<[string, unknown]> = [
      // highest-cost rendering passes first (native -> 60 is skipped on 60 Hz displays)
      ['postProcessing', false],
      ['shadows', 'basic'],
      ['shadows', 'off'],
      // fill-rate and fragment cost high -> medium
      ['resolutionScale', 'medium'],
      ['antialiasing', 'medium'],
      ['shaders', 'basic'],
      ['detailLevel', 'medium'],
      // remaining settings medium -> low/off, ending with 30 FPS cap
      ['resolutionScale', 'low'],
      ['antialiasing', 'low'],
      ['shaders', 'off'],
      ['detailLevel', 'low'],
      ['spaceshipDetail', 'low'],
      ['frameRateLimit', 30],
    ];

    for (const [settingKey, expectedValue] of expectedSequence) {
      const currentSettings = useGameStore.getState().settings;
      const sampleCount = getPerformanceMonitorThresholds(
        resolveTargetFramesPerSecond(
          currentSettings.frameRateLimit,
          PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS,
        ),
      ).frameSampleCount;
      simulateSustainedSlowWindows(
        PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED,
        30,
        sampleCount,
      );
      const { settings } = useGameStore.getState();
      expect(settings[settingKey as keyof typeof settings]).toBe(expectedValue);

      // audio settings must never be affected by auto-performance
      expect(settings.sfxEnabled).toBe(true);
      expect(settings.musicEnabled).toBe(true);
      expect(settings.sfxVolume).toBe(1.0);
      expect(settings.musicVolume).toBe(1.0);

      // advance past cooldown before simulating the next sustained slowdown
      currentTimestampMs += PERFORMANCE_MONITOR_DOWNGRADE_COOLDOWN_MS + 16;
    }

    // once all settings are at minimum, no further downgrade step is returned
    expect(getNextAutoPerformanceDowngrade(useGameStore.getState().settings)).toBeNull();
  });

  it('steps native 120 Hz down to 60 FPS first when running at 75 FPS, then treats 60 FPS as healthy', () => {
    renderHook(() => usePerformanceMonitor());
    completeNativeRefreshRateProbe(120);

    // 75 FPS (~13.33 ms/frame) is below the 120 Hz threshold (90 FPS)
    simulateSustainedSlowWindows(
      PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED,
      1000 / 75,
      120,
    );
    expect(useGameStore.getState().settings.frameRateLimit).toBe(60);
    expect(useGameStore.getState().settings.shadows).toBe('advanced');

    // after cooldown, 60 FPS (16.67 ms/frame) must be treated as healthy under the 60 FPS cap
    currentTimestampMs += PERFORMANCE_MONITOR_DOWNGRADE_COOLDOWN_MS + 16;
    simulateSustainedSlowWindows(
      PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED + 1,
      1000 / 60,
      60,
    );
    expect(useGameStore.getState().settings.shadows).toBe('advanced');
  });

  it('uses a 22.5 FPS threshold when frameRateLimit is capped at 30 FPS', () => {
    useGameStore.getState().updateSettings({ frameRateLimit: 30 });
    renderHook(() => usePerformanceMonitor());

    // steady 30 FPS must not trigger a downgrade
    simulateSustainedSlowWindows(
      PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED + 1,
      1000 / 30,
      30,
    );
    expect(useGameStore.getState().settings.postProcessing).toBe(true);

    // sustained 18 FPS (~55.56 ms/frame) is below 22.5 FPS and must downgrade
    simulateSustainedSlowWindows(
      PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED,
      1000 / 18,
      30,
    );
    expect(useGameStore.getState().settings.postProcessing).toBe(false);
  });

  it('resets the sample window when frameRateLimit changes mid-window', () => {
    renderHook(() => usePerformanceMonitor());

    // accumulate nearly three slow windows at 60 Hz
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED - 1, 30, 60);
    advanceFrames(40, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(true);

    // switching to 30 FPS resets the streak so a single slow 30 FPS window does not downgrade
    useGameStore.getState().updateSettings({ frameRateLimit: 30 });
    simulateSustainedSlowWindows(1, 55, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(true);
  });

  it('enforces the post-downgrade cooldown to prevent cascading downgrades', () => {
    renderHook(() => usePerformanceMonitor());

    // trigger first downgrade (postProcessing: true -> false)
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(false);
    expect(useGameStore.getState().settings.shadows).toBe('advanced');

    // simulate heavy frames strictly inside the 3s cooldown window
    advanceFrames(80, 30);
    expect(useGameStore.getState().settings.shadows).toBe('advanced');

    // move past cooldown and confirm another full sustained slowdown is still needed
    currentTimestampMs += PERFORMANCE_MONITOR_DOWNGRADE_COOLDOWN_MS;
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.shadows).toBe('basic');
  });

  it('ignores frames if fps is above 45 at 60 Hz', () => {
    renderHook(() => usePerformanceMonitor());

    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED + 1, 16);

    expect(useGameStore.getState().settings.postProcessing).toBe(true);
  });

  it('pauses sampling during loading, open menus, blur, and hidden visibility', () => {
    renderHook(() => usePerformanceMonitor());

    // loading screen active
    useGameStore.setState({ isLoadingLevel: true });
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(true);

    // settings menu open
    useGameStore.setState({ isLoadingLevel: false, settingsMenuOpen: true });
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(true);

    // level finish screen active (throttled to idle overlay FPS)
    useGameStore.setState({ settingsMenuOpen: false, levelFinished: true });
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(true);

    // window blur
    useGameStore.setState({ levelFinished: false, settingsMenuOpen: false });
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(true);

    // hidden document visibility
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    Object.defineProperty(document, 'visibilityState', {
      value: 'hidden',
      configurable: true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(true);

    // resume when visible and focused
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    simulateSustainedSlowWindows(PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED, 30);
    expect(useGameStore.getState().settings.postProcessing).toBe(false);
  });
});
