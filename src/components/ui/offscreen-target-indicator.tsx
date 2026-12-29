import type React from 'react';
import { useEffect, useRef } from 'react';
import type { OffscreenTargetIndicatorState } from '../../hooks/use-camera-effects';
import {
  OFFSCREEN_TARGET_BOTTOM_MARGIN_PX,
  OFFSCREEN_TARGET_COMPACT_DISTANCE_THRESHOLD,
  OFFSCREEN_TARGET_EDGE_MARGIN_X_PX,
  OFFSCREEN_TARGET_TOP_MARGIN_PX,
} from './offscreen-target-indicator.config';
import './offscreen-target-indicator.css';

/**
 * Properties for the OffscreenTargetIndicator component
 */
export interface OffscreenTargetIndicatorProps {
  /** shared mutable ref populated by useCameraEffects with off-screen target telemetry */
  offscreenTargetRef: React.RefObject<OffscreenTargetIndicatorState>;
}

/**
 * Computed viewport placement and chevron angle for the off-screen target indicator
 */
export interface OffscreenIndicatorScreenPosition {
  /** horizontal viewport coordinate in pixels */
  x: number;
  /** vertical viewport coordinate in pixels */
  y: number;
  /** rotation angle in degrees matching CSS transform coordinates (0 = right, 90 = down) */
  angleDegrees: number;
}

/**
 * Formats a world distance into a compact cockpit telemetry string
 * @param distance - world distance from the Spaceship to the target in game units
 */
export function formatOffscreenTargetDistance(distance: number): string {
  const safeDistance = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  if (safeDistance >= OFFSCREEN_TARGET_COMPACT_DISTANCE_THRESHOLD) {
    return `${(safeDistance / 1000).toFixed(1)}K`;
  }
  return `${Math.round(safeDistance)}`;
}

/**
 * Projects a direction ray from the viewport center onto the inset HUD boundary rectangle
 * @param normalizedDeviceX - target horizontal normalized device coordinate in camera space
 * @param normalizedDeviceY - target vertical normalized device coordinate in camera space
 * @param viewportWidth - current viewport width in pixels
 * @param viewportHeight - current viewport height in pixels
 */
export function computeOffscreenIndicatorScreenPosition(
  normalizedDeviceX: number,
  normalizedDeviceY: number,
  viewportWidth: number,
  viewportHeight: number,
): OffscreenIndicatorScreenPosition {
  // convert camera-space vertical coordinate (+up) into CSS screen space (+down)
  const directionX = normalizedDeviceX;
  const directionY = -normalizedDeviceY;
  const angleDegrees = (Math.atan2(directionY, directionX) * 180) / Math.PI;

  // inset bounds clearing the top cockpit bar and bottom controls
  const centerX = viewportWidth * 0.5;
  const centerY = viewportHeight * 0.5;
  const minX = Math.min(OFFSCREEN_TARGET_EDGE_MARGIN_X_PX, centerX);
  const maxX = Math.max(viewportWidth - OFFSCREEN_TARGET_EDGE_MARGIN_X_PX, centerX);
  const minY = Math.min(OFFSCREEN_TARGET_TOP_MARGIN_PX, centerY);
  const maxY = Math.max(viewportHeight - OFFSCREEN_TARGET_BOTTOM_MARGIN_PX, centerY);

  // find the smallest positive ray parameter intersecting one of the four inset edges
  let rayScale = Number.POSITIVE_INFINITY;
  if (directionX > 1e-6) {
    rayScale = Math.min(rayScale, (maxX - centerX) / directionX);
  } else if (directionX < -1e-6) {
    rayScale = Math.min(rayScale, (minX - centerX) / directionX);
  }
  if (directionY > 1e-6) {
    rayScale = Math.min(rayScale, (maxY - centerY) / directionY);
  } else if (directionY < -1e-6) {
    rayScale = Math.min(rayScale, (minY - centerY) / directionY);
  }

  if (!Number.isFinite(rayScale)) {
    return { x: centerX, y: minY, angleDegrees };
  }

  const clampedX = Math.max(minX, Math.min(maxX, centerX + directionX * rayScale));
  const clampedY = Math.max(minY, Math.min(maxY, centerY + directionY * rayScale));

  return { x: clampedX, y: clampedY, angleDegrees };
}

