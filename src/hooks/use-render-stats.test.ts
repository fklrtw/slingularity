import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type GameState, useGameStore } from '../store';
import { type RenderStatsSnapshot, useRenderStats } from './use-render-stats';
import {
  RENDER_STATS_MAX_FRAME_WINDOW_MS,
  RENDER_STATS_MAX_VALID_FRAME_TIME_MS,
  RENDER_STATS_TIMING_SMOOTHING_ALPHA,
} from './use-render-stats.config';

interface MockRendererInfo {
  autoReset: boolean;
  render: { calls: number; triangles: number };
  memory: { geometries: number };
  programs: unknown[] | null;
  reset: ReturnType<typeof vi.fn>;
}

let capturedFrameCallback: ((state: { gl: { info: MockRendererInfo } }) => void) | undefined;
let capturedFramePriority: number | undefined;
let mockRenderer: { info: MockRendererInfo };

vi.mock('@react-three/fiber', () => ({
  useThree: (selector: (state: { gl: { info: MockRendererInfo } }) => unknown) =>
    selector({ gl: mockRenderer }),
  useFrame: (callback: (state: { gl: { info: MockRendererInfo } }) => void, priority?: number) => {
    capturedFrameCallback = callback;
    capturedFramePriority = priority;
  },
}));

vi.mock('../store', () => ({
  useGameStore: Object.assign(vi.fn(), {
    getState: vi.fn(),
  }),
}));

