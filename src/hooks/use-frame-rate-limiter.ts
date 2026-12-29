import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { type FrameRateLimit, type GameState, useGameStore } from '../store';
import {
  FRAME_RATE_LIMITER_IDLE_OVERLAY_FPS,
  FRAME_RATE_LIMITER_JITTER_TOLERANCE_MS,
} from './use-frame-rate-limiter.config';

/**
 * Subset of game state used to detect idle overlay and settled end screens
 */
export type IdleOverlayStateSlice = Pick<
  GameState,
  | 'gameStarted'
  | 'isLoadingLevel'
  | 'levelFinished'
  | 'gameOver'
  | 'sunStatus'
  | 'settingsMenuOpen'
  | 'privacyMenuOpen'
  | 'creditsMenuOpen'
>;

/**
 * Determines whether rendering should drop to the low-power idle overlay frame rate
 *
 * Keeps level loading (`ShaderWarmup`) and active supernova/collapse animations unthrottled.
 * @param state - Store snapshot or selector state slice
 */
export function isIdleOverlayScreen(state: IdleOverlayStateSlice): boolean {
  if (state.isLoadingLevel) {
    return false;
  }

  if (
    !state.gameStarted ||
    state.settingsMenuOpen ||
    state.privacyMenuOpen ||
    state.creditsMenuOpen ||
    state.levelFinished
  ) {
    return true;
  }

  return state.gameOver && (state.sunStatus === 'remnant' || state.sunStatus === 'normal');
}

/**
 * Resolves the effective frame rate cap combining user preference with idle overlay throttling
 * @param configuredLimit - User-selected frame rate cap setting
 * @param isIdleOverlay - Whether a low-power overlay or settled end screen is active
 */
export function resolveEffectiveFrameRateLimit(
  configuredLimit: FrameRateLimit,
  isIdleOverlay: boolean,
): number | 'native' {
  if (isIdleOverlay) {
    return FRAME_RATE_LIMITER_IDLE_OVERLAY_FPS;
  }
  return configuredLimit;
}

/**
 * Drives React Three Fiber rendering at the effective frame rate cap
 *
 * When the effective limit is `'native'`, the canvas stays in `frameloop="always"` mode
 * and this hook performs no work. When capped (including idle overlay throttling at 15 FPS),
 * the canvas switches to `frameloop="demand"` and this hook calls `invalidate()`
 * from a `requestAnimationFrame` loop paced to the target interval.
 */
export function useFrameRateLimiter() {
  const frameRateLimit = useGameStore((state) => state.settings.frameRateLimit);
  const isIdleOverlay = useGameStore(isIdleOverlayScreen);
  const invalidate = useThree((state) => state.invalidate);
  const effectiveFrameRateLimit = resolveEffectiveFrameRateLimit(frameRateLimit, isIdleOverlay);

  useEffect(() => {
    if (effectiveFrameRateLimit === 'native') {
      return;
    }

    const targetIntervalMilliseconds = 1000 / effectiveFrameRateLimit;
    let animationFrameId: number | null = null;
    let lastRenderTimestampMilliseconds: number | null = null;
    let isDisposed = false;

    const tickFramePacer = (currentTimestampMilliseconds: number) => {
      if (isDisposed) {
        return;
      }

      if (
        lastRenderTimestampMilliseconds === null ||
        currentTimestampMilliseconds - lastRenderTimestampMilliseconds >=
          targetIntervalMilliseconds - FRAME_RATE_LIMITER_JITTER_TOLERANCE_MS
      ) {
        lastRenderTimestampMilliseconds = currentTimestampMilliseconds;
        invalidate();
      }

      animationFrameId = window.requestAnimationFrame(tickFramePacer);
    };

    const handleVisibilityChange = () => {
      // reset pacing baseline when returning to a visible tab so the first frame renders immediately
      if (document.visibilityState === 'visible') {
        lastRenderTimestampMilliseconds = null;
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    animationFrameId = window.requestAnimationFrame(tickFramePacer);

    return () => {
      isDisposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (animationFrameId !== null) {
        window.cancelAnimationFrame(animationFrameId);
      }
    };
  }, [effectiveFrameRateLimit, invalidate]);
}
