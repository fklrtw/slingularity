import { useEffect } from 'react';
import { sfx } from '../../audio/sfx-proxy';
import {
  DIFFICULTY_PRESET_DESCRIPTIONS,
  DIFFICULTY_PRESET_LABELS,
  type DifficultyPreset,
} from '../../difficulty.config';
import {
  DEMO_PLAYER_IDLE_AUTO_START_DIFFICULTY,
  DEMO_PLAYER_IDLE_START_DELAY_MS,
  type DemoFlightStyle,
  type DemoSkipStrategy,
} from '../../physics/demo-player.config';
import { useGameStore } from '../../store';
import {
  TEXT_CONTROL_R,
  TEXT_CONTROL_R_DESC,
  TEXT_CONTROL_SPACE,
  TEXT_CONTROL_SPACE_DESC,
  TEXT_CONTROLS_HEADER,
  TEXT_GAME_TITLE,
  TEXT_OBJECTIVE_HEADER,
  TEXT_OBJECTIVE_TEXT,
  TEXT_START_BTN,
  TEXT_START_DEMO_BTN,
  TEXT_START_HINT,
} from '../../text.config';
import { SettingToggle } from './setting-toggle';
import './start-screen.css';

/**
 * StartScreen component
 *
 * Initial overlay explaining game mechanics and waiting for player to begin.
 * Handles both click/touch and spacebar input for session initialization.
 * Made with the help of Gemini.
 */
