import type chroma from 'chroma-js';
import type { Scale } from 'chroma-js';
import { useEffect } from 'react';
import { type Mesh, Vector3 } from 'three';
import { APP_SUN_POS } from '../app.config';
import {
  HUD_COCKPIT_PROXIMITY_FADE_DISTANCE_PX,
  HUD_COCKPIT_PROXIMITY_MIN_OPACITY,
  HUD_DEBUG_UPDATE_INTERVAL_MS,
  HUD_TELEMETRY_UPDATE_INTERVAL_MS,
  HUD_VELOCITY_ARC_LENGTH,
} from '../components/ui/hud.config';
import { DIFFICULTY_SCORING_SCORE_CRITICAL_THRESHOLD } from '../difficulty.config';
import type { CelestialBodyData } from '../entities/planet';
import type { SystemRefData } from '../entities/solar-system';
import { SOLAR_SYSTEM_VELOCITY_MAX } from '../entities/solar-system.config';
import { useGameStore } from '../store';
import type { SpaceshipScreenPositionState } from './use-camera-effects';
import type { RenderStatsSnapshot } from './use-render-stats';
import { getSunColor } from './use-sun-effects';

/**
 * Cached bounding rectangle of the top cockpit bar in viewport pixels
 */
export interface CockpitBoundingRect {
  /** left edge coordinate in viewport pixels */
  left: number;
  /** right edge coordinate in viewport pixels */
  right: number;
  /** top edge coordinate in viewport pixels */
  top: number;
  /** bottom edge coordinate in viewport pixels */
  bottom: number;
  /** element width in viewport pixels */
  width: number;
  /** element height in viewport pixels */
  height: number;
}

/**
 * Computes the top cockpit bar opacity based on Spaceship screen-space proximity
 * @param spaceshipScreenPosition - projected Spaceship NDC state from useCameraEffects
 * @param cockpitRect - cached viewport bounding rectangle for the cockpit bar
 * @param viewportWidth - current viewport width in pixels
 * @param viewportHeight - current viewport height in pixels
 */
export function computeCockpitBarOpacity(
  spaceshipScreenPosition: SpaceshipScreenPositionState | null | undefined,
  cockpitRect: CockpitBoundingRect | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
): number {
  if (
    !spaceshipScreenPosition?.visible ||
    !cockpitRect ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    cockpitRect.width <= 0 ||
    cockpitRect.height <= 0 ||
    HUD_COCKPIT_PROXIMITY_FADE_DISTANCE_PX <= 0 ||
    !Number.isFinite(spaceshipScreenPosition.normalizedDeviceX) ||
    !Number.isFinite(spaceshipScreenPosition.normalizedDeviceY)
  ) {
    return 1;
  }

  // map normalized device coordinates into viewport pixel coordinates
  const spaceshipViewportX =
    (spaceshipScreenPosition.normalizedDeviceX * 0.5 + 0.5) * viewportWidth;
  const spaceshipViewportY =
    (0.5 - spaceshipScreenPosition.normalizedDeviceY * 0.5) * viewportHeight;

  // clamp onto the cockpit bar rectangle to compute shortest distance to its bounds
  const closestHorizontalPoint = Math.min(
    cockpitRect.right,
    Math.max(cockpitRect.left, spaceshipViewportX),
  );
  const closestVerticalPoint = Math.min(
    cockpitRect.bottom,
    Math.max(cockpitRect.top, spaceshipViewportY),
  );
  const distanceToCockpitBar = Math.hypot(
    spaceshipViewportX - closestHorizontalPoint,
    spaceshipViewportY - closestVerticalPoint,
  );

  // apply smoothstep easing from minimum opacity inside the bar to full opacity past the fade zone
  const normalizedDistance = Math.min(
    1,
    Math.max(0, distanceToCockpitBar / HUD_COCKPIT_PROXIMITY_FADE_DISTANCE_PX),
  );
  const easedFactor = normalizedDistance * normalizedDistance * (3 - 2 * normalizedDistance);
  return HUD_COCKPIT_PROXIMITY_MIN_OPACITY + (1 - HUD_COCKPIT_PROXIMITY_MIN_OPACITY) * easedFactor;
}

