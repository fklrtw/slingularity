import { useFrame, useThree } from '@react-three/fiber';
import type React from 'react';
import { useRef } from 'react';
import type { Mesh, PerspectiveCamera } from 'three';
import { Vector3 } from 'three';
import { APP_SUN_POS } from '../app.config';
import {
  CAMERA_CONFIG_ALIGNED,
  CAMERA_CONFIG_HELIOCENTRIC,
  CAMERA_CONFIG_SHIP,
  CAMERA_DIST_FALLBACK,
  CAMERA_FAR,
  CAMERA_FAR_DEPTH_MARGIN,
  CAMERA_FOV,
  CAMERA_LOOKAHEAD_ATMOSPHERE_MULTIPLIER,
  CAMERA_MAX_DIST,
  CAMERA_MAX_SMOOTHING_DELTA_SECONDS,
  CAMERA_SPEED_ZOOM_MAX_ADD_DIST,
  CAMERA_SPEED_ZOOM_MAX_VELOCITY,
  CAMERA_SPEED_ZOOM_MIN_VELOCITY,
  CAMERA_SPEED_ZOOM_SMOOTHING,
  CAMERA_TARGET_FRAME_FILL,
  CAMERA_TARGET_GUARANTEE_FILL,
  CAMERA_ZOOM_OUT_SMOOTHING,
} from '../camera.config';
import type { SystemRefData } from '../entities/solar-system';
import { useGameStore } from '../store';

/**
 * Telemetry snapshot describing an off-screen next mission target for the HUD edge indicator
 */
export interface OffscreenTargetIndicatorState {
  /** whether the next target is currently outside the visible viewport */
  visible: boolean;
  /** horizontal normalized device coordinate of the target in camera space */
  normalizedDeviceX: number;
  /** vertical normalized device coordinate of the target in camera space */
  normalizedDeviceY: number;
  /** screen-space angle in radians pointing from viewport center toward the target (0 = right, -PI/2 = up) */
  angleRadians: number;
  /** world distance from the Spaceship to the next target in game units */
  distance: number;
  /** whether the next target is the Target Portal rather than a planet */
  isPortal: boolean;
}

/**
 * Telemetry snapshot describing the Spaceship's projected position in camera space
 */
export interface SpaceshipScreenPositionState {
  /** whether the projected Spaceship position is valid for cockpit proximity fading */
  visible: boolean;
  /** horizontal normalized device coordinate in camera space (-1 = left, +1 = right) */
  normalizedDeviceX: number;
  /** vertical normalized device coordinate in camera space (-1 = bottom, +1 = top) */
  normalizedDeviceY: number;
}

/**
 * Properties for the useCameraEffects hook.
 */
export interface UseCameraEffectsProps {
  /** ref to the main spaceship mesh for position tracking */
  spaceshipRef: React.RefObject<Mesh | null>;
  /** shared mutable reference to the solar system state for planet tracking */
  systemRef: React.RefObject<SystemRefData>;
  /** optional shared mutable ref updated every frame with off-screen target indicator state */
  offscreenTargetRef?: React.RefObject<OffscreenTargetIndicatorState>;
  /** optional shared mutable ref updated every frame with Spaceship screen-space NDC */
  spaceshipScreenPositionRef?: React.RefObject<SpaceshipScreenPositionState>;
}

// --- Scratchpad for framing (to avoid GC pressure) ---
const _v1 = new Vector3();
const _v2 = new Vector3();
const _midpoint = new Vector3();
const _effectiveTarget = new Vector3();
const _targetCenter = new Vector3();
const _vUp = new Vector3();
const _interpolatedPortalPosition = new Vector3();
const _interpolatedNextTargetPosition = new Vector3();
const _interpolatedFollowingTargetPosition = new Vector3();

/** precomputed tangent of half the vertical field of view */
const CAMERA_TAN_HALF_FOV = Math.tan((CAMERA_FOV * Math.PI) / 360);

/**
 * Converts a 60 FPS per-frame lerp factor into a frame-rate-independent smoothing alpha
 *
 * Ensures camera glide speed stays identical across 30 Hz, 60 Hz, 120 Hz, and jittery frames
 * using exponential decay calibrated to a 1/60s baseline.
 * @param baseAlphaAtSixtyFps - smoothing factor tuned for a 60 FPS frame interval
 * @param deltaSeconds - elapsed wall-clock time since the previous rendered frame in seconds
 */
