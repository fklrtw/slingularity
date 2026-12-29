import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { type FrameRateLimit, type GameState, useGameStore } from '../store';
import {
  PERFORMANCE_MONITOR_ACCEPTABLE_FPS_RATIO,
  PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED,
  PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS,
  PERFORMANCE_MONITOR_DOWNGRADE_COOLDOWN_MS,
  PERFORMANCE_MONITOR_MAX_FRAME_DELTA_MS,
  PERFORMANCE_MONITOR_MIN_FRAME_SAMPLE_COUNT,
  PERFORMANCE_MONITOR_NATIVE_PROBE_SAMPLE_COUNT,
  PERFORMANCE_MONITOR_SLOW_FRAME_RATIO_THRESHOLD,
  PERFORMANCE_MONITOR_STANDARD_REFRESH_RATES,
  PERFORMANCE_MONITOR_WINDOW_DURATION_SECONDS,
} from './use-performance-monitor.config';

/**
 * Describes a single auto-performance downgrade step
 */
export interface AutoPerformanceDowngradeStep {
  /** Partial settings update to apply for this step */
  patch: Partial<GameState['settings']>;
  /** Human-readable label logged when the step is applied */
  label: string;
}

/**
 * Target-relative evaluation thresholds for the performance monitor
 */
export interface PerformanceMonitorThresholds {
  /** Minimum average frames per second considered healthy */
  minAcceptableFramesPerSecond: number;
  /** Maximum acceptable duration of a single frame in milliseconds */
  maxAcceptableFrameDeltaMs: number;
  /** Number of frame samples collected per tumbling window */
  frameSampleCount: number;
}

/**
 * Snaps a measured display refresh rate to the nearest standard tier, floored at 60 Hz
 *
 * Flooring at the default 60 Hz target prevents an already-lagging display from being
 * misclassified as a sub-60 Hz panel.
 * @param measuredFramesPerSecond - Estimated refresh rate in frames per second
 */
export function snapToStandardRefreshRate(measuredFramesPerSecond: number): number {
  if (
    !Number.isFinite(measuredFramesPerSecond) ||
    measuredFramesPerSecond <= PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS
  ) {
    return PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS;
  }

  let closestRefreshRate: number = PERFORMANCE_MONITOR_STANDARD_REFRESH_RATES[0];
  let smallestDistance = Math.abs(measuredFramesPerSecond - closestRefreshRate);

  for (let index = 1; index < PERFORMANCE_MONITOR_STANDARD_REFRESH_RATES.length; index++) {
    const candidateRefreshRate = PERFORMANCE_MONITOR_STANDARD_REFRESH_RATES[index];
    const candidateDistance = Math.abs(measuredFramesPerSecond - candidateRefreshRate);
    if (candidateDistance < smallestDistance) {
      closestRefreshRate = candidateRefreshRate;
      smallestDistance = candidateDistance;
    }
  }

  return closestRefreshRate;
}

/**
 * Resolves the active target frame rate from the user setting and probed native refresh rate
 * @param frameRateLimit - Configured frame rate cap mode
 * @param detectedNativeRefreshRate - Probed native display refresh rate in hertz
 */
export function resolveTargetFramesPerSecond(
  frameRateLimit: FrameRateLimit,
  detectedNativeRefreshRate: number,
): number {
  if (frameRateLimit === 'native') {
    return detectedNativeRefreshRate;
  }
  return frameRateLimit;
}

/**
 * Computes frame-rate-relative evaluation thresholds for a given target FPS
 * @param targetFramesPerSecond - Active target frames per second
 */
export function getPerformanceMonitorThresholds(
  targetFramesPerSecond: number,
): PerformanceMonitorThresholds {
  const minAcceptableFramesPerSecond =
    targetFramesPerSecond * PERFORMANCE_MONITOR_ACCEPTABLE_FPS_RATIO;
  const maxAcceptableFrameDeltaMs = 1000 / minAcceptableFramesPerSecond;
  const frameSampleCount = Math.max(
    PERFORMANCE_MONITOR_MIN_FRAME_SAMPLE_COUNT,
    Math.round(targetFramesPerSecond * PERFORMANCE_MONITOR_WINDOW_DURATION_SECONDS),
  );

  return {
    minAcceptableFramesPerSecond,
    maxAcceptableFrameDeltaMs,
    frameSampleCount,
  };
}