/**
 * Properties for the useHudEffects hook
 */
export interface UseHudEffectsProps {
  /** Reference to the solar system simulation data */
  systemRef?: React.RefObject<SystemRefData>;
  /** Reference to the player Spaceship mesh */
  spaceshipRef?: React.RefObject<Mesh | null>;
  /** Optional reference to per-frame WebGL renderer statistics for debug telemetry */
  renderStatsRef?: React.RefObject<RenderStatsSnapshot>;
  /** Optional reference to the Spaceship's projected screen-space NDC for cockpit fading */
  spaceshipScreenPositionRef?: React.RefObject<SpaceshipScreenPositionState>;
  /** Color scale interpolating score from critical danger to healthy highlight */
  scoreColorScale: chroma.Scale;
  /** Color scale interpolating sun expansion from yellow to critical red */
  sunColorScale: Scale;
  /** Color scale interpolating velocity from blue to green to yellow to red */
  velocityColorScale: Scale;
  /** Collection of DOM references mutated imperatively inside the animation frame loop */
  domRefs: {
    scoreRef: React.RefObject<HTMLDivElement | null>;
    distanceRef: React.RefObject<HTMLDivElement | null>;
    sunBarRef: React.RefObject<HTMLDivElement | null>;
    planetMarkersRef?: React.RefObject<HTMLDivElement | null>;
    spaceshipMarkerRef: React.RefObject<HTMLDivElement | null>;
    velocityArcRef: React.RefObject<SVGPathElement | null>;
    velocityTextRef: React.RefObject<HTMLDivElement | null>;
    framesPerSecondRef: React.RefObject<HTMLDivElement | null>;
    debugRef: React.RefObject<HTMLDivElement | null>;
    cockpitBarRef?: React.RefObject<HTMLElement | null>;
  };
}

// reusable fallback origin vector to avoid per-frame allocations
const zeroVector = new Vector3(0, 0, 0);

/**
 * Cached DOM entry for a single planet marker on the sun expansion gauge
 */
interface PlanetMarkerEntry {
  /** index of the planet inside systemRef.current.planets */
  planetIndex: number;
  /** DOM node rendered inside the planet markers container */
  element: HTMLDivElement;
  /** last applied horizontal percentage to skip redundant style writes */
  lastLeftPercent: number;
  /** last applied annihilation state to skip redundant class toggles */
  lastAnnihilated: boolean;
}

/**
 * Manages high-frequency UI updates for the HUD
 *
 * Uses requestAnimationFrame to perform imperative DOM mutations, bypassing
 * React's render cycle for performance-critical telemetry such as score,
 * distance traveled, velocity arc progress, and sun expansion.
 * @param props - Hook properties including DOM refs and color scales
 */
