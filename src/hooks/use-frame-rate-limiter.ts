import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { useGameStore } from '../store';
import { FRAME_RATE_LIMITER_JITTER_TOLERANCE_MS } from './use-frame-rate-limiter.config';

/**
 * Drives React Three Fiber rendering at the configured frame rate cap
 *
 * When `frameRateLimit` is `'native'`, the canvas stays in `frameloop="always"` mode
 * and this hook performs no work. When capped to a numeric target (`30` or `60`),
 * the canvas switches to `frameloop="demand"` and this hook calls `invalidate()`
 * from a `requestAnimationFrame` loop paced to the target interval.
 */
export function useFrameRateLimiter() {
  const frameRateLimit = useGameStore((state) => state.settings.frameRateLimit);
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    if (frameRateLimit === 'native') {
      return;
    }

    const targetIntervalMilliseconds = 1000 / frameRateLimit;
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
  }, [frameRateLimit, invalidate]);
}