export function computeFrameRateIndependentAlpha(
  baseAlphaAtSixtyFps: number,
  deltaSeconds: number,
): number {
  if (baseAlphaAtSixtyFps >= 1) {
    return 1;
  }
  if (baseAlphaAtSixtyFps <= 0) {
    return 0;
  }

  const effectiveDeltaSeconds =
    Number.isFinite(deltaSeconds) && deltaSeconds > 0
      ? Math.min(deltaSeconds, CAMERA_MAX_SMOOTHING_DELTA_SECONDS)
      : 1 / 60;
  return 1 - (1 - baseAlphaAtSixtyFps) ** (effectiveDeltaSeconds * 60);
}

/**
 * Resolves a celestial body's render-interpolated world position without allocations
 * @param systemData - shared solar system simulation reference
 * @param planetIndex - index of the body in `systemData.planets`
 * @param targetVector - scratchpad vector written when interpolating between physics ticks
 */
function resolveInterpolatedBodyPosition(
  systemData: SystemRefData,
  planetIndex: number,
  targetVector: Vector3,
): Vector3 {
  const planet = systemData.planets[planetIndex];
  if (systemData.isFixedTimestepDriven && systemData.previousPlanetPositions?.[planetIndex]) {
    targetVector.lerpVectors(
      systemData.previousPlanetPositions[planetIndex],
      planet.position,
      systemData.physicsAlpha ?? 1,
    );
    return targetVector;
  }
  return planet.position;
}

/**
 * Computes extra camera Z distance based on the Spaceship's current absolute velocity
 *
 * Linearly maps velocity between CAMERA_SPEED_ZOOM_MIN_VELOCITY and
 * CAMERA_SPEED_ZOOM_MAX_VELOCITY onto [0, CAMERA_SPEED_ZOOM_MAX_ADD_DIST],
 * clamping both ends and ignoring non-finite values.
 * @param velocity - current absolute velocity of the Spaceship in game units per second
 */
function computeSpeedZoomOffset(velocity: number): number {
  // guard against missing/non-finite velocities and invalid configured bounds
  if (
    !Number.isFinite(velocity) ||
    CAMERA_SPEED_ZOOM_MAX_VELOCITY <= CAMERA_SPEED_ZOOM_MIN_VELOCITY
  ) {
    return 0;
  }

  // normalize velocity into the [0, 1] speed zoom range
  const velocityRange = CAMERA_SPEED_ZOOM_MAX_VELOCITY - CAMERA_SPEED_ZOOM_MIN_VELOCITY;
  const normalizedSpeed = Math.min(
    1,
    Math.max(0, (velocity - CAMERA_SPEED_ZOOM_MIN_VELOCITY) / velocityRange),
  );

  // scale normalized speed to extra camera distance
  return normalizedSpeed * CAMERA_SPEED_ZOOM_MAX_ADD_DIST;
}

/**
 * Computes the minimum camera Z distance required to keep a point inside the camera frustum
 *
 * Projects the offset between the target and camera center onto the camera's rotated
 * screen-space axes (right and up) so rotated camera modes remain accurately framed.
 * @param targetPosition - world position that must remain visible inside the frustum
 * @param cameraCenter - world XY point the camera looks directly at
 * @param cameraUp - unit camera up vector in the XY plane
 * @param cameraAspect - viewport width divided by height
 * @param tanHalfFov - tangent of half the vertical camera field of view
 * @param frameFill - fraction of each viewport half-extent the point is allowed to occupy
 */
function computeRequiredCameraDistance(
  targetPosition: Vector3,
  cameraCenter: Vector3,
  cameraUp: Vector3,
  cameraAspect: number,
  tanHalfFov: number,
  frameFill: number,
): number {
  // offset from camera focus center to the target in the ecliptic plane
  const deltaX = targetPosition.x - cameraCenter.x;
  const deltaY = targetPosition.y - cameraCenter.y;

  // project onto camera screen-space axes where right = (up.y, -up.x) and up = (up.x, up.y)
  const localHorizontalOffset = Math.abs(deltaX * cameraUp.y - deltaY * cameraUp.x);
  const localVerticalOffset = Math.abs(deltaX * cameraUp.x + deltaY * cameraUp.y);

  // convert projected offsets into required camera Z distance along each axis
  const horizontalRequiredDistance =
    localHorizontalOffset / (frameFill * tanHalfFov * cameraAspect);
  const verticalRequiredDistance = localVerticalOffset / (frameFill * tanHalfFov);

  return Math.max(horizontalRequiredDistance, verticalRequiredDistance);
}