describe('useRenderStats', () => {
  const createMockRenderer = (overrides?: Partial<MockRendererInfo>) => ({
    info: {
      autoReset: true,
      render: { calls: 42, triangles: 1200 },
      memory: { geometries: 7 },
      programs: [{}, {}, {}],
      reset: vi.fn(),
      ...overrides,
    },
  });

  const createEmptyStats = (): RenderStatsSnapshot => ({
    calls: 0,
    triangles: 0,
    geometries: 0,
    programs: 0,
    cpuTimeMs: 0,
    frameTimeMs: 0,
    maxFrameTimeMs: 0,
  });

  const setDebugMode = (isDebug: boolean) => {
    const state = { isDebug } as unknown as GameState;
    vi.mocked(useGameStore).mockImplementation((selector: (currentState: GameState) => unknown) =>
      selector(state),
    );
    vi.mocked(useGameStore.getState).mockReturnValue(state);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    capturedFrameCallback = undefined;
    capturedFramePriority = undefined;
    mockRenderer = createMockRenderer();
  });

  it('should disable autoReset, snapshot render stats at priority -5, and reset when debug is enabled', () => {
    setDebugMode(true);
    const renderStatsRef = { current: createEmptyStats() };

    renderHook(() => useRenderStats(renderStatsRef));

    expect(mockRenderer.info.autoReset).toBe(false);
    expect(capturedFramePriority).toBe(-5);
    expect(capturedFrameCallback).toBeDefined();

    capturedFrameCallback?.({ gl: mockRenderer });

    expect(renderStatsRef.current.calls).toBe(42);
    expect(renderStatsRef.current.triangles).toBe(1200);
    expect(renderStatsRef.current.geometries).toBe(7);
    expect(renderStatsRef.current.programs).toBe(3);
    expect(mockRenderer.info.reset).toHaveBeenCalledTimes(1);
  });

  it('should measure and smooth cpuTimeMs, frameTimeMs, and rolling maxFrameTimeMs while ignoring long pauses', async () => {
    setDebugMode(true);
    let currentTimestampMs = 100;
    const performanceNowSpy = vi
      .spyOn(performance, 'now')
      .mockImplementation(() => currentTimestampMs);

    try {
      const renderStatsRef = { current: createEmptyStats() };
      renderHook(() => useRenderStats(renderStatsRef));

      // frame 1: seeds baseline timestamp and measures 4 ms CPU work
      capturedFrameCallback?.({ gl: mockRenderer });
      currentTimestampMs = 104;
      await Promise.resolve();
      expect(renderStatsRef.current.frameTimeMs).toBe(0);
      expect(renderStatsRef.current.maxFrameTimeMs).toBe(0);
      expect(renderStatsRef.current.cpuTimeMs).toBeCloseTo(4, 5);

      // frame 2: 20 ms frame interval and 6 ms CPU work
      currentTimestampMs = 120;
      capturedFrameCallback?.({ gl: mockRenderer });
      currentTimestampMs = 126;
      await Promise.resolve();
      expect(renderStatsRef.current.frameTimeMs).toBeCloseTo(20, 5);
      expect(renderStatsRef.current.maxFrameTimeMs).toBeCloseTo(20, 5);
      expect(renderStatsRef.current.cpuTimeMs).toBeCloseTo(
        4 + (6 - 4) * RENDER_STATS_TIMING_SMOOTHING_ALPHA,
        5,
      );

      // frame 3: 30 ms frame interval smooths frameTimeMs and raises maxFrameTimeMs
      currentTimestampMs = 150;
      capturedFrameCallback?.({ gl: mockRenderer });
      currentTimestampMs = 156;
      await Promise.resolve();
      const expectedSmoothedFrameTimeMs = 20 + (30 - 20) * RENDER_STATS_TIMING_SMOOTHING_ALPHA;
      expect(renderStatsRef.current.frameTimeMs).toBeCloseTo(expectedSmoothedFrameTimeMs, 5);
      expect(renderStatsRef.current.maxFrameTimeMs).toBeCloseTo(30, 5);

      // frame 4: multi-second background pause exceeds max valid interval and is ignored
      currentTimestampMs = 150 + RENDER_STATS_MAX_VALID_FRAME_TIME_MS + 500;
      capturedFrameCallback?.({ gl: mockRenderer });
      expect(renderStatsRef.current.frameTimeMs).toBeCloseTo(expectedSmoothedFrameTimeMs, 5);
      expect(renderStatsRef.current.maxFrameTimeMs).toBeCloseTo(30, 5);

      // frame 5: advance into a new window; previous 30 ms spike remains visible during rollover
      const windowRolloverStartMs = currentTimestampMs;
      currentTimestampMs = windowRolloverStartMs + 16;
      capturedFrameCallback?.({ gl: mockRenderer });
      expect(renderStatsRef.current.maxFrameTimeMs).toBeCloseTo(30, 5);

      // advance through two full windows of steady 16 ms frames so the old 30 ms spike rolls out
      const totalSteadyFrames = Math.ceil((RENDER_STATS_MAX_FRAME_WINDOW_MS * 2) / 16) + 2;
      for (let frameIndex = 0; frameIndex < totalSteadyFrames; frameIndex++) {
        currentTimestampMs += 16;
        capturedFrameCallback?.({ gl: mockRenderer });
      }
      expect(renderStatsRef.current.maxFrameTimeMs).toBeCloseTo(16, 5);
    } finally {
      performanceNowSpy.mockRestore();
    }
  });

  it('should restore original autoReset on unmount and when debug mode turns off', () => {
    setDebugMode(true);
    const renderStatsRef = { current: createEmptyStats() };

    const { rerender, unmount } = renderHook(() => useRenderStats(renderStatsRef));
    expect(mockRenderer.info.autoReset).toBe(false);

    setDebugMode(false);
    rerender();
    expect(mockRenderer.info.autoReset).toBe(true);

    setDebugMode(true);
    rerender();
    expect(mockRenderer.info.autoReset).toBe(false);

    unmount();
    expect(mockRenderer.info.autoReset).toBe(true);
  });

  it('should leave autoReset untouched and skip snapshotting when debug is disabled', () => {
    setDebugMode(false);
    const renderStatsRef = {
      current: {
        calls: 1,
        triangles: 2,
        geometries: 3,
        programs: 4,
        cpuTimeMs: 5,
        frameTimeMs: 16,
        maxFrameTimeMs: 18,
      },
    };

    renderHook(() => useRenderStats(renderStatsRef));

    expect(mockRenderer.info.autoReset).toBe(true);
    capturedFrameCallback?.({ gl: mockRenderer });

    expect(renderStatsRef.current).toEqual({
      calls: 1,
      triangles: 2,
      geometries: 3,
      programs: 4,
      cpuTimeMs: 5,
      frameTimeMs: 16,
      maxFrameTimeMs: 18,
    });
    expect(mockRenderer.info.reset).not.toHaveBeenCalled();
  });

  it('should handle missing programs array and missing renderStatsRef safely', () => {
    setDebugMode(true);
    mockRenderer = createMockRenderer({ programs: null });
    const renderStatsRef = {
      current: {
        calls: 0,
        triangles: 0,
        geometries: 0,
        programs: 5,
        cpuTimeMs: 0,
        frameTimeMs: 0,
        maxFrameTimeMs: 0,
      },
    };

    renderHook(() => useRenderStats(renderStatsRef));
    capturedFrameCallback?.({ gl: mockRenderer });

    expect(renderStatsRef.current.programs).toBe(0);
    expect(mockRenderer.info.reset).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    renderHook(() => useRenderStats(undefined));
    capturedFrameCallback?.({ gl: mockRenderer });
    expect(mockRenderer.info.reset).not.toHaveBeenCalled();
  });
});