/**
 * OffscreenTargetIndicator component
 *
 * Displays a delicate cockpit edge chevron and compact distance readout pointing toward
 * the next mission target whenever it is outside the viewport. Updates DOM nodes imperatively
 * via requestAnimationFrame to avoid per-frame React re-renders.
 * @param props - component properties containing the shared off-screen target telemetry ref
 */
export function OffscreenTargetIndicator({ offscreenTargetRef }: OffscreenTargetIndicatorProps) {
  const indicatorRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<SVGSVGElement>(null);
  const distanceRef = useRef<HTMLSpanElement>(null);
  const lastDistanceTextRef = useRef('');

  useEffect(() => {
    let animationFrameId = 0;
    let viewportWidth = window.innerWidth;
    let viewportHeight = window.innerHeight;
    let lastVisible: boolean | null = null;
    let lastIsPortal: boolean | null = null;
    let lastIndicatorTransform = '';
    let lastChevronTransform = '';

    // cache viewport dimensions on resize so the frame loop never triggers forced layout
    const handleResize = () => {
      viewportWidth = window.innerWidth;
      viewportHeight = window.innerHeight;
    };
    window.addEventListener('resize', handleResize);

    const updateIndicator = () => {
      const indicatorElement = indicatorRef.current;
      const chevronElement = chevronRef.current;
      const distanceElement = distanceRef.current;
      const targetState = offscreenTargetRef.current;

      if (indicatorElement && chevronElement && distanceElement && targetState) {
        if (targetState.visible !== lastVisible) {
          indicatorElement.classList.toggle('is-visible', targetState.visible);
          lastVisible = targetState.visible;
        }
        if (targetState.isPortal !== lastIsPortal) {
          indicatorElement.classList.toggle('is-portal', targetState.isPortal);
          lastIsPortal = targetState.isPortal;
        }

        if (targetState.visible) {
          const { x, y, angleDegrees } = computeOffscreenIndicatorScreenPosition(
            targetState.normalizedDeviceX,
            targetState.normalizedDeviceY,
            viewportWidth,
            viewportHeight,
          );
          const nextIndicatorTransform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
          if (nextIndicatorTransform !== lastIndicatorTransform) {
            indicatorElement.style.transform = nextIndicatorTransform;
            lastIndicatorTransform = nextIndicatorTransform;
          }

          const nextChevronTransform = `rotate(${angleDegrees.toFixed(1)}deg)`;
          if (nextChevronTransform !== lastChevronTransform) {
            chevronElement.style.transform = nextChevronTransform;
            lastChevronTransform = nextChevronTransform;
          }

          // avoid unnecessary DOM text mutations when the formatted readout is unchanged
          const formattedDistance = formatOffscreenTargetDistance(targetState.distance);
          if (formattedDistance !== lastDistanceTextRef.current) {
            lastDistanceTextRef.current = formattedDistance;
            distanceElement.textContent = formattedDistance;
          }
        }
      }

      animationFrameId = window.requestAnimationFrame(updateIndicator);
    };

    animationFrameId = window.requestAnimationFrame(updateIndicator);
    return () => {
      window.cancelAnimationFrame(animationFrameId);
      window.removeEventListener('resize', handleResize);
    };
  }, [offscreenTargetRef]);

  return (
    <div className="offscreen-target-overlay" aria-hidden="true">
      <div
        ref={indicatorRef}
        className="offscreen-target-indicator"
        data-testid="offscreen-target-indicator"
      >
        <svg
          ref={chevronRef}
          className="offscreen-target-chevron"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M5 4L19 12L5 20L9 12L5 4Z"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinejoin="miter"
            fill="currentColor"
            fillOpacity="0.22"
          />
        </svg>
        <span
          ref={distanceRef}
          className="offscreen-target-distance"
          data-testid="offscreen-target-distance"
        />
      </div>
    </div>
  );
}
