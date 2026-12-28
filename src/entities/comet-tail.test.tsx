import { render } from '@testing-library/react';
import { Vector3 } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../store';
import { CometTail } from './comet-tail';

let capturedFrameCallback:
  | ((state: { clock: { getElapsedTime: () => number } }, delta: number) => void)
  | undefined;

vi.mock('@react-three/fiber', () => ({
  useFrame: (
    callback: (state: { clock: { getElapsedTime: () => number } }, delta: number) => void,
  ) => {
    capturedFrameCallback = callback;
  },
}));

vi.mock('../store', () => ({
  useGameStore: (selector: (state: GameState) => unknown) =>
    selector({ sunStatus: 'normal' } as unknown as GameState),
}));

describe('CometTail Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedFrameCallback = undefined;
  });

  const attachMockInstancedMesh = (container: HTMLElement) => {
    const element = container.querySelector('instancedmesh') as unknown as Record<string, unknown>;
    const mockMesh = {
      visible: true,
      instanceMatrix: { needsUpdate: false },
      instanceColor: { needsUpdate: false },
      setMatrixAt: vi.fn(),
      setColorAt: vi.fn(),
    };
    const reactPropsKey = Object.keys(element).find((key) => key.startsWith('__reactProps$'));
    if (reactPropsKey) {
      const refProp = (
        element[reactPropsKey] as { ref?: { current: unknown } | ((v: unknown) => void) }
      ).ref;
      if (typeof refProp === 'function') {
        refProp(mockMesh);
      } else if (refProp) {
        refProp.current = mockMesh;
      }
    }
    return mockMesh;
  };

  it('should early-out without mutating matrices when annihilated and idle', () => {
    const { container } = render(
      <CometTail
        cometPosition={new Vector3(100, 0, 0)}
        cometVelocity={new Vector3(0, 50, 0)}
        cometRadius={2}
        isAnnihilated={true}
        color={
          {
            r: 1,
            g: 1,
            b: 1,
            copy: vi.fn().mockReturnThis(),
            multiplyScalar: vi.fn().mockReturnThis(),
          } as never
        }
      />,
    );

    const mockMesh = attachMockInstancedMesh(container);
    capturedFrameCallback?.({ clock: { getElapsedTime: () => 1.0 } }, 0.016);

    expect(mockMesh.visible).toBe(false);
    expect(mockMesh.setMatrixAt).not.toHaveBeenCalled();
    expect(mockMesh.instanceMatrix.needsUpdate).toBe(false);
  });

  it('should write matrices when active and flush zero-scale only once after fading out', () => {
    const mockColor = {
      r: 1,
      g: 1,
      b: 1,
      copy: vi.fn().mockReturnThis(),
      multiplyScalar: vi.fn().mockReturnThis(),
    };

    const { container, rerender } = render(
      <CometTail
        cometPosition={new Vector3(100, 0, 0)}
        cometVelocity={new Vector3(0, 50, 0)}
        cometRadius={2}
        isAnnihilated={false}
        color={mockColor as never}
      />,
    );

    const mockMesh = attachMockInstancedMesh(container);
    capturedFrameCallback?.({ clock: { getElapsedTime: () => 0.1 } }, 0.016);

    expect(mockMesh.visible).toBe(true);
    expect(mockMesh.instanceMatrix.needsUpdate).toBe(true);

    // annihilate comet and let all segments expire
    rerender(
      <CometTail
        cometPosition={new Vector3(100, 0, 0)}
        cometVelocity={new Vector3(0, 50, 0)}
        cometRadius={2}
        isAnnihilated={true}
        color={mockColor as never}
      />,
    );
    mockMesh.instanceMatrix.needsUpdate = false;
    mockMesh.setMatrixAt.mockClear();

    // advance enough frames for alpha (1.0) to fade below 0 at dt * 1.5
    for (let step = 0; step < 10; step++) {
      capturedFrameCallback?.({ clock: { getElapsedTime: () => 0.2 + step * 0.1 } }, 0.1);
    }
    expect(mockMesh.visible).toBe(false);

    // subsequent idle frame must early-out without setting needsUpdate
    mockMesh.instanceMatrix.needsUpdate = false;
    mockMesh.setMatrixAt.mockClear();
    capturedFrameCallback?.({ clock: { getElapsedTime: () => 2.0 } }, 0.016);
    expect(mockMesh.instanceMatrix.needsUpdate).toBe(false);
    expect(mockMesh.setMatrixAt).not.toHaveBeenCalled();
  });
});