/**
 * Computes the next single-setting auto-performance downgrade step ordered by frame-time impact
 *
 * Disables or steps down the most expensive GPU/CPU features first: native high-refresh
 * (>60 Hz -> 60 FPS), Post-Processing (multisample EffectComposer + Bloom), Shadows
 * (6-face point-light shadow cubemap), Resolution Scale, Antialiasing, Shaders, Detail Level,
 * Spaceship Detail, and finally a 30 FPS cap fallback. Audio settings are never modified.
 * @param settings - Current game settings snapshot
 * @param detectedNativeRefreshRate - Probed native display refresh rate in hertz
 */
export function getNextAutoPerformanceDowngrade(
  settings: GameState['settings'],
  detectedNativeRefreshRate: number = PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS,
): AutoPerformanceDowngradeStep | null {
  // drop native high-refresh rendering to 60 FPS first on >60 Hz displays
  if (
    settings.frameRateLimit === 'native' &&
    detectedNativeRefreshRate > PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS
  ) {
    return { patch: { frameRateLimit: 60 }, label: 'Frame Rate -> 60 FPS' };
  }

  // disable the highest-cost rendering passes first (Bloom/EffectComposer and shadow cubemap)
  if (settings.postProcessing) {
    return { patch: { postProcessing: false }, label: 'Post-Processing -> Off' };
  }
  if (settings.shadows === 'advanced') {
    return { patch: { shadows: 'basic' }, label: 'Shadows -> Medium' };
  }
  if (settings.shadows === 'basic') {
    return { patch: { shadows: 'off' }, label: 'Shadows -> Off' };
  }

  // step down fill-rate and fragment cost from high/advanced to medium/basic
  if (settings.resolutionScale === 'high') {
    return { patch: { resolutionScale: 'medium' }, label: 'Resolution Scale -> Medium' };
  }
  if (settings.antialiasing === 'high') {
    return { patch: { antialiasing: 'medium' }, label: 'Antialiasing -> Medium' };
  }
  if (settings.shaders === 'advanced') {
    return { patch: { shaders: 'basic' }, label: 'Shaders -> Basic' };
  }
  if (settings.detailLevel === 'high') {
    return { patch: { detailLevel: 'medium' }, label: 'Detail Level -> Medium' };
  }

  // step down remaining settings from medium/basic to low/off
  if (settings.resolutionScale === 'medium') {
    return { patch: { resolutionScale: 'low' }, label: 'Resolution Scale -> Low' };
  }
  if (settings.antialiasing === 'medium') {
    return { patch: { antialiasing: 'low' }, label: 'Antialiasing -> Low' };
  }
  if (settings.shaders === 'basic') {
    return { patch: { shaders: 'off' }, label: 'Shaders -> Off' };
  }
  if (settings.detailLevel === 'medium') {
    return { patch: { detailLevel: 'low' }, label: 'Detail Level -> Low' };
  }
  if (settings.spaceshipDetail === 'high') {
    return { patch: { spaceshipDetail: 'low' }, label: 'Spaceship Detail -> Low' };
  }
  if (settings.frameRateLimit !== 30) {
    return { patch: { frameRateLimit: 30 }, label: 'Frame Rate -> 30 FPS' };
  }

  return null;
}

/**
 * Monitors rendering frame times and gradually downgrades graphics settings when FPS is sustained low
 *
 * Uses a zero-allocation tumbling window scaled to the active target frame rate with per-frame
 * delta clamping, a slow-frame ratio check, consecutive slow-window confirmation, native refresh
 * rate probing, and a post-downgrade cooldown so isolated spikes and material recompilation
 * hiccups never cascade straight to the lowest quality preset.
 */