export function StartScreen() {
  const gameStarted = useGameStore((s) => s.gameStarted);
  const gameOver = useGameStore((s) => s.gameOver);
  const settingsMenuOpen = useGameStore((s) => s.settingsMenuOpen);
  const privacyMenuOpen = useGameStore((s) => s.privacyMenuOpen);
  const creditsMenuOpen = useGameStore((s) => s.creditsMenuOpen);
  const settings = useGameStore((s) => s.settings);
  const updateSettings = useGameStore((s) => s.updateSettings);
  const setDifficultyPreset = useGameStore((s) => s.setDifficultyPreset);
  const updateDemoPlayerSettings = useGameStore((state) => state.updateDemoPlayerSettings);

  // automatically start demo mode after sitting idle on the start screen with no menus open
  useEffect(() => {
    if (gameStarted || gameOver || settingsMenuOpen || privacyMenuOpen || creditsMenuOpen) {
      return undefined;
    }

    let idleTimeoutHandle: number | null = null;

    const clearIdleTimeout = () => {
      if (idleTimeoutHandle !== null) {
        window.clearTimeout(idleTimeoutHandle);
        idleTimeoutHandle = null;
      }
    };

    const scheduleIdleAutoStart = () => {
      clearIdleTimeout();
      idleTimeoutHandle = window.setTimeout(() => {
        const currentState = useGameStore.getState();
        if (
          !currentState.gameStarted &&
          !currentState.gameOver &&
          !currentState.settingsMenuOpen &&
          !currentState.privacyMenuOpen &&
          !currentState.creditsMenuOpen
        ) {
          currentState.setDifficultyPreset(DEMO_PLAYER_IDLE_AUTO_START_DIFFICULTY);
          currentState.updateDemoPlayerSettings({ enabled: true });
          currentState.startGame();
        }
      }, DEMO_PLAYER_IDLE_START_DELAY_MS);
    };

    const activityEvents = ['pointerdown', 'mousemove', 'keydown', 'touchstart', 'wheel'] as const;
    for (const eventName of activityEvents) {
      window.addEventListener(eventName, scheduleIdleAutoStart, { passive: true });
    }

    scheduleIdleAutoStart();

    return () => {
      clearIdleTimeout();
      for (const eventName of activityEvents) {
        window.removeEventListener(eventName, scheduleIdleAutoStart);
      }
    };
  }, [gameStarted, gameOver, settingsMenuOpen, privacyMenuOpen, creditsMenuOpen]);

  const selectableDifficultyPresets: Exclude<DifficultyPreset, 'custom'>[] = [
    'easy',
    'normal',
    'hard',
  ];

  // determine which quality preset matches current visual settings
  const activeQualityPreset: 'low' | 'medium' | 'high' | null =
    settings.shaders === 'off' &&
    settings.shadows === 'off' &&
    settings.detailLevel === 'low' &&
    settings.antialiasing === 'low' &&
    settings.resolutionScale === 'low' &&
    settings.frameRateLimit === 30 &&
    !settings.postProcessing
      ? 'low'
      : settings.shaders === 'basic' &&
          settings.shadows === 'basic' &&
          settings.detailLevel === 'medium' &&
          settings.antialiasing === 'medium' &&
          settings.resolutionScale === 'medium' &&
          settings.frameRateLimit === 60 &&
          settings.postProcessing
        ? 'medium'
        : settings.shaders === 'advanced' &&
            settings.shadows === 'advanced' &&
            settings.detailLevel === 'high' &&
            settings.antialiasing === 'high' &&
            settings.resolutionScale === 'high' &&
            settings.frameRateLimit === 'native' &&
            settings.postProcessing
          ? 'high'
          : null;

  /**
   * Applies a global settings preset.
   */
  const applyPreset = (preset: 'low' | 'medium' | 'high') => {
    if (preset === 'low') {
      updateSettings({
        shaders: 'off',
        shadows: 'off',
        detailLevel: 'low',
        antialiasing: 'low',
        resolutionScale: 'low',
        frameRateLimit: 30,
        postProcessing: false,
      });
    } else if (preset === 'medium') {
      updateSettings({
        shaders: 'basic',
        shadows: 'basic',
        detailLevel: 'medium',
        antialiasing: 'medium',
        resolutionScale: 'medium',
        frameRateLimit: 60,
        postProcessing: true,
      });
    } else {
      updateSettings({
        shaders: 'advanced',
        shadows: 'advanced',
        detailLevel: 'high',
        antialiasing: 'high',
        resolutionScale: 'high',
        frameRateLimit: 'native',
        postProcessing: true,
      });
    }
  };

  // Hidden once the session officially starts
  if (gameStarted || gameOver) {
    return null;
  }

  return (
    <div className="start-screen-overlay">
      <h1 className="start-screen-common start-screen-title">{TEXT_GAME_TITLE}</h1>

      <div className="start-screen-content scrollable-content">
        <h2 className="start-screen-common start-screen-header">{TEXT_OBJECTIVE_HEADER}</h2>
        <p className="start-screen-common start-screen-text" style={{ whiteSpace: 'pre-wrap' }}>
          {TEXT_OBJECTIVE_TEXT}
        </p>

        <h2 className="start-screen-common start-screen-header">{TEXT_CONTROLS_HEADER}</h2>
        <div className="start-screen-controls">
          <div className="start-screen-common start-screen-control-key">{TEXT_CONTROL_SPACE}</div>
          <div className="start-screen-common start-screen-control-desc">
            {TEXT_CONTROL_SPACE_DESC}
          </div>
          <div className="start-screen-common start-screen-control-key">{TEXT_CONTROL_R}</div>
          <div className="start-screen-common start-screen-control-desc">{TEXT_CONTROL_R_DESC}</div>
        </div>

        <h2 className="start-screen-common start-screen-header start-screen-audio-header">
          Difficulty
        </h2>
        <div className="start-screen-presets">
          {selectableDifficultyPresets.map((preset) => (
            <button
              key={preset}
              className={`start-screen-common start-screen-button start-screen-preset-button ${
                settings.difficultyPreset === preset ? 'start-screen-preset-active' : ''
              }`}
              data-active={settings.difficultyPreset === preset}
              onClick={(e) => {
                e.stopPropagation();
                if (settings.sfxEnabled) {
                  sfx.playUIClick();
                }
                setDifficultyPreset(preset);
              }}
            >
              {DIFFICULTY_PRESET_LABELS[preset]}
            </button>
          ))}
        </div>
        <p className="start-screen-common start-screen-difficulty-desc">
          {DIFFICULTY_PRESET_DESCRIPTIONS[settings.difficultyPreset]}
        </p>

        <h2 className="start-screen-common start-screen-header start-screen-audio-header">
          Settings
        </h2>
        <div className="start-screen-presets">
          {(['low', 'medium', 'high'] as const).map((preset) => (
            <button
              key={preset}
              className={`start-screen-common start-screen-button start-screen-preset-button ${
                activeQualityPreset === preset ? 'start-screen-preset-active' : ''
              }`}
              data-active={activeQualityPreset === preset}
              onClick={(e) => {
                e.stopPropagation();
                if (settings.sfxEnabled) {
                  sfx.playUIClick();
                }
                applyPreset(preset);
              }}
            >
              {preset.charAt(0).toUpperCase() + preset.slice(1)}
            </button>
          ))}
        </div>

        <div className="start-screen-controls start-screen-audio-controls">
          <div className="start-screen-common start-screen-control-desc">Auto-Performance</div>
          <SettingToggle
            className="start-screen-common start-screen-button start-screen-audio-button"
            value={settings.autoPerformance}
            onChange={(val) => updateSettings({ autoPerformance: val })}
          />

          <div className="start-screen-common start-screen-control-desc">Sound Effects</div>
          <SettingToggle
            className="start-screen-common start-screen-button start-screen-audio-button"
            value={settings.sfxEnabled}
            onChange={(val) => updateSettings({ sfxEnabled: val })}
          />

          <div className="start-screen-common start-screen-control-desc">Procedural Music</div>
          <SettingToggle
            className="start-screen-common start-screen-button start-screen-audio-button"
            value={settings.musicEnabled}
            onChange={(val) => updateSettings({ musicEnabled: val })}
          />
        </div>

        {/* demo player autopilot behavior options */}
        <h2 className="start-screen-common start-screen-header start-screen-audio-header">
          Demo Player
        </h2>
        <div className="start-screen-controls start-screen-audio-controls">
          <div className="start-screen-common start-screen-control-desc">Planet Skipping</div>
          <select
            className="start-screen-common start-screen-select"
            aria-label="Planet Skipping"
            value={settings.demoPlayer.skipStrategy}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) =>
              updateDemoPlayerSettings({
                skipStrategy: event.target.value as DemoSkipStrategy,
              })
            }
          >
            <option value="off">Off</option>
            <option value="opportunistic">Opportunistic</option>
            <option value="aggressive">Aggressive</option>
          </select>

          <div className="start-screen-common start-screen-control-desc">Flight Style</div>
          <select
            className="start-screen-common start-screen-select"
            aria-label="Flight Style"
            value={settings.demoPlayer.flightStyle}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) =>
              updateDemoPlayerSettings({
                flightStyle: event.target.value as DemoFlightStyle,
              })
            }
          >
            <option value="direct">Direct</option>
            <option value="stylish">Stylish (Tricks)</option>
          </select>

          <div className="start-screen-common start-screen-control-desc">Avoid Full Orbits</div>
          <SettingToggle
            ariaLabel="Avoid Full Orbits"
            className="start-screen-common start-screen-button start-screen-audio-button"
            value={settings.demoPlayer.avoidFullOrbits}
            onChange={(avoidFullOrbits) => updateDemoPlayerSettings({ avoidFullOrbits })}
          />

          <div className="start-screen-common start-screen-control-desc">Comet Slingshots</div>
          <SettingToggle
            ariaLabel="Comet Slingshots"
            className="start-screen-common start-screen-button start-screen-audio-button"
            value={settings.demoPlayer.useComets}
            onChange={(useComets) => updateDemoPlayerSettings({ useComets })}
          />

          <div className="start-screen-common start-screen-control-desc">Auto-Advance Levels</div>
          <SettingToggle
            ariaLabel="Auto-Advance Levels"
            className="start-screen-common start-screen-button start-screen-audio-button"
            value={settings.demoPlayer.autoAdvance}
            onChange={(autoAdvance) => updateDemoPlayerSettings({ autoAdvance })}
          />

          <div className="start-screen-common start-screen-control-desc">Trajectory Overlay</div>
          <SettingToggle
            ariaLabel="Trajectory Overlay"
            className="start-screen-common start-screen-button start-screen-audio-button"
            value={settings.demoPlayer.showTrajectory}
            onChange={(showTrajectory) => updateDemoPlayerSettings({ showTrajectory })}
          />
        </div>
      </div>

      <div className="start-screen-actions">
        <button
          className="start-screen-common start-screen-button"
          onClick={(e) => {
            e.stopPropagation();
            const currentState = useGameStore.getState();
            if (currentState.settings.sfxEnabled || currentState.settings.musicEnabled) {
              sfx.init();
            }
            if (currentState.settings.sfxEnabled) {
              sfx.playStartMission();
            }
            currentState.updateDemoPlayerSettings({ enabled: false });
            currentState.startGame();
          }}
        >
          {TEXT_START_BTN}
        </button>

        <button
          className="start-screen-common start-screen-button start-screen-demo-button"
          onClick={(e) => {
            e.stopPropagation();
            const currentState = useGameStore.getState();
            if (currentState.settings.sfxEnabled || currentState.settings.musicEnabled) {
              sfx.init();
            }
            if (currentState.settings.sfxEnabled) {
              sfx.playStartMission();
            }
            currentState.updateDemoPlayerSettings({ enabled: true });
            currentState.startGame();
          }}
        >
          {TEXT_START_DEMO_BTN}
        </button>
      </div>

      <div className="start-screen-common start-screen-hint">{TEXT_START_HINT}</div>
    </div>
  );
}
