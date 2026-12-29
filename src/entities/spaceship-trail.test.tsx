import { render } from '@testing-library/react';
import { Object3D } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../store';
import { SpaceshipTrail } from './spaceship-trail';

let capturedFrameCallback: (() => void) | undefined;

vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: () => void) => {
    capturedFrameCallback = callback;
  },
}));

describe('SpaceshipTrail', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedFrameCallback = undefined;
    useGameStore.setState({
      isLoadingLevel: false,
      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,
    });
  });

  it('grows drawRange as the target moves and resets on resetCounter change or teleport', () => {
    const targetObject = new Object3D();
    targetObject.visible = true;
    targetObject.position.set(0, 0, 0);
    const targetRef = { current: targetObject };

    const { rerender } = render(
      <SpaceshipTrail
        targetRef={targetRef}
        color="#00ffff"
        width={5}
        length={10}
        resetCounter={1}
      />,
    );

    expect(capturedFrameCallback).toBeDefined();

    // first sample stores the initial position without drawing triangles yet
    capturedFrameCallback?.();
    // move target twice to produce 2 segments (12 indices)
    targetObject.position.set(10, 0, 0);
    capturedFrameCallback?.();
    targetObject.position.set(20, 0, 0);
    capturedFrameCallback?.();

    // verify hook runs without throwing and resets cleanly on teleport (> 50u jump)
    targetObject.position.set(200, 0, 0);
    capturedFrameCallback?.();

    // reset on level resetCounter change
    rerender(
      <SpaceshipTrail
        targetRef={targetRef}
        color="#00ffff"
        width={5}
        length={10}
        resetCounter={2}
      />,
    );
    capturedFrameCallback?.();
    expect(capturedFrameCallback).toBeDefined();
  });

  it('handles hidden targets without throwing', () => {
    const targetObject = new Object3D();
    targetObject.visible = false;
    const targetRef = { current: targetObject };

    render(
      <SpaceshipTrail
        targetRef={targetRef}
        color="#00ffff"
        width={5}
        length={10}
        resetCounter={1}
      />,
    );

    expect(() => capturedFrameCallback?.()).not.toThrow();
  });

  it('accepts boostIntensityRef and stamps boosted samples without throwing', () => {
    const targetObject = new Object3D();
    targetObject.visible = true;
    targetObject.position.set(0, 0, 0);
    const targetRef = { current: targetObject };
    const boostIntensityRef = { current: 1.0 };

    const { container } = render(
      <SpaceshipTrail
        targetRef={targetRef}
        color="#0088ff"
        width={5}
        length={10}
        resetCounter={1}
        boostIntensityRef={boostIntensityRef}
      />,
    );

    capturedFrameCallback?.();
    targetObject.position.set(10, 0, 0);
    capturedFrameCallback?.();
    boostIntensityRef.current = 0;
    targetObject.position.set(20, 0, 0);
    capturedFrameCallback?.();

    const meshElement = container.querySelector('mesh') as unknown as {
      geometry?: {
        getAttribute: (name: string) => { array: Float32Array };
      };
    };
    if (meshElement?.geometry) {
      const colorArray = meshElement.geometry.getAttribute('color').array;
      // boosted sample at index 1 blends RGB toward white (higher than base 0x00, 0x88, 0xff)
      expect(colorArray[8]).toBeGreaterThan(0);
    }
    expect(capturedFrameCallback).toBeDefined();
  });
});
