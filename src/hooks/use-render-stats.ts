import { useFrame, useThree } from '@react-three/fiber';
import type React from 'react';
import { useEffect } from 'react';
import { useGameStore } from '../store';

/**
 * Accumulated WebGL renderer statistics captured once per frame in debug mode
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
}

/**
 * Captures per-frame WebGL renderer statistics while debug mode is active
 *
 * Disables automatic per-render counter resets so multi-pass rendering
 * (such as shadow passes and the post-processing composer) accumulates
 * into a single total per frame. Reads the previous frame's totals at
 * priority -5 before resetting for the new frame.
 * @param renderStatsRef - Mutable ref receiving the latest render statistics snapshot
 */
export function useRenderStats(renderStatsRef?: React.RefObject<RenderStatsSnapshot>) {
  const renderer = useThree((state) => state.gl);
  const isDebug = useGameStore((state) => state.isDebug);

  useEffect(() => {
    if (!isDebug || !renderer?.info) {
      return;
    }

    // preserve original autoReset so disabling debug mode restores default renderer behavior
    const previousAutoReset = renderer.info.autoReset;
    renderer.info.autoReset = false;

    return () => {
      renderer.info.autoReset = previousAutoReset;
    };
  }, [renderer, isDebug]);

  // priority -5 runs before simulation (-4) and stays negative so R3F auto-rendering stays enabled
  useFrame(({ gl }) => {
    if (!useGameStore.getState().isDebug || !renderStatsRef?.current || !gl?.info) {
      return;
    }

    const statsTarget = renderStatsRef.current;
    statsTarget.calls = gl.info.render.calls;
    statsTarget.triangles = gl.info.render.triangles;
    statsTarget.geometries = gl.info.memory.geometries;
    statsTarget.programs = gl.info.programs ? gl.info.programs.length : 0;

    // reset once per frame so all passes in the upcoming frame accumulate together
    gl.info.reset();
  }, -5);
}