/**
 * Clamps the desired camera focus center so the Spaceship stays in frame at maximum zoom-out
 *
 * Projects the offset from the Spaceship to the target focus center onto rotated camera axes,
 * clamping only the axes that exceed the visible half-extent at the maximum camera distance.
 * @param targetCenter - mutable world XY focus center to clamp in place
 * @param spaceshipPosition - world position of the player Spaceship
 * @param cameraUp - unit camera up vector in the XY plane
 * @param cameraAspect - viewport width divided by height
 * @param maxCameraDistance - maximum allowed camera Z distance
 * @param tanHalfFov - tangent of half the vertical camera field of view
 * @param frameFill - fraction of each viewport half-extent reserved for the Spaceship
 */
function clampTargetCenterToSpaceship(
  targetCenter: Vector3,
  spaceshipPosition: Vector3,
  cameraUp: Vector3,
  cameraAspect: number,
  maxCameraDistance: number,
  tanHalfFov: number,
  frameFill: number,
): void {
  // maximum allowed screen-space offset from focus center to the Spaceship at max zoom
  const maxLocalVerticalOffset = maxCameraDistance * tanHalfFov * frameFill;
  const maxLocalHorizontalOffset = maxLocalVerticalOffset * cameraAspect;

  // offset from the Spaceship to the desired focus center in the ecliptic plane
  const offsetX = targetCenter.x - spaceshipPosition.x;
  const offsetY = targetCenter.y - spaceshipPosition.y;

  // project onto camera screen-space axes where right = (up.y, -up.x) and up = (up.x, up.y)
  const localHorizontalOffset = offsetX * cameraUp.y - offsetY * cameraUp.x;
  const localVerticalOffset = offsetX * cameraUp.x + offsetY * cameraUp.y;

  // clamp only the axes that would push the Spaceship outside the frame margin
  const clampedHorizontalOffset = Math.max(
    -maxLocalHorizontalOffset,
    Math.min(maxLocalHorizontalOffset, localHorizontalOffset),
  );
  const clampedVerticalOffset = Math.max(
    -maxLocalVerticalOffset,
    Math.min(maxLocalVerticalOffset, localVerticalOffset),
  );

  // reconstruct clamped world XY focus center relative to the Spaceship
  targetCenter.x =
    spaceshipPosition.x + clampedHorizontalOffset * cameraUp.y + clampedVerticalOffset * cameraUp.x;
  targetCenter.y =
    spaceshipPosition.y - clampedHorizontalOffset * cameraUp.x + clampedVerticalOffset * cameraUp.y;
}

/**
 * Manages the dynamic framing and smooth movement of the main game camera
 *
 * It supports multiple modes:
 * - 'heliocentric': Adaptive framing of ship and next target.
 * - 'aligned': Fixed sun-portal vertical alignment with ship tracking.
 * - 'ship': Baseline zoom level following the ship that zooms out to keep the next target in frame.
 * @param props - hook properties including refs to the spaceship and solar system
 */
