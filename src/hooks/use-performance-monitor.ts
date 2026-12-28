import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { useGameStore } from '../store';

const FRAME_SAMPLE_COUNT = 60;
const MIN_ACCEPTABLE_FPS = 45;

/**
 * Performance monitor hook
 *
 * Tracks frame delta times using a fixed Float32Array ring buffer with a running sum
 * and automatically downgrades graphics settings (downgrade-only) if average FPS drops
 * below 45 while the window is focused and visible.
 */
export function usePerformanceMonitor() {
  const frameTimeRingBufferRef = useRef<Float32Array>(new Float32Array(FRAME_SAMPLE_COUNT));
  const ringIndexRef = useRef(0);
  const sampleCountRef = useRef(0);
  const runningSumRef = useRef(0);
  const lastTimeRef = useRef<number | null>(null);
  const isFocusedRef = useRef(typeof document !== 'undefined' ? document.hasFocus() : true);
  const isVisibleRef = useRef(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true,
  );

  // track window focus and page visibility via events instead of polling document.hasFocus() per frame
  useEffect(() => {
    const handleFocus = () => {
      isFocusedRef.current = true;
      lastTimeRef.current = null;
    };
    const handleBlur = () => {
      isFocusedRef.current = false;
      lastTimeRef.current = null;
    };
    const handleVisibilityChange = () => {
      isVisibleRef.current = document.visibilityState === 'visible';
      lastTimeRef.current = null;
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
    const { settings, updateSettings } = useGameStore.getState();
    if (!settings.autoPerformance || !isFocusedRef.current || !isVisibleRef.current) {
      lastTimeRef.current = null; // reset to avoid dt spike on return
      return;
    }

    const now = performance.now();
    if (lastTimeRef.current === null) {
      lastTimeRef.current = now;
      return;
    }
    const deltaMs = now - lastTimeRef.current;
    lastTimeRef.current = now;

    // update fixed-size ring buffer and running sum in O(1) time
    const ringBuffer = frameTimeRingBufferRef.current;
    const ringIndex = ringIndexRef.current;
    runningSumRef.current -= ringBuffer[ringIndex];
    ringBuffer[ringIndex] = deltaMs;
    runningSumRef.current += deltaMs;
    ringIndexRef.current = (ringIndex + 1) % FRAME_SAMPLE_COUNT;

    if (sampleCountRef.current < FRAME_SAMPLE_COUNT) {
      sampleCountRef.current++;
      return;
    }

    const averageDeltaMs = runningSumRef.current / FRAME_SAMPLE_COUNT;
    if (averageDeltaMs <= 0) {
      return;
    }
    const framesPerSecond = 1000 / averageDeltaMs;

    if (framesPerSecond >= MIN_ACCEPTABLE_FPS) {
      return;
    }

    const resetRingBuffer = () => {
      ringBuffer.fill(0);
      ringIndexRef.current = 0;
      sampleCountRef.current = 0;
      runningSumRef.current = 0;
    };

    // downgrade-only quality ladder (never automatically raises settings back up)
    if (settings.shadows !== 'off') {
      updateSettings({ shadows: 'off' });
      resetRingBuffer();
      console.warn('Auto-performance: Disabling shadows');
    } else if (settings.shaders !== 'off') {
      updateSettings({ shaders: 'off' });
      resetRingBuffer();
      console.warn('Auto-performance: Disabling advanced shaders');
    } else if (settings.detailLevel === 'high') {
      updateSettings({ detailLevel: 'medium' });
      resetRingBuffer();
      console.warn('Auto-performance: Detail Level -> Medium');
    } else if (settings.detailLevel === 'medium') {
      updateSettings({ detailLevel: 'low' });
      resetRingBuffer();
      console.warn('Auto-performance: Detail Level -> Low');
    } else if (settings.resolutionScale === 'high') {
      updateSettings({ resolutionScale: 'medium' });
      resetRingBuffer();
      console.warn('Auto-performance: Resolution Scale -> Medium');
    } else if (settings.resolutionScale === 'medium') {
      updateSettings({ resolutionScale: 'low' });
      resetRingBuffer();
      console.warn('Auto-performance: Resolution Scale -> Low');
    } else if (settings.antialiasing === 'high') {
      updateSettings({ antialiasing: 'medium' });
      resetRingBuffer();
      console.warn('Auto-performance: Antialiasing -> Medium');
    } else if (settings.antialiasing === 'medium') {
      updateSettings({ antialiasing: 'low' });
      resetRingBuffer();
      console.warn('Auto-performance: Antialiasing -> Low');
    }
  });
}
