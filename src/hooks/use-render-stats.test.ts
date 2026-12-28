import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type GameState, useGameStore } from '../store';
import { type RenderStatsSnapshot, useRenderStats } from './use-render-stats';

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
    const renderStatsRef = {
      current: { calls: 0, triangles: 0, geometries: 0, programs: 0 } as RenderStatsSnapshot,
    };

    renderHook(() => useRenderStats(renderStatsRef));

    expect(mockRenderer.info.autoReset).toBe(false);
    expect(capturedFramePriority).toBe(-5);
    expect(capturedFrameCallback).toBeDefined();

    capturedFrameCallback?.({ gl: mockRenderer });

    expect(renderStatsRef.current).toEqual({
      calls: 42,
      triangles: 1200,
      geometries: 7,
      programs: 3,
    });
    expect(mockRenderer.info.reset).toHaveBeenCalledTimes(1);
  });

  it('should restore original autoReset on unmount and when debug mode turns off', () => {
    setDebugMode(true);
    const renderStatsRef = {
      current: { calls: 0, triangles: 0, geometries: 0, programs: 0 } as RenderStatsSnapshot,
    };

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
      current: { calls: 1, triangles: 2, geometries: 3, programs: 4 } as RenderStatsSnapshot,
    };

    renderHook(() => useRenderStats(renderStatsRef));

    expect(mockRenderer.info.autoReset).toBe(true);
    capturedFrameCallback?.({ gl: mockRenderer });

    expect(renderStatsRef.current).toEqual({
      calls: 1,
      triangles: 2,
      geometries: 3,
      programs: 4,
    });
    expect(mockRenderer.info.reset).not.toHaveBeenCalled();
  });

  it('should handle missing programs array and missing renderStatsRef safely', () => {
    setDebugMode(true);
    mockRenderer = createMockRenderer({ programs: null });
    const renderStatsRef = {
      current: { calls: 0, triangles: 0, geometries: 0, programs: 5 } as RenderStatsSnapshot,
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
