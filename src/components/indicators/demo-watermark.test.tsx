import { render } from '@testing-library/react';
import { PerspectiveCamera } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useGameStore } from '../../store';
import { DemoWatermark } from './demo-watermark';
import {
  DEMO_WATERMARK_BASE_TEXT_WIDTH,
  DEMO_WATERMARK_SCREEN_WIDTH_RATIO,
  DEMO_WATERMARK_SLANT_RADIANS,
  DEMO_WATERMARK_Z_DEPTH,
} from './demo-watermark.config';

let capturedFrameCallback: (() => void) | undefined;
const mockCamera = new PerspectiveCamera(45, 16 / 9, 1, 12000);

vi.mock('@react-three/fiber', () => ({
  useThree: () => ({ camera: mockCamera }),
  useFrame: (callback: () => void) => {
    capturedFrameCallback = callback;
  },
}));

vi.mock('@react-three/drei', () => ({
  Text: (props: { children?: React.ReactNode; renderOrder?: number }) => (
    <div data-testid="demo-watermark-text" data-render-order={String(props.renderOrder)}>
      {props.children}
    </div>
  ),
}));

vi.mock('../../hooks/use-theme-colors', () => ({
  useThemeColors: () => ({ demoTrajectoryLine: '#00ffb4' }),
}));

describe('DemoWatermark', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedFrameCallback = undefined;
    mockCamera.position.set(100, 50, 300);
    mockCamera.quaternion.identity();
    mockCamera.fov = 45;
    mockCamera.aspect = 16 / 9;
    useGameStore.getState().updateDemoPlayerSettings({ enabled: false });
  });

  it('keeps the watermark hidden when demo mode is disabled', () => {
    const { container } = render(<DemoWatermark />);
    const groupElement = container.querySelector('group') as unknown as {
      visible: boolean;
    };

    expect(capturedFrameCallback).toBeDefined();
    capturedFrameCallback?.();
    expect(groupElement.visible).toBe(false);
  });

  it('positions, slants, and scales the watermark to ~1/4 screen width when demo mode is enabled', () => {
    useGameStore.getState().updateDemoPlayerSettings({ enabled: true });
    const { container, getByTestId } = render(<DemoWatermark />);
    const groupElement = container.querySelector('group') as unknown as {
      visible: boolean;
      position: { set: ReturnType<typeof vi.fn> };
      quaternion: { copy: ReturnType<typeof vi.fn> };
      rotateZ: ReturnType<typeof vi.fn>;
      scale: { set: ReturnType<typeof vi.fn> };
    };

    groupElement.position = { set: vi.fn() };
    groupElement.quaternion = { copy: vi.fn() };
    groupElement.rotateZ = vi.fn();
    groupElement.scale = { set: vi.fn() };

    capturedFrameCallback?.();

    expect(getByTestId('demo-watermark-text').textContent).toBe('DEMO');
    expect(groupElement.visible).toBe(true);
    expect(groupElement.position.set).toHaveBeenCalledWith(100, 50, DEMO_WATERMARK_Z_DEPTH);
    expect(groupElement.quaternion.copy).toHaveBeenCalledWith(mockCamera.quaternion);
    expect(groupElement.rotateZ).toHaveBeenCalledWith(DEMO_WATERMARK_SLANT_RADIANS);

    const distanceFromCamera = 300 - DEMO_WATERMARK_Z_DEPTH;
    const expectedVisibleWidth = 2 * distanceFromCamera * Math.tan((45 * Math.PI) / 360) * (16 / 9);
    const expectedScale =
      (expectedVisibleWidth * DEMO_WATERMARK_SCREEN_WIDTH_RATIO) / DEMO_WATERMARK_BASE_TEXT_WIDTH;
    expect(groupElement.scale.set).toHaveBeenCalledWith(
      expect.closeTo(expectedScale, 5),
      expect.closeTo(expectedScale, 5),
      1,
    );
  });
});