export function useCameraEffects({
  spaceshipRef,
  systemRef,
  offscreenTargetRef,
  spaceshipScreenPositionRef,
}: UseCameraEffectsProps) {
  const { camera } = useThree();
  const resetCounter = useGameStore((s) => s.resetCounter);
  const settings = useGameStore((s) => s.settings);

  // persistent refs for smooth interpolation across frames
  const smoothCenterRef = useRef(new Vector3());
  const smoothDistRef = useRef(CAMERA_DIST_FALLBACK);
  const smoothSpeedZoomOffsetRef = useRef(0);
  const smoothUpRef = useRef(new Vector3(0, 1, 0));
  const lastResetRef = useRef(resetCounter);

  useFrame((_state, delta) => {
    // ensure refs are in sync with the current store state
    if (!systemRef.current || systemRef.current.counter !== resetCounter) {
      return;
    }
    if (!spaceshipRef.current || spaceshipRef.current.userData.resetCounter !== resetCounter) {
      return;
    }

    const {
      annihilatedPlanets,
      gameOver,
      gameStarted,
      isDying,
      isFinishing,
      isLoadingLevel,
      lastPlanetIndex,
      orbitingPlanetIndex,
      portalPosition: storePortalPosition,
      velocity,
    } = useGameStore.getState();

    // prefer interpolated live portal ref over the 15 Hz throttled store snapshot
    const systemData = systemRef.current;
    let portalPosition: Vector3 = storePortalPosition;
    if (
      systemData.portalPosition &&
      (systemData.isFixedTimestepDriven || systemData.portalPosition.lengthSq() > 0)
    ) {
      if (systemData.isFixedTimestepDriven && systemData.previousPortalPosition) {
        _interpolatedPortalPosition.lerpVectors(
          systemData.previousPortalPosition,
          systemData.portalPosition,
          systemData.physicsAlpha ?? 1,
        );
        portalPosition = _interpolatedPortalPosition;
      } else {
        portalPosition = systemData.portalPosition;
      }
    }

    // snap immediately on level change to prevent panning from old position
    const isNewLevel = lastResetRef.current !== resetCounter;
    lastResetRef.current = resetCounter;

    const shipPosition = spaceshipRef.current.position;
    const shipDist = shipPosition.distanceTo(APP_SUN_POS);
    const planets = systemRef.current.planets;
    const cameraAspect = (camera as PerspectiveCamera).aspect || 1;

    // determine active config based on current camera mode
    const config =
      settings.cameraMode === 'ship'
        ? CAMERA_CONFIG_SHIP
        : settings.cameraMode === 'aligned'
          ? CAMERA_CONFIG_ALIGNED
          : CAMERA_CONFIG_HELIOCENTRIC;

    // identify the next target: either the next unvisited planet or the end portal
    let nextTargetPosition = portalPosition;
    let nextTargetIndex: number | null = null;
    let nextTargetPlanet: (typeof planets)[number] | null = null;

    if (!isFinishing) {
      const skipBuffer =
        'skipBuffer' in config ? config.skipBuffer : CAMERA_CONFIG_HELIOCENTRIC.skipBuffer;
      for (let planetIndex = 0; planetIndex < planets.length; planetIndex++) {
        const planet = planets[planetIndex];
        // skip sun, comets, annihilated planets, and planets already orbited or passed
        if (
          planet.isSun ||
          planet.isComet ||
          annihilatedPlanets.has(planetIndex) ||
          planetIndex === orbitingPlanetIndex ||
          (typeof lastPlanetIndex === 'number' && planetIndex <= lastPlanetIndex)
        ) {
          continue;
        }
        const planetDist = planet.position.distanceTo(APP_SUN_POS);
        // find first planet that is beyond the spaceship's current radial progress
        if (planetDist > shipDist - skipBuffer) {
          nextTargetPosition = resolveInterpolatedBodyPosition(
            systemData,
            planetIndex,
            _interpolatedNextTargetPosition,
          );
          nextTargetIndex = planetIndex;
          nextTargetPlanet = planet;
          break;
        }
      }

      // blend smoothly from the approached planet toward the following target near capture
      if (
        orbitingPlanetIndex === null &&
        nextTargetPlanet !== null &&
        nextTargetIndex !== null &&
        nextTargetPlanet.atmosphereRadius > 0
      ) {
        let followingTargetPosition = portalPosition;
        for (let planetIndex = nextTargetIndex + 1; planetIndex < planets.length; planetIndex++) {
          const candidatePlanet = planets[planetIndex];
          if (
            candidatePlanet.isSun ||
            candidatePlanet.isComet ||
            annihilatedPlanets.has(planetIndex)
          ) {
            continue;
          }
          followingTargetPosition = resolveInterpolatedBodyPosition(
            systemData,
            planetIndex,
            _interpolatedFollowingTargetPosition,
          );
          break;
        }

        const distanceToApproachedPlanet = shipPosition.distanceTo(nextTargetPosition);
        const blendStartDistance =
          nextTargetPlanet.atmosphereRadius * CAMERA_LOOKAHEAD_ATMOSPHERE_MULTIPLIER;
        const blendEndDistance = nextTargetPlanet.atmosphereRadius;

        if (
          followingTargetPosition &&
          blendStartDistance > blendEndDistance &&
          distanceToApproachedPlanet < blendStartDistance
        ) {
          const rawBlend = Math.min(
            1,
            Math.max(
              0,
              (blendStartDistance - distanceToApproachedPlanet) /
                (blendStartDistance - blendEndDistance),
            ),
          );
          const lookaheadBlend = rawBlend * rawBlend * (3 - 2 * rawBlend);
          _effectiveTarget.copy(nextTargetPosition).lerp(followingTargetPosition, lookaheadBlend);
          nextTargetPosition = _effectiveTarget;
        }
      }
    }

    // determine desired camera 'up' orientation before computing rotated framing distances
    const targetUp = _vUp.set(0, 1, 0);
    if (settings.cameraMode === 'aligned' && portalPosition) {
      // align 'up' with the portal direction
      targetUp.copy(portalPosition).sub(APP_SUN_POS).normalize();
      if (targetUp.lengthSq() < 0.01) {
        targetUp.set(0, 1, 0);
      }
    } else if (settings.cameraMode === 'ship' && spaceshipRef.current) {
      // align 'up' with the ship's own orientation (local 'up')
      targetUp.set(0, 1, 0).applyQuaternion(spaceshipRef.current.quaternion).normalize();
      if (targetUp.lengthSq() < 0.01) {
        targetUp.set(0, 1, 0);
      }
    }

    // compute midpoint between the spaceship and the next target
    if (nextTargetPosition) {
      _midpoint.copy(shipPosition).add(nextTargetPosition).multiplyScalar(0.5);
    } else {
      _midpoint.copy(shipPosition);
    }

    let targetDistance: number;

    if (settings.cameraMode === 'ship') {
      // centered strictly on the ship with rotation-invariant zoom-out for distant targets
      _targetCenter.copy(shipPosition);
      if (nextTargetPosition) {
        const distanceToTarget = shipPosition.distanceTo(nextTargetPosition);
        const minAspectScale = Math.min(1, cameraAspect);
        const requiredTargetDistance =
          distanceToTarget / (CAMERA_TARGET_FRAME_FILL * CAMERA_TAN_HALF_FOV * minAspectScale);
        targetDistance = Math.max(CAMERA_CONFIG_SHIP.dist, requiredTargetDistance);
      } else {
        targetDistance = CAMERA_CONFIG_SHIP.dist;
      }
    } else if (settings.cameraMode === 'aligned' && portalPosition) {
      // mode where sun-portal defines the 'North' axis
      const axis = _v1.copy(portalPosition).sub(APP_SUN_POS).normalize();

      // project the midpoint between ship and next target onto the sun-portal axis
      const midpointRelative = _v2.copy(_midpoint).sub(APP_SUN_POS);
      const projectionDist = midpointRelative.dot(axis);
      const posOnAxis = _v1.copy(axis).multiplyScalar(projectionDist).add(APP_SUN_POS);

      // determine deviation from the axis (the 'West-East' component)
      const perp = _v2.copy(_midpoint).sub(posOnAxis);

      // damp the deviation so the camera stays mostly locked to the axis
      _targetCenter.copy(posOnAxis).add(perp.multiplyScalar(CAMERA_CONFIG_ALIGNED.deviationFactor));

      // pull focus center toward the Spaceship if needed so it stays in frame at max zoom
      clampTargetCenterToSpaceship(
        _targetCenter,
        shipPosition,
        targetUp,
        cameraAspect,
        CAMERA_MAX_DIST,
        CAMERA_TAN_HALF_FOV,
        CAMERA_TARGET_FRAME_FILL,
      );

      // compute camera-space zoom distance required to fit both ship and next target
      const requiredShipDistance = computeRequiredCameraDistance(
        shipPosition,
        _targetCenter,
        targetUp,
        cameraAspect,
        CAMERA_TAN_HALF_FOV,
        CAMERA_TARGET_FRAME_FILL,
      );
      const requiredTargetDistance = nextTargetPosition
        ? computeRequiredCameraDistance(
            nextTargetPosition,
            _targetCenter,
            targetUp,
            cameraAspect,
            CAMERA_TAN_HALF_FOV,
            CAMERA_TARGET_FRAME_FILL,
          )
        : 0;
      targetDistance = Math.max(requiredShipDistance, requiredTargetDistance);
    } else {
      // default heliocentric behavior: center on midpoint between ship and next target
      _targetCenter.copy(_midpoint);

      // pull focus center toward the Spaceship if needed so it stays in frame at max zoom
      clampTargetCenterToSpaceship(
        _targetCenter,
        shipPosition,
        targetUp,
        cameraAspect,
        CAMERA_MAX_DIST,
        CAMERA_TAN_HALF_FOV,
        CAMERA_TARGET_FRAME_FILL,
      );

      const requiredShipDistance = computeRequiredCameraDistance(
        shipPosition,
        _targetCenter,
        targetUp,
        cameraAspect,
        CAMERA_TAN_HALF_FOV,
        CAMERA_TARGET_FRAME_FILL,
      );
      const requiredTargetDistance = nextTargetPosition
        ? computeRequiredCameraDistance(
            nextTargetPosition,
            _targetCenter,
            targetUp,
            cameraAspect,
            CAMERA_TAN_HALF_FOV,
            CAMERA_TARGET_FRAME_FILL,
          )
        : 0;
      targetDistance = Math.max(requiredShipDistance, requiredTargetDistance);
    }

    // sanity check for numerical stability
    if (Number.isNaN(targetDistance) || !Number.isFinite(targetDistance)) {
      targetDistance = CAMERA_DIST_FALLBACK;
    }

    // apply additive margin and minimum distance floor for non-ship modes
    if (settings.cameraMode !== 'ship' && 'minDist' in config && 'addDist' in config) {
      targetDistance = Math.max(targetDistance + config.addDist, config.minDist);
    }

    // independently lerp speed-based zoom offset so velocity changes glide without swinging
    const targetSpeedZoomOffset = computeSpeedZoomOffset(velocity);
    const speedZoomLerpAlpha = isNewLevel
      ? 1.0
      : computeFrameRateIndependentAlpha(CAMERA_SPEED_ZOOM_SMOOTHING, delta);
    smoothSpeedZoomOffsetRef.current +=
      (targetSpeedZoomOffset - smoothSpeedZoomOffsetRef.current) * speedZoomLerpAlpha;

    // zoom out further as the Spaceship travels faster across all camera modes
    targetDistance += smoothSpeedZoomOffsetRef.current;

    // enforce shared maximum zoom-out cap so gameplay remains legible
    targetDistance = Math.min(targetDistance, CAMERA_MAX_DIST);

    // apply frame-rate-independent smoothing interpolations
    const lerpAlpha = isNewLevel ? 1.0 : computeFrameRateIndependentAlpha(config.smoothing, delta);

    smoothCenterRef.current.lerp(_targetCenter, lerpAlpha);

    smoothUpRef.current.lerp(targetUp, lerpAlpha);
    if (smoothUpRef.current.lengthSq() < 1e-6) {
      smoothUpRef.current.copy(targetUp);
    }
    smoothUpRef.current.normalize();

    // compute containment floor against smoothed center/up to prevent target clipping
    let desiredDistance = targetDistance;
    if (nextTargetPosition) {
      const minimumGuaranteedDistance = computeRequiredCameraDistance(
        nextTargetPosition,
        smoothCenterRef.current,
        smoothUpRef.current,
        cameraAspect,
        CAMERA_TAN_HALF_FOV,
        CAMERA_TARGET_GUARANTEE_FILL,
      );
      if (Number.isFinite(minimumGuaranteedDistance)) {
        desiredDistance = Math.max(targetDistance, minimumGuaranteedDistance);
      }
    }

    // enforce shared maximum zoom-out cap after the containment floor
    desiredDistance = Math.min(desiredDistance, CAMERA_MAX_DIST);

    // use faster asymmetric zoom-out instead of a 1-frame snap when revealing a new target
    const zoomLerpAlpha = isNewLevel
      ? 1.0
      : computeFrameRateIndependentAlpha(
          desiredDistance > smoothDistRef.current
            ? Math.max(config.smoothing, CAMERA_ZOOM_OUT_SMOOTHING)
            : config.smoothing,
          delta,
        );
    smoothDistRef.current += (desiredDistance - smoothDistRef.current) * zoomLerpAlpha;
    smoothDistRef.current = Math.min(smoothDistRef.current, CAMERA_MAX_DIST);

    // sync camera position and orientation (top-down perspective)
    camera.position.set(
      smoothCenterRef.current.x,
      smoothCenterRef.current.y,
      smoothDistRef.current,
    );
    camera.up.copy(smoothUpRef.current);
    camera.lookAt(smoothCenterRef.current.x, smoothCenterRef.current.y, 0);

    // dynamically expand the camera far plane as a safety net against clipping
    const perspectiveCamera = camera as PerspectiveCamera;
    const requiredFarPlane = Math.max(CAMERA_FAR, smoothDistRef.current + CAMERA_FAR_DEPTH_MARGIN);
    if (typeof perspectiveCamera.far === 'number' && perspectiveCamera.far !== requiredFarPlane) {
      perspectiveCamera.far = requiredFarPlane;
      if (typeof perspectiveCamera.updateProjectionMatrix === 'function') {
        perspectiveCamera.updateProjectionMatrix();
      }
    }

    // publish off-screen next target telemetry without triggering React re-renders
    if (offscreenTargetRef?.current) {
      const indicatorState = offscreenTargetRef.current;
      if (!nextTargetPosition || !gameStarted || isLoadingLevel || gameOver || isFinishing) {
        indicatorState.visible = false;
      } else {
        const deltaX = nextTargetPosition.x - smoothCenterRef.current.x;
        const deltaY = nextTargetPosition.y - smoothCenterRef.current.y;
        const localHorizontalOffset =
          deltaX * smoothUpRef.current.y - deltaY * smoothUpRef.current.x;
        const localVerticalOffset = deltaX * smoothUpRef.current.x + deltaY * smoothUpRef.current.y;

        const halfHeight = smoothDistRef.current * CAMERA_TAN_HALF_FOV;
        const halfWidth = halfHeight * cameraAspect;
        const normalizedDeviceX = halfWidth > 0 ? localHorizontalOffset / halfWidth : 0;
        const normalizedDeviceY = halfHeight > 0 ? localVerticalOffset / halfHeight : 0;

        indicatorState.normalizedDeviceX = normalizedDeviceX;
        indicatorState.normalizedDeviceY = normalizedDeviceY;
        indicatorState.visible = Math.abs(normalizedDeviceX) > 1 || Math.abs(normalizedDeviceY) > 1;
        indicatorState.angleRadians = Math.atan2(-normalizedDeviceY, normalizedDeviceX);
        indicatorState.distance = shipPosition.distanceTo(nextTargetPosition);
        indicatorState.isPortal = nextTargetPlanet === null;
      }
    }

    // publish Spaceship screen-space NDC for cockpit proximity fading without React re-renders
    if (spaceshipScreenPositionRef?.current) {
      const spaceshipScreenState = spaceshipScreenPositionRef.current;
      if (!gameStarted || isLoadingLevel || isDying || isFinishing || gameOver) {
        spaceshipScreenState.visible = false;
      } else {
        const spaceshipDeltaX = shipPosition.x - smoothCenterRef.current.x;
        const spaceshipDeltaY = shipPosition.y - smoothCenterRef.current.y;
        const spaceshipLocalHorizontalOffset =
          spaceshipDeltaX * smoothUpRef.current.y - spaceshipDeltaY * smoothUpRef.current.x;
        const spaceshipLocalVerticalOffset =
          spaceshipDeltaX * smoothUpRef.current.x + spaceshipDeltaY * smoothUpRef.current.y;

        const halfHeight = smoothDistRef.current * CAMERA_TAN_HALF_FOV;
        const halfWidth = halfHeight * cameraAspect;
        spaceshipScreenState.normalizedDeviceX =
          halfWidth > 0 ? spaceshipLocalHorizontalOffset / halfWidth : 0;
        spaceshipScreenState.normalizedDeviceY =
          halfHeight > 0 ? spaceshipLocalVerticalOffset / halfHeight : 0;
        spaceshipScreenState.visible = true;
      }
    }
  }, -1);
}
