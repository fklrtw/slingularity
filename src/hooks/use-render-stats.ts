import { useFrame, useThree } from '@react-three/fiber';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { useGameStore } from '../store';
import {
  RENDER_STATS_MAX_FRAME_WINDOW_MS,
  RENDER_STATS_MAX_VALID_FRAME_TIME_MS,
  RENDER_STATS_TIMING_SMOOTHING_ALPHA,
} from './use-render-stats.config';

/**
 * Accumulated WebGL renderer statistics and CPU/frame timing captured once per frame in debug mode
 */
export interface RenderStatsSnapshot {
  /** Number of draw calls submitted in the previous frame */
  calls: number;
  /** Number of triangles rendered in the previous frame */
  triangles: number;
  /** Number of geometries currently held in WebGL memory */
  geometries: number;
  /** Number of compiled shader programs currently held by the renderer */
  programs: number;
  /** Smoothed main-thread CPU time spent inside the R3F frame callback in milliseconds */
  cpuTimeMs: number;
  /** Smoothed total wall-clock time between consecutive rendered frames in milliseconds */
  frameTimeMs: number;
  /** Worst single frame interval observed over the recent rolling window in milliseconds */
  maxFrameTimeMs: number;
}

/**
 * Captures per-frame WebGL renderer statistics and CPU vs. frame timing while debug mode is active
 *
 * Disables automatic per-render counter resets so multi-pass rendering
 * (such as shadow passes and the post-processing composer) accumulates
 * into a single total per frame. Reads the previous frame's totals at
 * priority -5 before resetting for the new frame, and schedules a microtask
 * to capture main-thread CPU time right after the R3F frame callback completes.
 * @param renderStatsRef - Mutable ref receiving the latest render statistics snapshot
 */
export function useRenderStats(renderStatsRef?: React.RefObject<RenderStatsSnapshot>) {
  const renderer = useThree((state) => state.gl);
  const isDebug = useGameStore((state) => state.isDebug);
  const previousFrameStartTimestampMsRef = useRef<number | null>(null);
  const activeFrameStartTimestampMsRef = useRef<number | null>(null);
  const currentWindowMaxFrameTimeMsRef = useRef(0);
  const previousWindowMaxFrameTimeMsRef = useRef(0);
  const maxFrameWindowStartTimestampMsRef = useRef<number | null>(null);

  // hoisted callback avoids allocating a new closure on every rendered frame
  const measureCpuFrameEnd = useCallback(() => {
    const frameStartTimestampMs = activeFrameStartTimestampMsRef.current;
    const statsTarget = renderStatsRef?.current;
    if (frameStartTimestampMs === null || !statsTarget || !useGameStore.getState().isDebug) {
      return;
    }

    const elapsedCpuMs = Math.max(0, performance.now() - frameStartTimestampMs);
    statsTarget.cpuTimeMs =
      statsTarget.cpuTimeMs === 0
        ? elapsedCpuMs
        : statsTarget.cpuTimeMs +
          (elapsedCpuMs - statsTarget.cpuTimeMs) * RENDER_STATS_TIMING_SMOOTHING_ALPHA;
  }, [renderStatsRef]);

  useEffect(() => {
    const resetTimingState = () => {
      previousFrameStartTimestampMsRef.current = null;
      activeFrameStartTimestampMsRef.current = null;
      currentWindowMaxFrameTimeMsRef.current = 0;
      previousWindowMaxFrameTimeMsRef.current = 0;
      maxFrameWindowStartTimestampMsRef.current = null;
    };

    if (!isDebug || !renderer?.info) {
      resetTimingState();
      return;
    }

    // preserve original autoReset so disabling debug mode restores default renderer behavior
    const previousAutoReset = renderer.info.autoReset;
    renderer.info.autoReset = false;

    return () => {
      renderer.info.autoReset = previousAutoReset;
      resetTimingState();
    };
  }, [renderer, isDebug]);

  // priority -5 runs before simulation (-4) and stays negative so R3F auto-rendering stays enabled
  useFrame(({ gl }) => {
    if (!useGameStore.getState().isDebug || !renderStatsRef?.current || !gl?.info) {
      return;
    }

    const frameStartTimestampMs = performance.now();
    const statsTarget = renderStatsRef.current;

    if (previousFrameStartTimestampMsRef.current !== null) {
      const frameIntervalMs = frameStartTimestampMs - previousFrameStartTimestampMsRef.current;
      // ignore tab-background pauses and invalid non-positive deltas
      if (frameIntervalMs > 0 && frameIntervalMs <= RENDER_STATS_MAX_VALID_FRAME_TIME_MS) {
        statsTarget.frameTimeMs =
          statsTarget.frameTimeMs === 0
            ? frameIntervalMs
            : statsTarget.frameTimeMs +
              (frameIntervalMs - statsTarget.frameTimeMs) * RENDER_STATS_TIMING_SMOOTHING_ALPHA;

        // track peak frame interval across two alternating windows so spikes remain readable
        if (maxFrameWindowStartTimestampMsRef.current === null) {
          maxFrameWindowStartTimestampMsRef.current = frameStartTimestampMs;
          currentWindowMaxFrameTimeMsRef.current = frameIntervalMs;
        } else if (
          frameStartTimestampMs - maxFrameWindowStartTimestampMsRef.current >=
          RENDER_STATS_MAX_FRAME_WINDOW_MS
        ) {
          previousWindowMaxFrameTimeMsRef.current = currentWindowMaxFrameTimeMsRef.current;
          currentWindowMaxFrameTimeMsRef.current = frameIntervalMs;
          maxFrameWindowStartTimestampMsRef.current = frameStartTimestampMs;
        } else {
          currentWindowMaxFrameTimeMsRef.current = Math.max(
            currentWindowMaxFrameTimeMsRef.current,
            frameIntervalMs,
          );
        }

        statsTarget.maxFrameTimeMs = Math.max(
          previousWindowMaxFrameTimeMsRef.current,
          currentWindowMaxFrameTimeMsRef.current,
        );
      }
    }

    previousFrameStartTimestampMsRef.current = frameStartTimestampMs;
    activeFrameStartTimestampMsRef.current = frameStartTimestampMs;
    queueMicrotask(measureCpuFrameEnd);

    statsTarget.calls = gl.info.render.calls;
    statsTarget.triangles = gl.info.render.triangles;
    statsTarget.geometries = gl.info.memory.geometries;
    statsTarget.programs = gl.info.programs ? gl.info.programs.length : 0;

    // reset once per frame so all passes in the upcoming frame accumulate together
    gl.info.reset();
  }, -5);
}
