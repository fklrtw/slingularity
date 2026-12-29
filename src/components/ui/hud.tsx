import chroma from 'chroma-js';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Mesh } from 'three';
import { APP_VERSION } from '../../app.config';
import { sfx } from '../../audio/sfx-proxy';
import { DIFFICULTY_PRESET_LABELS } from '../../difficulty.config';
import type { SystemRefData } from '../../entities/solar-system';
import type { SpaceshipScreenPositionState } from '../../hooks/use-camera-effects';
import { useHudEffects } from '../../hooks/use-hud-effects';
import type { RenderStatsSnapshot } from '../../hooks/use-render-stats';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { formatDemoDebugLogJson } from '../../physics/demo-player-debug';
import { useGameStore } from '../../store';
import {
  TEXT_HUD_DEBUG_COPIED,
  TEXT_HUD_DEBUG_COPY_DEMO_LOG,
  TEXT_HUD_DEBUG_COPY_STATS,
  TEXT_HUD_DEBUG_LEVEL_APPLY,
  TEXT_HUD_DEMO,
  TEXT_HUD_DEMO_TITLE,
  TEXT_HUD_DIFFICULTY,
  TEXT_HUD_DISTANCE,
  TEXT_HUD_LEVEL,
  TEXT_HUD_PLANETS,
  TEXT_HUD_SCORE,
  TEXT_HUD_SUN_EXPANSION,
  TEXT_HUD_VELOCITY,
  TEXT_RESTART_HINT,
  TEXT_RETURN_TO_START_HINT,
} from '../../text.config';
import { CreditsMenu } from './credits-menu';
import {
  HUD_DEBUG_LEVEL_MAX,
  HUD_VELOCITY_ARC_CENTER_X,
  HUD_VELOCITY_ARC_CENTER_Y,
  HUD_VELOCITY_ARC_LENGTH,
  HUD_VELOCITY_ARC_PATH,
  HUD_VELOCITY_ARC_TICK_ANGLES,
  HUD_VELOCITY_ARC_TICK_INNER_RADIUS,
  HUD_VELOCITY_ARC_TICK_OUTER_RADIUS,
} from './hud.config';
import { PrivacyMenu } from './privacy-menu';
import { SettingsMenu } from './settings-menu';
import './hud.css';

/**
 * Properties for the Hud component
 */
export interface HUDProps {
  /** Reference to the solar system simulation data for debug telemetry */
  systemRef: React.RefObject<SystemRefData>;
  /** Optional reference to the player Spaceship mesh for debug telemetry */
  spaceshipRef?: React.RefObject<Mesh | null>;
  /** Optional reference to per-frame WebGL renderer statistics for debug telemetry */
  renderStatsRef?: React.RefObject<RenderStatsSnapshot>;
  /** Optional reference to the Spaceship's projected screen-space NDC for cockpit fading */
  spaceshipScreenPositionRef?: React.RefObject<SpaceshipScreenPositionState>;
}

/**
 * Precomputed SVG line endpoints for a radial velocity arc dial tick mark
 */
