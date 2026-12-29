import { render, screen } from '@testing-library/react';
import type { RefObject } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OffscreenTargetIndicatorState } from '../../hooks/use-camera-effects';
import {
  computeOffscreenIndicatorScreenPosition,
  formatOffscreenTargetDistance,
  OffscreenTargetIndicator,
} from './offscreen-target-indicator';
import {
  OFFSCREEN_TARGET_BOTTOM_MARGIN_PX,
  OFFSCREEN_TARGET_EDGE_MARGIN_X_PX,
  OFFSCREEN_TARGET_TOP_MARGIN_PX,
} from './offscreen-target-indicator.config';

describe('OffscreenTargetIndicator', () => {
  let animationFrameCallback: FrameRequestCallback | null = null;

  beforeEach(() => {
    animationFrameCallback = null;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      animationFrameCallback = callback;
      return 1;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should format distances cleanly with compact thousands notation', () => {
    expect(formatOffscreenTargetDistance(0)).toBe('0');
    expect(formatOffscreenTargetDistance(450.6)).toBe('451');
    expect(formatOffscreenTargetDistance(999)).toBe('999');
    expect(formatOffscreenTargetDistance(1840)).toBe('1.8K');
    expect(formatOffscreenTargetDistance(Number.NaN)).toBe('0');
  });

  it('should pin indicator coordinates to each viewport edge with HUD clearance', () => {
    const viewportWidth = 1000;
    const viewportHeight = 800;

    // target directly right
    const right = computeOffscreenIndicatorScreenPosition(2, 0, viewportWidth, viewportHeight);
    expect(right.x).toBeCloseTo(viewportWidth - OFFSCREEN_TARGET_EDGE_MARGIN_X_PX, 2);
    expect(right.y).toBeCloseTo(viewportHeight * 0.5, 2);
    expect(right.angleDegrees).toBeCloseTo(0, 2);

    // target directly left
    const left = computeOffscreenIndicatorScreenPosition(-2, 0, viewportWidth, viewportHeight);
    expect(left.x).toBeCloseTo(OFFSCREEN_TARGET_EDGE_MARGIN_X_PX, 2);
    expect(left.y).toBeCloseTo(viewportHeight * 0.5, 2);
    expect(Math.abs(left.angleDegrees)).toBeCloseTo(180, 2);

    // target directly up (+Y in camera space) clears the top HUD canopy bar
    const top = computeOffscreenIndicatorScreenPosition(0, 2, viewportWidth, viewportHeight);
    expect(top.x).toBeCloseTo(viewportWidth * 0.5, 2);
    expect(top.y).toBeCloseTo(OFFSCREEN_TARGET_TOP_MARGIN_PX, 2);
    expect(top.angleDegrees).toBeCloseTo(-90, 2);

    // target directly down (-Y in camera space) clears bottom controls
    const bottom = computeOffscreenIndicatorScreenPosition(0, -2, viewportWidth, viewportHeight);
    expect(bottom.x).toBeCloseTo(viewportWidth * 0.5, 2);
    expect(bottom.y).toBeCloseTo(viewportHeight - OFFSCREEN_TARGET_BOTTOM_MARGIN_PX, 2);
    expect(bottom.angleDegrees).toBeCloseTo(90, 2);
  });

  it('should imperatively update visibility, portal styling, and distance readout', () => {
    const offscreenTargetRef = {
      current: {
        visible: true,
        normalizedDeviceX: 2.5,
        normalizedDeviceY: 0,
        angleRadians: 0,
        distance: 2450,
        isPortal: false,
      },
    } as RefObject<OffscreenTargetIndicatorState>;

    render(<OffscreenTargetIndicator offscreenTargetRef={offscreenTargetRef} />);
    const indicatorElement = screen.getByTestId('offscreen-target-indicator');
    const distanceElement = screen.getByTestId('offscreen-target-distance');

    // run first frame for an off-screen planet
    expect(animationFrameCallback).not.toBeNull();
    animationFrameCallback?.(16);
    expect(indicatorElement.classList.contains('is-visible')).toBe(true);
    expect(indicatorElement.classList.contains('is-portal')).toBe(false);
    expect(distanceElement.textContent).toBe('2.5K');

    // switch to an off-screen Target Portal
    offscreenTargetRef.current.isPortal = true;
    offscreenTargetRef.current.distance = 640;
    animationFrameCallback?.(32);
    expect(indicatorElement.classList.contains('is-portal')).toBe(true);
    expect(distanceElement.textContent).toBe('640');

    // hide when target returns on screen
    offscreenTargetRef.current.visible = false;
    animationFrameCallback?.(48);
    expect(indicatorElement.classList.contains('is-visible')).toBe(false);
  });

  it('should cache viewport dimensions and skip redundant DOM writes on unchanged frames', () => {
    const innerWidthGetter = vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1000);
    const offscreenTargetRef = {
      current: {
        visible: true,
        normalizedDeviceX: 2.0,
        normalizedDeviceY: 0,
        angleRadians: 0,
        distance: 500,
        isPortal: false,
      },
    } as RefObject<OffscreenTargetIndicatorState>;

    render(<OffscreenTargetIndicator offscreenTargetRef={offscreenTargetRef} />);
    const indicatorElement = screen.getByTestId('offscreen-target-indicator');
    const toggleSpy = vi.spyOn(indicatorElement.classList, 'toggle');
    const transformSetterSpy = vi.spyOn(indicatorElement.style, 'transform', 'set');

    const readsAfterMount = innerWidthGetter.mock.calls.length;
    animationFrameCallback?.(16);
    animationFrameCallback?.(32);
    animationFrameCallback?.(48);

    expect(innerWidthGetter.mock.calls.length).toBe(readsAfterMount);
    expect(toggleSpy).toHaveBeenCalledTimes(2); // is-visible + is-portal once each
    expect(transformSetterSpy).toHaveBeenCalledTimes(1);
  });
});
