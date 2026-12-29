import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../store';
import {
  isIdleOverlayScreen,
  resolveEffectiveFrameRateLimit,
  useFrameRateLimiter,
} from './use-frame-rate-limiter';
import { FRAME_RATE_LIMITER_IDLE_OVERLAY_FPS } from './use-frame-rate-limiter.config';

const invalidateMock = vi.fn();

vi.mock('@react-three/fiber', () => ({
  useThree: (selector: (state: { invalidate: () => void }) => unknown) =>
    selector({ invalidate: invalidateMock }),
}));

describe('useFrameRateLimiter', () => {
  let pendingCallbacks: Map<number, FrameRequestCallback>;
  let nextFrameId: number;
  let requestAnimationFrameSpy: ReturnType<typeof vi.spyOn>;
  let cancelAnimationFrameSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    pendingCallbacks = new Map();
    nextFrameId = 1;

    requestAnimationFrameSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        const frameId = nextFrameId++;
        pendingCallbacks.set(frameId, callback);
        return frameId;
      });
    cancelAnimationFrameSpy = vi
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation((frameId: number) => {
        pendingCallbacks.delete(frameId);
      });

    useGameStore.setState({
      gameStarted: true,
      isLoadingLevel: false,
      levelFinished: false,
      gameOver: false,
      sunStatus: 'normal',
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
    });
    useGameStore.getState().updateSettings({ frameRateLimit: 'native' });
  });

  afterEach(() => {
    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  const flushAnimationFrame = (timestampMilliseconds: number) => {
    const callbacksToRun = Array.from(pendingCallbacks.values());
    pendingCallbacks.clear();
    act(() => {
      for (const callback of callbacksToRun) {
        callback(timestampMilliseconds);
      }
    });
  };

  it('does not schedule requestAnimationFrame or call invalidate in native mode', () => {
    useGameStore.setState({
      gameStarted: true,
      isLoadingLevel: false,
      levelFinished: false,
      gameOver: false,
      sunStatus: 'normal',
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
    });
    useGameStore.getState().updateSettings({ frameRateLimit: 'native' });
    renderHook(() => useFrameRateLimiter());

    expect(requestAnimationFrameSpy).not.toHaveBeenCalled();
    expect(invalidateMock).not.toHaveBeenCalled();
  });

  it('paces invalidate calls to 60 FPS on a 120 Hz requestAnimationFrame stream', () => {
    useGameStore.getState().updateSettings({ frameRateLimit: 60 });
    renderHook(() => useFrameRateLimiter());

    // 120 Hz ticks are ~8.333 ms apart; only every second tick should trigger invalidate
    const tickIntervalMs = 1000 / 120;
    for (let tickIndex = 0; tickIndex < 6; tickIndex++) {
      flushAnimationFrame(1000 + tickIndex * tickIntervalMs);
    }

    expect(invalidateMock).toHaveBeenCalledTimes(3);
  });

  it('does not drop frames on a jittery 60 Hz stream when capped at 60 FPS', () => {
    useGameStore.getState().updateSettings({ frameRateLimit: 60 });
    renderHook(() => useFrameRateLimiter());

    // alternating 15.5 ms and 16.6 ms intervals stay within the jitter tolerance
    const timestamps = [1000, 1015.5, 1032.1, 1047.6, 1064.2];
    for (const timestamp of timestamps) {
      flushAnimationFrame(timestamp);
    }

    expect(invalidateMock).toHaveBeenCalledTimes(5);
  });

  it('paces invalidate calls to 30 FPS on a 60 Hz requestAnimationFrame stream', () => {
    useGameStore.getState().updateSettings({ frameRateLimit: 30 });
    renderHook(() => useFrameRateLimiter());

    const tickIntervalMs = 1000 / 60;
    for (let tickIndex = 0; tickIndex < 6; tickIndex++) {
      flushAnimationFrame(1000 + tickIndex * tickIntervalMs);
    }

    expect(invalidateMock).toHaveBeenCalledTimes(3);
  });

  it('cancels requestAnimationFrame on unmount and when switching back to native', () => {
    useGameStore.getState().updateSettings({ frameRateLimit: 60 });
    const { unmount } = renderHook(() => useFrameRateLimiter());

    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);
    expect(pendingCallbacks.size).toBe(1);

    // switch back to native and verify cancellation
    act(() => {
      useGameStore.setState({
        gameStarted: true,
        isLoadingLevel: false,
        levelFinished: false,
        gameOver: false,
        sunStatus: 'normal',
        settingsMenuOpen: false,
        privacyMenuOpen: false,
        creditsMenuOpen: false,
      });
      useGameStore.getState().updateSettings({ frameRateLimit: 'native' });
    });
    expect(cancelAnimationFrameSpy).toHaveBeenCalledTimes(1);
    expect(pendingCallbacks.size).toBe(0);

    // re-enable cap and verify unmount cancels it
    act(() => {
      useGameStore.getState().updateSettings({ frameRateLimit: 30 });
    });
    expect(pendingCallbacks.size).toBe(1);
    unmount();
    expect(cancelAnimationFrameSpy).toHaveBeenCalledTimes(2);
    expect(pendingCallbacks.size).toBe(0);
  });

  it('detects idle overlay and settled end screens without throttling loading or active supernova', () => {
    const activeState = {
      gameStarted: true,
      isLoadingLevel: false,
      levelFinished: false,
      gameOver: false,
      sunStatus: 'normal' as const,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
    };

    expect(isIdleOverlayScreen(activeState)).toBe(false);
    expect(isIdleOverlayScreen({ ...activeState, gameStarted: false })).toBe(true);
    expect(isIdleOverlayScreen({ ...activeState, levelFinished: true })).toBe(true);
    expect(isIdleOverlayScreen({ ...activeState, settingsMenuOpen: true })).toBe(true);
    expect(isIdleOverlayScreen({ ...activeState, gameOver: true, sunStatus: 'remnant' })).toBe(
      true,
    );
    expect(isIdleOverlayScreen({ ...activeState, isLoadingLevel: true, gameStarted: false })).toBe(
      false,
    );
    expect(
      isIdleOverlayScreen({ ...activeState, gameOver: true, sunStatus: 'supernova_expanding' }),
    ).toBe(false);

    expect(resolveEffectiveFrameRateLimit('native', true)).toBe(
      FRAME_RATE_LIMITER_IDLE_OVERLAY_FPS,
    );
    expect(resolveEffectiveFrameRateLimit(60, true)).toBe(FRAME_RATE_LIMITER_IDLE_OVERLAY_FPS);
    expect(resolveEffectiveFrameRateLimit('native', false)).toBe('native');
  });

  it('throttles native mode to idle overlay FPS when levelFinished is true', () => {
    useGameStore.setState({ levelFinished: true });
    useGameStore.getState().updateSettings({ frameRateLimit: 'native' });
    renderHook(() => useFrameRateLimiter());

    expect(requestAnimationFrameSpy).toHaveBeenCalledTimes(1);
    const intervalMs = 1000 / 60;
    // 5 frames at 60 Hz cover ~66.7 ms -> 15 FPS triggers on frame 0 and frame 4 (2 calls)
    for (let tickIndex = 0; tickIndex < 5; tickIndex++) {
      flushAnimationFrame(1000 + tickIndex * intervalMs);
    }

    expect(invalidateMock).toHaveBeenCalledTimes(2);
  });
});