export function useHudEffects({
  systemRef,
  spaceshipRef,
  renderStatsRef,
  spaceshipScreenPositionRef,
  scoreColorScale,
  sunColorScale,
  velocityColorScale,
  domRefs,
}: UseHudEffectsProps) {
  useEffect(() => {
    let frameCount = 0;
    let lastFramesPerSecondTime = performance.now();
    let lastTelemetryUpdateTime = Number.NEGATIVE_INFINITY;
    let lastDebugUpdateTime = Number.NEGATIVE_INFINITY;
    let animationFrameId: number;
    let currentFramesPerSecond = 0;
    let lastCockpitOpacity = 1;
    let cachedCockpitRect: CockpitBoundingRect | null = null;
    let cachedViewportWidth = window.innerWidth;
    let cachedViewportHeight = window.innerHeight;
    let previousPlanetsReference: CelestialBodyData[] | null = null;
    let planetMarkerEntries: PlanetMarkerEntry[] = [];
    let lastScoreText = '';
    let lastScoreColor = '';
    let lastScoreShadow = '';
    let lastDistanceText = '';
    let lastSunScaleRatio = Number.NaN;
    let lastSunColor = '';
    let lastSpaceshipPercent = Number.NaN;
    let lastSpaceshipVisible: boolean | null = null;
    let lastVelocityText = '';
    let lastVelocityColor = '';
    let lastStrokeDashoffset = Number.NaN;

    const {
      scoreRef,
      distanceRef,
      sunBarRef,
      planetMarkersRef,
      spaceshipMarkerRef,
      velocityArcRef,
      velocityTextRef,
      framesPerSecondRef,
      debugRef,
      cockpitBarRef,
    } = domRefs;

    // measure and cache cockpit bar bounds and viewport size to avoid forcing layout in the frame loop
    const measureCockpitBarRect = () => {
      cachedViewportWidth = window.innerWidth;
      cachedViewportHeight = window.innerHeight;
      const cockpitBarElement = cockpitBarRef?.current;
      if (!cockpitBarElement) {
        cachedCockpitRect = null;
        return;
      }
      const rect = cockpitBarElement.getBoundingClientRect();
      cachedCockpitRect = {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };

    measureCockpitBarRect();
    window.addEventListener('resize', measureCockpitBarRect);

    const updateHudFrame = (now: number) => {
      // update frames-per-second counter once per second
      frameCount++;
      if (now > lastFramesPerSecondTime + 1000) {
        currentFramesPerSecond = Math.round((frameCount * 1000) / (now - lastFramesPerSecondTime));
        if (framesPerSecondRef.current) {
          framesPerSecondRef.current.textContent = `fps: ${currentFramesPerSecond}`;
        }
        lastFramesPerSecondTime = now;
        frameCount = 0;
      }

      // access store directly to avoid triggering React re-renders
      const state = useGameStore.getState();

      // throttle numeric readouts, gauges, and markers to ~15 Hz to reduce DOM layout/paint overhead
      if (now - lastTelemetryUpdateTime >= HUD_TELEMETRY_UPDATE_INTERVAL_MS) {
        lastTelemetryUpdateTime = now;

        // update score value, critical color, and glow intensity only when changed
        if (scoreRef.current) {
          const nextScoreText = state.score.integerValue().toString();
          if (nextScoreText !== lastScoreText) {
            scoreRef.current.textContent = nextScoreText;
            lastScoreText = nextScoreText;
          }

          const scoreValue = state.score.toNumber();
          const scoreRatio = Math.min(
            1,
            Math.max(0, scoreValue / DIFFICULTY_SCORING_SCORE_CRITICAL_THRESHOLD),
          );
          const scoreColor = scoreColorScale(scoreRatio).hex();
          if (scoreColor !== lastScoreColor) {
            scoreRef.current.style.color = scoreColor;
            lastScoreColor = scoreColor;
          }
          const scoreShadow = `0 0 ${10 + (1 - scoreRatio) * 10}px ${scoreColor}`;
          if (scoreShadow !== lastScoreShadow) {
            scoreRef.current.style.textShadow = scoreShadow;
            lastScoreShadow = scoreShadow;
          }
        }

        // update traveled distance odometer readout only when the integer value changes
        if (distanceRef.current) {
          const nextDistanceText = `${Math.floor(state.distanceTraveled)}u`;
          if (nextDistanceText !== lastDistanceText) {
            distanceRef.current.textContent = nextDistanceText;
            lastDistanceText = nextDistanceText;
          }
        }

        // use live portal distance when initialized so the sun gauge hits 100% at consumption
        const livePortalDistance =
          state.isPortalInitialized && state.portalPosition
            ? state.portalPosition.distanceTo(APP_SUN_POS)
            : 0;
        const effectivePortalDistance =
          livePortalDistance > 0 ? livePortalDistance : state.lastPlanetDist;

        // update sun expansion hazard bar via compositor-only scaleX transform
        if (sunBarRef.current) {
          const sunExpansionPercent = Math.min(
            100,
            Math.max(0, (state.sunRadius / effectivePortalDistance) * 100),
          );
          const sunExpansionRatio = sunExpansionPercent / 100;
          if (
            Number.isNaN(lastSunScaleRatio) ||
            Math.abs(sunExpansionRatio - lastSunScaleRatio) >= 0.0005
          ) {
            sunBarRef.current.style.transform = `scaleX(${sunExpansionRatio.toFixed(4)})`;
            lastSunScaleRatio = sunExpansionRatio;
          }

          const sunColor = getSunColor(sunExpansionPercent, sunColorScale);
          if (sunColor !== lastSunColor) {
            sunBarRef.current.style.background = sunColor;
            sunBarRef.current.style.boxShadow = `0 0 10px ${sunColor}`;
            lastSunColor = sunColor;
          }
        }

        // update Spaceship position marker via compositor-only translateX transform
        if (spaceshipMarkerRef.current) {
          const shouldShowSpaceshipMarker = state.distToSun <= effectivePortalDistance;
          if (shouldShowSpaceshipMarker) {
            const spaceshipPercent = Math.min(
              100,
              Math.max(0, (state.distToSun / effectivePortalDistance) * 100),
            );
            if (
              Number.isNaN(lastSpaceshipPercent) ||
              Math.abs(spaceshipPercent - lastSpaceshipPercent) >= 0.05
            ) {
              spaceshipMarkerRef.current.style.transform = `translateX(${spaceshipPercent.toFixed(2)}%)`;
              lastSpaceshipPercent = spaceshipPercent;
            }
          }
          if (shouldShowSpaceshipMarker !== lastSpaceshipVisible) {
            spaceshipMarkerRef.current.style.display = shouldShowSpaceshipMarker ? 'block' : 'none';
            lastSpaceshipVisible = shouldShowSpaceshipMarker;
          }
        }

        // update per-planet position markers along the sun expansion gauge
        if (planetMarkersRef?.current) {
          const planets = systemRef?.current?.planets ?? null;

          // rebuild marker DOM nodes only when the level planet array reference changes
          if (planets !== previousPlanetsReference) {
            planetMarkersRef.current.replaceChildren();
            planetMarkerEntries = [];

            if (planets) {
              for (let planetIndex = 0; planetIndex < planets.length; planetIndex++) {
                const planet = planets[planetIndex];
                // exclude the sun and Comets so only mission planets appear on the gauge
                if (!planet.isPlanet) {
                  continue;
                }

                const markerElement = document.createElement('div');
                markerElement.className = 'hud-planet-marker';
                markerElement.dataset.planetIndex = String(planetIndex);
                if (planet.color) {
                  markerElement.style.setProperty('--marker-color', planet.color);
                }

                planetMarkersRef.current.appendChild(markerElement);
                planetMarkerEntries.push({
                  planetIndex,
                  element: markerElement,
                  lastLeftPercent: Number.NaN,
                  lastAnnihilated: false,
                });
              }
            }

            previousPlanetsReference = planets;
          }

          // sync each marker's horizontal position and annihilation opacity
          for (let entryIndex = 0; entryIndex < planetMarkerEntries.length; entryIndex++) {
            const markerEntry = planetMarkerEntries[entryIndex];
            const planet = planets?.[markerEntry.planetIndex];

            if (!planet || effectivePortalDistance <= 0) {
              markerEntry.element.style.display = 'none';
              continue;
            }

            const planetDistance = planet.position.distanceTo(APP_SUN_POS);
            const planetPercent = Math.min(
              100,
              Math.max(0, (planetDistance / effectivePortalDistance) * 100),
            );
            markerEntry.element.style.display = 'block';

            if (
              Number.isNaN(markerEntry.lastLeftPercent) ||
              Math.abs(planetPercent - markerEntry.lastLeftPercent) >= 0.05
            ) {
              markerEntry.element.style.transform = `translateX(${planetPercent.toFixed(2)}%)`;
              markerEntry.lastLeftPercent = planetPercent;
            }

            const isAnnihilated = Boolean(state.annihilatedPlanets?.has(markerEntry.planetIndex));
            if (isAnnihilated !== markerEntry.lastAnnihilated) {
              markerEntry.element.classList.toggle('hud-planet-marker--annihilated', isAnnihilated);
              markerEntry.lastAnnihilated = isAnnihilated;
            }
          }
        }

        // compute velocity ratio and spectrum color once for arc glow and numeric readout
        const velocityPercent = Math.min(
          100,
          Math.max(0, (state.velocity / SOLAR_SYSTEM_VELOCITY_MAX) * 100),
        );
        const velocityColor = velocityColorScale(velocityPercent / 100).hex();

        // update SVG semicircle velocity arc dial progress and glow color only when changed
        if (velocityArcRef.current) {
          const strokeDashoffset = HUD_VELOCITY_ARC_LENGTH * (1 - velocityPercent / 100);
          if (
            Number.isNaN(lastStrokeDashoffset) ||
            Math.abs(strokeDashoffset - lastStrokeDashoffset) >= 0.05
          ) {
            velocityArcRef.current.style.strokeDashoffset = `${strokeDashoffset}`;
            lastStrokeDashoffset = strokeDashoffset;
          }
          if (velocityColor !== lastVelocityColor) {
            velocityArcRef.current.style.filter = `drop-shadow(0 0 4px ${velocityColor})`;
          }
        }

        // update numeric velocity readout centered inside the arc dial only when changed
        if (velocityTextRef.current) {
          const nextVelocityText = Math.round(state.velocity).toString();
          if (nextVelocityText !== lastVelocityText) {
            velocityTextRef.current.textContent = nextVelocityText;
            lastVelocityText = nextVelocityText;
          }
          if (velocityColor !== lastVelocityColor) {
            velocityTextRef.current.style.color = velocityColor;
            velocityTextRef.current.style.textShadow = `0 0 8px ${velocityColor}`;
          }
        }
        lastVelocityColor = velocityColor;

        // fade the top cockpit bar smoothly when the Spaceship approaches its bounds
        if (cockpitBarRef?.current) {
          // re-measure once if the element initially mounted with zero dimensions
          if (
            !cachedCockpitRect ||
            cachedCockpitRect.width === 0 ||
            cachedCockpitRect.height === 0
          ) {
            measureCockpitBarRect();
          }
          const targetOpacity = computeCockpitBarOpacity(
            spaceshipScreenPositionRef?.current,
            cachedCockpitRect,
            cachedViewportWidth,
            cachedViewportHeight,
          );
          if (
            Math.abs(targetOpacity - lastCockpitOpacity) > 0.001 ||
            (targetOpacity === 1 && lastCockpitOpacity !== 1)
          ) {
            cockpitBarRef.current.style.opacity =
              targetOpacity === 1 ? '1' : targetOpacity.toFixed(3);
            lastCockpitOpacity = targetOpacity;
          }
        }
      }

      // populate debug overlay when the #debug URL anchor is active, throttled to ~10 Hz
      if (
        state.isDebug &&
        debugRef.current &&
        now - lastDebugUpdateTime >= HUD_DEBUG_UPDATE_INTERVAL_MS
      ) {
        lastDebugUpdateTime = now;
        const roundedVelocity = Math.round(state.velocity);

        let spaceshipPositionText = 'N/A';
        if (spaceshipRef?.current) {
          const spaceshipPosition = spaceshipRef.current.position;
          spaceshipPositionText = `(${Math.round(spaceshipPosition.x)}, ${Math.round(spaceshipPosition.y)})`;
        }

        let planetsText = '';
        if (systemRef?.current) {
          const planets = systemRef.current.planets;
          for (let index = 0; index < Math.min(10, planets.length); index++) {
            const planet = planets[index];
            planetsText += `P${index}: (${Math.round(planet.position.x)}, ${Math.round(planet.position.y)})<br/>`;
          }
        }

        const portalPosition = state.portalPosition || zeroVector;
        const portalPositionText = `(${Math.round(portalPosition.x)}, ${Math.round(portalPosition.y)})`;
        const renderStats = renderStatsRef?.current;
        const cpuTimeMsText = (renderStats ? renderStats.cpuTimeMs : 0).toFixed(1);
        const frameTimeMsText = (renderStats ? renderStats.frameTimeMs : 0).toFixed(1);
        const maxFrameTimeMsText = (renderStats ? renderStats.maxFrameTimeMs : 0).toFixed(1);
        const renderStatsText = `CPU: ${cpuTimeMsText}ms | Frame: ${frameTimeMsText}ms (max ${maxFrameTimeMsText}ms)<br/>Calls: ${renderStats ? renderStats.calls : 0}<br/>Triangles: ${renderStats ? renderStats.triangles : 0}<br/>Geometries: ${renderStats ? renderStats.geometries : 0}<br/>Programs: ${renderStats ? renderStats.programs : 0}`;
        const flagsText = `gameStarted: ${state.gameStarted}<br/>levelFinished: ${state.levelFinished}<br/>isDying: ${state.isDying}<br/>isFinishing: ${state.isFinishing}<br/>gameOver: ${state.gameOver}<br/>isPortalAnnihilated: ${state.isPortalAnnihilated}<br/>settingsMenuOpen: ${state.settingsMenuOpen}`;

        const demoPlan = systemRef?.current?.demoPlan;
        const demoLog = systemRef?.current?.demoDebugLog;
        let demoText = '';
        if (demoPlan?.active || state.settings?.demoPlayer?.enabled) {
          const targetLabel =
            demoPlan?.targetType === 'planet'
              ? `P${demoPlan.targetPlanetIndex} (skip ${demoPlan.skippedPlanetCount})`
              : demoPlan?.targetType === 'portal'
                ? 'Portal'
                : demoPlan?.targetType || 'idle';
          const countdownText =
            demoPlan?.active && demoPlan.holdRelease
              ? 'slingshot (hold)'
              : demoPlan?.active && !demoPlan.hasReleased
                ? `${Math.max(0, demoPlan.releaseDelay - demoPlan.elapsedPhysicsTime).toFixed(3)}s`
                : demoPlan?.hasReleased
                  ? 'released'
                  : 'waiting';
          const headingErrorText =
            demoLog?.lastReleaseHeadingErrorDeg !== null &&
            demoLog?.lastReleaseHeadingErrorDeg !== undefined
              ? `${demoLog.lastReleaseHeadingErrorDeg.toFixed(2)}°`
              : 'n/a';
          const positionErrorText =
            demoLog?.lastReleasePositionError !== null &&
            demoLog?.lastReleasePositionError !== undefined
              ? `${demoLog.lastReleasePositionError.toFixed(2)}u`
              : 'n/a';
          const outcomeText = demoLog?.lastOutcomeText || 'n/a';
          demoText = `<br/><br/>Demo AI:<br/>Target: ${targetLabel}<br/>Release in: ${countdownText}<br/>Last err: ${headingErrorText} / ${positionErrorText}<br/>Last: ${outcomeText}`;
        }

        debugRef.current.innerHTML = `<strong>DEBUG HUD</strong><br/>FPS: ${currentFramesPerSecond}<br/>Velocity: <span style="font-size: 1.5em; color: white;">${roundedVelocity}</span><br/>Ship Pos: ${spaceshipPositionText}<br/>Portal Pos: ${portalPositionText}<br/><br/>Render:<br/>${renderStatsText}<br/><br/>Flags:<br/>${flagsText}${demoText}<br/><br/>Planets (First 10):<br/>${planetsText}`;
      }

      animationFrameId = requestAnimationFrame(updateHudFrame);
    };

    animationFrameId = requestAnimationFrame(updateHudFrame);
    return () => {
      cancelAnimationFrame(animationFrameId);
      window.removeEventListener('resize', measureCockpitBarRect);
      planetMarkersRef?.current?.replaceChildren();
    };
  }, [
    scoreColorScale,
    systemRef,
    spaceshipRef,
    renderStatsRef,
    spaceshipScreenPositionRef,
    sunColorScale,
    velocityColorScale,
    domRefs,
  ]);
}