export function usePerformanceMonitor() {
  const windowDeltaSumMsRef = useRef(0);
  const windowSampleCountRef = useRef(0);
  const windowSlowFrameCountRef = useRef(0);
  const consecutiveSlowWindowCountRef = useRef(0);
  const cooldownUntilTimestampMsRef = useRef(0);
  const lastFrameTimestampRef = useRef<number | null>(null);
  const detectedNativeRefreshRateRef = useRef(PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS);
  const lastFrameRateLimitRef = useRef<FrameRateLimit | null>(null);
  const isFocusedRef = useRef(typeof document !== 'undefined' ? document.hasFocus() : true);
  const isVisibleRef = useRef(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true,
  );

  // probe native display refresh rate once on mount using requestAnimationFrame intervals
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return;
    }

    const sampledIntervalsMs: number[] = [];
    let previousTimestampMs: number | null = null;
    let animationFrameId: number | null = null;
    let isDisposed = false;

    const sampleRefreshRate = (currentTimestampMs: number) => {
      if (isDisposed) {
        return;
      }

      if (previousTimestampMs !== null) {
        const intervalMs = currentTimestampMs - previousTimestampMs;
        if (intervalMs > 0) {
          sampledIntervalsMs.push(intervalMs);
        }
      }
      previousTimestampMs = currentTimestampMs;

      if (sampledIntervalsMs.length < PERFORMANCE_MONITOR_NATIVE_PROBE_SAMPLE_COUNT) {
        animationFrameId = window.requestAnimationFrame(sampleRefreshRate);
        return;
      }

      // use the 25th-percentile interval so startup hitches do not pull the estimate down
      sampledIntervalsMs.sort((left, right) => left - right);
      const percentileIndex = Math.floor(sampledIntervalsMs.length * 0.25);
      const representativeIntervalMs = sampledIntervalsMs[percentileIndex];
      if (representativeIntervalMs > 0) {
        detectedNativeRefreshRateRef.current = snapToStandardRefreshRate(
          1000 / representativeIntervalMs,
        );
      }
    };

    animationFrameId = window.requestAnimationFrame(sampleRefreshRate);

    return () => {
      isDisposed = true;
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }
    };
  }, []);

  // track window focus and page visibility via events instead of polling document.hasFocus() per frame
  useEffect(() => {
    const resetEvaluationWindow = () => {
      windowDeltaSumMsRef.current = 0;
      windowSampleCountRef.current = 0;
      windowSlowFrameCountRef.current = 0;
      lastFrameTimestampRef.current = null;
    };

    const handleFocus = () => {
      isFocusedRef.current = true;
      resetEvaluationWindow();
    };
    const handleBlur = () => {
      isFocusedRef.current = false;
      consecutiveSlowWindowCountRef.current = 0;
      resetEvaluationWindow();
    };
    const handleVisibilityChange = () => {
      const nextVisible = document.visibilityState === 'visible';
      isVisibleRef.current = nextVisible;
      if (!nextVisible) {
        consecutiveSlowWindowCountRef.current = 0;
      }
      resetEvaluationWindow();
    };

    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  useFrame(() => {
    const state = useGameStore.getState();
    const { settings, updateSettings } = state;
    const isPausedForNonGameplay =
      !state.gameStarted ||
      state.levelFinished ||
      state.gameOver ||
      state.isLoadingLevel ||
      state.settingsMenuOpen ||
      state.privacyMenuOpen ||
      state.creditsMenuOpen;

    // pause and reset sampling when disabled, unfocused, hidden, loading, or viewing a menu overlay
    if (
      !settings.autoPerformance ||
      !isFocusedRef.current ||
      !isVisibleRef.current ||
      isPausedForNonGameplay
    ) {
      windowDeltaSumMsRef.current = 0;
      windowSampleCountRef.current = 0;
      windowSlowFrameCountRef.current = 0;
      consecutiveSlowWindowCountRef.current = 0;
      lastFrameTimestampRef.current = null;
      return;
    }

    // reset sampling whenever the frame rate limit changes so different target windows never mix
    if (lastFrameRateLimitRef.current !== settings.frameRateLimit) {
      lastFrameRateLimitRef.current = settings.frameRateLimit;
      windowDeltaSumMsRef.current = 0;
      windowSampleCountRef.current = 0;
      windowSlowFrameCountRef.current = 0;
      consecutiveSlowWindowCountRef.current = 0;
      lastFrameTimestampRef.current = null;
    }

    const currentTimestampMs = performance.now();

    // wait out post-downgrade cooldown so shader recompilation and resolution resizing settle
    if (currentTimestampMs < cooldownUntilTimestampMsRef.current) {
      lastFrameTimestampRef.current = null;
      return;
    }

    if (lastFrameTimestampRef.current === null) {
      lastFrameTimestampRef.current = currentTimestampMs;
      return;
    }

    const rawDeltaMs = currentTimestampMs - lastFrameTimestampRef.current;
    lastFrameTimestampRef.current = currentTimestampMs;
    if (rawDeltaMs <= 0) {
      return;
    }

    const targetFramesPerSecond = resolveTargetFramesPerSecond(
      settings.frameRateLimit,
      detectedNativeRefreshRateRef.current,
    );
    const thresholds = getPerformanceMonitorThresholds(targetFramesPerSecond);

    // clamp extreme frame deltas so one-off stalls cannot distort the window average
    const clampedDeltaMs = Math.min(rawDeltaMs, PERFORMANCE_MONITOR_MAX_FRAME_DELTA_MS);
    windowDeltaSumMsRef.current += clampedDeltaMs;
    windowSampleCountRef.current++;

    // track how many raw frames exceeded the acceptable FPS frame budget
    if (rawDeltaMs > thresholds.maxAcceptableFrameDeltaMs) {
      windowSlowFrameCountRef.current++;
    }

    if (windowSampleCountRef.current < thresholds.frameSampleCount) {
      return;
    }

    const averageDeltaMs = windowDeltaSumMsRef.current / windowSampleCountRef.current;
    const averageFramesPerSecond =
      averageDeltaMs > 0 ? 1000 / averageDeltaMs : Number.POSITIVE_INFINITY;
    const slowFrameRatio = windowSlowFrameCountRef.current / windowSampleCountRef.current;

    // reset tumbling window before deciding whether to downgrade
    windowDeltaSumMsRef.current = 0;
    windowSampleCountRef.current = 0;
    windowSlowFrameCountRef.current = 0;

    // raise native refresh rate estimate if a healthy native window runs noticeably faster than detected
    if (
      settings.frameRateLimit === 'native' &&
      Number.isFinite(averageFramesPerSecond) &&
      averageFramesPerSecond > detectedNativeRefreshRateRef.current * 1.15
    ) {
      detectedNativeRefreshRateRef.current = snapToStandardRefreshRate(averageFramesPerSecond);
      consecutiveSlowWindowCountRef.current = 0;
      return;
    }

    // require both low average FPS and a majority of slow frames to ignore isolated spikes
    const isSlowWindow =
      averageFramesPerSecond < thresholds.minAcceptableFramesPerSecond &&
      slowFrameRatio >= PERFORMANCE_MONITOR_SLOW_FRAME_RATIO_THRESHOLD;

    if (!isSlowWindow) {
      consecutiveSlowWindowCountRef.current = 0;
      return;
    }

    consecutiveSlowWindowCountRef.current++;
    if (
      consecutiveSlowWindowCountRef.current < PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED
    ) {
      return;
    }

    consecutiveSlowWindowCountRef.current = 0;
    const nextDowngrade = getNextAutoPerformanceDowngrade(
      settings,
      detectedNativeRefreshRateRef.current,
    );
    if (!nextDowngrade) {
      return;
    }

    updateSettings(nextDowngrade.patch);
    cooldownUntilTimestampMsRef.current =
      currentTimestampMs + PERFORMANCE_MONITOR_DOWNGRADE_COOLDOWN_MS;
    lastFrameTimestampRef.current = null;
    console.warn(`Auto-performance: ${nextDowngrade.label}`);
  });
}