interface VelocityTickMark {
  angleDegrees: number;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

// precompute static radial tick coordinates once at module load to avoid render-time math
const VELOCITY_ARC_TICK_MARKS: readonly VelocityTickMark[] = HUD_VELOCITY_ARC_TICK_ANGLES.map(
  (angleDegrees) => {
    const angleRadians = (angleDegrees * Math.PI) / 180;
    const cosine = Math.cos(angleRadians);
    const sine = Math.sin(angleRadians);
    return {
      angleDegrees,
      startX: HUD_VELOCITY_ARC_CENTER_X + cosine * HUD_VELOCITY_ARC_TICK_INNER_RADIUS,
      startY: HUD_VELOCITY_ARC_CENTER_Y - sine * HUD_VELOCITY_ARC_TICK_INNER_RADIUS,
      endX: HUD_VELOCITY_ARC_CENTER_X + cosine * HUD_VELOCITY_ARC_TICK_OUTER_RADIUS,
      endY: HUD_VELOCITY_ARC_CENTER_Y - sine * HUD_VELOCITY_ARC_TICK_OUTER_RADIUS,
    };
  },
);

/**
 * Formats a multi-line debug profiling summary suitable for clipboard export
 * @param params - Snapshot of level, FPS, render statistics, and active graphics settings
 */
export function formatDebugStatsSummary(params: {
  level: number;
  totalPlanets: number;
  framesPerSecond: number;
  renderStats: RenderStatsSnapshot;
  shadows: string;
  shaders: string;
  postProcessing: boolean;
  detailLevel: string;
  resolutionScale: string;
  frameRateLimit: string;
  antialiasing: string;
}): string {
  const {
    level,
    totalPlanets,
    framesPerSecond,
    renderStats,
    shadows,
    shaders,
    postProcessing,
    detailLevel,
    resolutionScale,
    frameRateLimit,
    antialiasing,
  } = params;
  return [
    `Level: ${level} (${totalPlanets} planets)`,
    `FPS: ${framesPerSecond}`,
    `CPU: ${renderStats.cpuTimeMs.toFixed(1)}ms | Frame: ${renderStats.frameTimeMs.toFixed(1)}ms (max ${renderStats.maxFrameTimeMs.toFixed(1)}ms)`,
    `Calls: ${renderStats.calls}`,
    `Triangles: ${renderStats.triangles}`,
    `Geometries: ${renderStats.geometries}`,
    `Programs: ${renderStats.programs}`,
    `Settings: shadows=${shadows}, shaders=${shaders}, postProcessing=${postProcessing ? 'on' : 'off'}, detail=${detailLevel}, resolution=${resolutionScale}, fpsLimit=${frameRateLimit}, antialiasing=${antialiasing}`,
  ].join('\n');
}

/**
 * Hud component
 *
 * Renders a slim full-width top cockpit canopy bar alongside bottom-left
 * action controls and bottom-right attribution and debug readouts.
 * High-frequency telemetry values are updated imperatively via useHudEffects.
 * @param props - References to solar system and Spaceship simulation state
 */
export function Hud({
  systemRef,
  spaceshipRef,
  renderStatsRef,
  spaceshipScreenPositionRef,
}: HUDProps) {
  const level = useGameStore((state) => state.level);
  const totalPlanets = useGameStore((state) => state.totalPlanets);
  const difficultyPreset = useGameStore((state) => state.settings.difficultyPreset);
  const demoPlayerEnabled = useGameStore((state) => state.settings.demoPlayer.enabled);
  const updateDemoPlayerSettings = useGameStore((state) => state.updateDemoPlayerSettings);
  const resetGame = useGameStore((state) => state.resetGame);
  const setLevel = useGameStore((state) => state.setLevel);
  const debugEnabled = useGameStore((state) => state.isDebug);
  // uncontrolled debug level input, read on submit to avoid re-rendering while typing
  const debugLevelInputRef = useRef<HTMLInputElement>(null);
  const themeColors = useThemeColors();
  const showPrivacy = useGameStore((state) => state.privacyMenuOpen);
  const setPrivacyMenuOpen = useGameStore((state) => state.setPrivacyMenuOpen);
  const showCredits = useGameStore((state) => state.creditsMenuOpen);
  const setCreditsMenuOpen = useGameStore((state) => state.setCreditsMenuOpen);

  // pre-calculate score color scale from critical danger to healthy highlight
  const scoreColorScale = useMemo(() => {
    return chroma
      .scale([themeColors.themeDanger.getStyle(), themeColors.themeHighlight.getStyle()])
      .mode('lch');
  }, [themeColors.themeDanger, themeColors.themeHighlight]);

  // DOM refs for high-frequency imperative updates outside React renders
  const scoreRef = useRef<HTMLDivElement>(null);
  const distanceRef = useRef<HTMLDivElement>(null);
  const sunBarRef = useRef<HTMLDivElement>(null);
  const planetMarkersRef = useRef<HTMLDivElement>(null);
  const spaceshipMarkerRef = useRef<HTMLDivElement>(null);
  const velocityArcRef = useRef<SVGPathElement>(null);
  const velocityTextRef = useRef<HTMLDivElement>(null);
  const framesPerSecondRef = useRef<HTMLDivElement>(null);
  const debugRef = useRef<HTMLDivElement>(null);
  const cockpitBarRef = useRef<HTMLElement>(null);
  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [demoLogCopiedFeedback, setDemoLogCopiedFeedback] = useState(false);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const demoLogCopyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
      if (demoLogCopyTimerRef.current !== null) {
        window.clearTimeout(demoLogCopyTimerRef.current);
      }
    };
  }, []);

  const handleCopyDebugStats = useCallback(() => {
    const state = useGameStore.getState();
    const framesPerSecondText = framesPerSecondRef.current?.textContent ?? '';
    const framesPerSecondMatch = framesPerSecondText.match(/fps:\s*(\d+)/i);
    const framesPerSecond = framesPerSecondMatch ? Number.parseInt(framesPerSecondMatch[1], 10) : 0;
    const renderStats = renderStatsRef?.current ?? {
      calls: 0,
      triangles: 0,
      geometries: 0,
      programs: 0,
      cpuTimeMs: 0,
      frameTimeMs: 0,
      maxFrameTimeMs: 0,
    };

    const summaryText = formatDebugStatsSummary({
      level: state.level,
      totalPlanets: state.totalPlanets,
      framesPerSecond,
      renderStats,
      shadows: String(state.settings.shadows),
      shaders: state.settings.shaders,
      postProcessing: state.settings.postProcessing,
      detailLevel: state.settings.detailLevel,
      resolutionScale: state.settings.resolutionScale,
      frameRateLimit: String(state.settings.frameRateLimit),
      antialiasing: state.settings.antialiasing,
    });

    if (!navigator.clipboard?.writeText) {
      return;
    }

    void navigator.clipboard
      .writeText(summaryText)
      .then(() => {
        setCopiedFeedback(true);
        if (copyFeedbackTimerRef.current !== null) {
          window.clearTimeout(copyFeedbackTimerRef.current);
        }
        copyFeedbackTimerRef.current = window.setTimeout(() => {
          setCopiedFeedback(false);
          copyFeedbackTimerRef.current = null;
        }, 1500);
      })
      .catch(() => {
        // ignore clipboard permission rejections silently in the debug overlay
      });
  }, [renderStatsRef]);

  const handleCopyDemoLog = useCallback(() => {
    if (!navigator.clipboard?.writeText) {
      return;
    }

    const demoLogJson = formatDemoDebugLogJson(systemRef.current?.demoDebugLog);
    void navigator.clipboard
      .writeText(demoLogJson)
      .then(() => {
        setDemoLogCopiedFeedback(true);
        if (demoLogCopyTimerRef.current !== null) {
          window.clearTimeout(demoLogCopyTimerRef.current);
        }
        demoLogCopyTimerRef.current = window.setTimeout(() => {
          setDemoLogCopiedFeedback(false);
          demoLogCopyTimerRef.current = null;
        }, 1500);
      })
      .catch(() => {
        // ignore clipboard permission rejections silently in the debug overlay
      });
  }, [systemRef]);

  // bundle DOM refs once so useHudEffects maintains a stable dependency reference
  const domRefs = useMemo(
    () => ({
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
    }),
    [],
  );

  // delegate high-frequency telemetry updates to the imperative animation hook
  useHudEffects({
    systemRef,
    spaceshipRef,
    renderStatsRef,
    spaceshipScreenPositionRef,
    scoreColorScale,
    sunColorScale: themeColors.sunColorScale,
    velocityColorScale: themeColors.velocityColorScale,
    domRefs,
  });

  const difficultyLabel = DIFFICULTY_PRESET_LABELS[difficultyPreset];

  return (
    <div className="hud-overlay">
      {/* slim full-width top cockpit canopy bar */}
      <section ref={cockpitBarRef} className="hud-cockpit-bar" aria-label="Cockpit telemetry">
        <div className="hud-cockpit-instruments-strip">
          {/* mission status bay: level, planets, and difficulty stacked vertically */}
          <div className="hud-instrument-bay hud-status-bay">
            <div className="hud-status-cell">
              <span className="hud-common hud-micro-label">{TEXT_HUD_LEVEL}</span>
              <span className="hud-common hud-level-value">{level}</span>
            </div>

            {totalPlanets > 1 && (
              <div className="hud-status-cell">
                <span className="hud-common hud-micro-label">{TEXT_HUD_PLANETS}</span>
                <span className="hud-common hud-planets-value">{totalPlanets}</span>
              </div>
            )}

            <div className="hud-status-cell">
              <span className="hud-common hud-micro-label">{TEXT_HUD_DIFFICULTY}</span>
              <span
                className={`hud-common hud-difficulty-badge hud-difficulty-badge--${difficultyPreset}`}
              >
                {difficultyLabel}
              </span>
            </div>
          </div>

          {/* telemetry bay: score (hidden in debug mode) and traveled distance */}
          <div className="hud-instrument-bay hud-telemetry-bay">
            {!debugEnabled && (
              <div className="hud-telemetry-item">
                <div className="hud-common hud-micro-label">{TEXT_HUD_SCORE}</div>
                <div ref={scoreRef} className="hud-common hud-score-value">
                  0
                </div>
              </div>
            )}

            <div className="hud-telemetry-item">
              <div className="hud-common hud-micro-label">{TEXT_HUD_DISTANCE}</div>
              <div ref={distanceRef} className="hud-common hud-distance-value">
                0u
              </div>
            </div>
          </div>

          {/* SVG 180-degree velocity arc dial */}
          <div className="hud-instrument-bay hud-velocity-bay">
            <div className="hud-velocity-dial">
              <svg className="hud-velocity-svg" viewBox="0 0 100 60" aria-hidden="true">
                <defs>
                  <linearGradient
                    id="hud-velocity-gradient"
                    gradientUnits="userSpaceOnUse"
                    x1="12"
                    y1="52"
                    x2="88"
                    y2="52"
                  >
                    <stop offset="0%" className="hud-velocity-stop-0" />
                    <stop offset="33%" className="hud-velocity-stop-33" />
                    <stop offset="66%" className="hud-velocity-stop-66" />
                    <stop offset="100%" className="hud-velocity-stop-100" />
                  </linearGradient>
                </defs>
                {VELOCITY_ARC_TICK_MARKS.map((tickMark) => (
                  <line
                    key={tickMark.angleDegrees}
                    className="hud-velocity-tick"
                    x1={tickMark.startX}
                    y1={tickMark.startY}
                    x2={tickMark.endX}
                    y2={tickMark.endY}
                  />
                ))}
                <path
                  className="hud-velocity-track"
                  d={HUD_VELOCITY_ARC_PATH}
                  strokeDasharray={HUD_VELOCITY_ARC_LENGTH}
                />
                <path
                  ref={velocityArcRef}
                  className="hud-velocity-fill"
                  d={HUD_VELOCITY_ARC_PATH}
                  strokeDasharray={HUD_VELOCITY_ARC_LENGTH}
                  strokeDashoffset={HUD_VELOCITY_ARC_LENGTH}
                />
              </svg>
              <div className="hud-velocity-readout">
                <div ref={velocityTextRef} className="hud-common hud-velocity-value">
                  0
                </div>
                <div className="hud-common hud-micro-label">{TEXT_HUD_VELOCITY}</div>
              </div>
            </div>
          </div>

          {/* wide ticked thermal hazard bar tracking sun expansion toward the portal */}
          <div className="hud-instrument-bay hud-sun-bay">
            <div className="hud-common hud-micro-label hud-sun-label">{TEXT_HUD_SUN_EXPANSION}</div>
            <div className="hud-sun-gauge-track">
              <div ref={sunBarRef} className="hud-sun-gauge-fill" />
              <div className="hud-sun-gauge-ticks" aria-hidden="true" />
              <div ref={planetMarkersRef} className="hud-planet-markers" aria-hidden="true" />
              <div ref={spaceshipMarkerRef} className="hud-spaceship-marker" />
            </div>
          </div>
        </div>
      </section>

      {/* hidden frames-per-second target updated by useHudEffects */}
      <div ref={framesPerSecondRef} className="hud-hidden" />

      {/* bottom-left vertical action controls with restart at the bottom */}
      <div className="hud-controls-container">
        {/* returns to the start screen by fully resetting the mission */}
        <button
          type="button"
          onClick={() => resetGame(true)}
          className="hud-common hud-control-button hud-icon-button"
          title={TEXT_RETURN_TO_START_HINT}
        >
          <span className="material-symbols-outlined hud-icon-glyph">home</span>
        </button>
        <SettingsMenu />
        <button
          type="button"
          onClick={() => resetGame()}
          className="hud-common hud-control-button hud-icon-button"
          title={TEXT_RESTART_HINT}
        >
          <span className="material-symbols-outlined hud-icon-glyph">restart_alt</span>
        </button>
      </div>

      {/* bottom-right stack: debug overlay, demo badge, and disclaimer */}
      <div className="hud-bottom-right">
        {debugEnabled && (
          <div className="hud-debug-container">
            {/* debug level jump: restarts the mission directly at the entered level */}
            <form
              className="hud-common hud-debug-level-form"
              // skip native min/max validation so out-of-range values are clamped instead of blocked
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                const enteredLevel = Number.parseInt(debugLevelInputRef.current?.value ?? '', 10);
                // ignore empty or non-numeric input, clamp to the supported range
                if (Number.isNaN(enteredLevel)) {
                  return;
                }
                setLevel(Math.min(HUD_DEBUG_LEVEL_MAX, Math.max(1, enteredLevel)));
              }}
              // keep typed keys (R, Space) from reaching the global game input handler
              onKeyDown={(event) => event.stopPropagation()}
            >
              <label htmlFor="hud-debug-level-input">{TEXT_HUD_LEVEL}</label>
              <input
                id="hud-debug-level-input"
                ref={debugLevelInputRef}
                // re-mount when the level changes so the field always shows the current level
                key={level}
                className="hud-debug-level-input"
                type="number"
                min={1}
                max={HUD_DEBUG_LEVEL_MAX}
                defaultValue={level}
              />
              <button type="submit" className="hud-control-button hud-debug-level-button">
                {TEXT_HUD_DEBUG_LEVEL_APPLY}
              </button>
              <button
                type="button"
                className="hud-control-button hud-debug-level-button hud-debug-copy-button"
                onClick={handleCopyDebugStats}
              >
                {copiedFeedback ? TEXT_HUD_DEBUG_COPIED : TEXT_HUD_DEBUG_COPY_STATS}
              </button>
              <button
                type="button"
                className="hud-control-button hud-debug-level-button hud-debug-copy-button"
                onClick={handleCopyDemoLog}
              >
                {demoLogCopiedFeedback ? TEXT_HUD_DEBUG_COPIED : TEXT_HUD_DEBUG_COPY_DEMO_LOG}
              </button>
            </form>
            <div ref={debugRef} className="hud-common hud-debug-content" />
          </div>
        )}

        {demoPlayerEnabled && (
          <button
            type="button"
            className="hud-common hud-demo-badge"
            title={TEXT_HUD_DEMO_TITLE}
            onClick={(event) => {
              event.stopPropagation();
              if (useGameStore.getState().settings.sfxEnabled) {
                sfx.playUIClick();
              }
              updateDemoPlayerSettings({ enabled: false });
              resetGame(false);
            }}
          >
            {TEXT_HUD_DEMO}
          </button>
        )}

        <div className="hud-common hud-disclaimer">
          <div className="hud-disclaimer-row">v{APP_VERSION} | Made with Gemini</div>
          <div className="hud-disclaimer-row">
            © 2026{' '}
            <a
              href="https://github.com/fklrtw"
              target="_blank"
              rel="noreferrer"
              className="hud-link"
            >
              fklrtw
            </a>{' '}
            |{' '}
            <a
              href="#privacy"
              onClick={(event) => {
                event.preventDefault();
                setPrivacyMenuOpen(true);
              }}
              className="hud-link"
            >
              Privacy
            </a>{' '}
            |{' '}
            <a
              href="#credits"
              onClick={(event) => {
                event.preventDefault();
                setCreditsMenuOpen(true);
              }}
              className="hud-link"
            >
              Credits
            </a>
          </div>
        </div>
      </div>

      {showPrivacy && <PrivacyMenu onClose={() => setPrivacyMenuOpen(false)} />}

      {showCredits && (
        <CreditsMenu
          onClose={() => {
            setCreditsMenuOpen(false);
          }}
        />
      )}
    </div>
  );
}
