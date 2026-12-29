/**
 * Real-time procedural visual effects audit board accessible via `#vfxboard`.
 * Pressing any effect button sets up a dedicated scene and executes the effect;
 * pressing it again replays the exact scene and effect from start to finish.
 * Made with the help of Gemini.
 */
import { Canvas } from '@react-three/fiber';
import { useEffect, useState } from 'react';
import { CAMERA_FAR, CAMERA_FOV, CAMERA_NEAR } from '../../camera.config';
import { sfx } from '../../hooks/use-audio-effects';
import { useGameStore } from '../../store';
import {
  VFX_BOARD_DEBRIS_PRESETS,
  VFX_BOARD_FLOATING_SCORE_PRESETS,
  VFX_BOARD_ORBITAL_DEBRIS_PRESETS,
  VFX_BOARD_SCENE_CAMERAS,
  VFX_BOARD_SUN_RADIUS_DEFAULT,
  VFX_BOARD_SUN_RADIUS_MAX,
  VFX_BOARD_SUN_RADIUS_MIN,
} from './vfx-board.config';
import { type VfxBoardActiveScene, VfxBoardStage, type VfxBoardSunPhase } from './vfx-board-stage';
import './vfx-board.css';

/** shader quality tiers selectable from the VFX Board toolbar */
const SHADER_QUALITY_TIERS = ['off', 'basic', 'advanced'] as const;
/** detail level tiers selectable from the VFX Board toolbar */
const DETAIL_LEVEL_TIERS = ['low', 'medium', 'high'] as const;
/** Spaceship model detail tiers selectable from the VFX Board toolbar */
const SPACESHIP_DETAIL_TIERS = ['low', 'high'] as const;

/** supernova phase and remnant buttons rendered in the Supernova card */
const SUPERNOVA_PHASE_BUTTONS: { label: string; phase: VfxBoardSunPhase }[] = [
  { label: 'Normal', phase: 'normal' },
  { label: 'Expanding', phase: 'supernova_expanding' },
  { label: 'Flash', phase: 'supernova_flash' },
  { label: 'Collapse', phase: 'collapsing' },
  { label: 'White Dwarf', phase: 'white-dwarf' },
  { label: 'Neutron Star', phase: 'neutron-star' },
  { label: 'Black Hole', phase: 'black-hole' },
];

/** background layer buttons rendered in the Deep-Space Background card */
const BACKGROUND_LAYER_BUTTONS: {
  label: string;
  layer: NonNullable<VfxBoardActiveScene['backgroundLayer']>;
}[] = [
  { label: 'All Layers', layer: 'all' },
  { label: 'Stars', layer: 'stars' },
  { label: 'Constellations', layer: 'constellations' },
  { label: 'Nebulae', layer: 'nebulae' },
  { label: 'Milky Way', layer: 'milky-way' },
  { label: 'Galaxies', layer: 'galaxies' },
];

/** default overview scene shown on initial open and Reset Stage */
const DEFAULT_OVERVIEW_SCENE: Omit<VfxBoardActiveScene, 'playId'> = {
  sceneId: 'overview',
  label: 'Overview',
};

/**
 * Interactive Visual Effects Board for auditing every shader, particle, and 3D effect in Slingularity
 *
 * Accessible via `#vfxboard` and lazy-loaded from `src/app.tsx` so it adds zero overhead to gameplay.
 */
export function VfxBoard() {
  const settings = useGameStore((state) => state.settings);
  const updateSettings = useGameStore((state) => state.updateSettings);

  // active scene state — every playScene call increments playId to force full replay
  const [activeScene, setActiveScene] = useState<VfxBoardActiveScene>({
    ...DEFAULT_OVERVIEW_SCENE,
    playId: 1,
  });

  // live tuning sliders preserved across replays
  const [sunRadius, setSunRadius] = useState(VFX_BOARD_SUN_RADIUS_DEFAULT);
  const [showPlanetRings, setShowPlanetRings] = useState(true);
  const [atmosphereOverspeedFactor, setAtmosphereOverspeedFactor] = useState(0);
  const [atmosphereReleaseHintFactor, setAtmosphereReleaseHintFactor] = useState(0);
  const [spaceshipWarmingGlow, setSpaceshipWarmingGlow] = useState(1.0);
  const [spaceshipSunInfluence, setSpaceshipSunInfluence] = useState(0.0);
  const [planetAnnihilationSpeed, setPlanetAnnihilationSpeed] = useState(80);
  const [cometAnnihilationSpeed, setCometAnnihilationSpeed] = useState(360);
  const [spaceshipCrashSpeed, setSpaceshipCrashSpeed] = useState(480);

  // snapshot store state on mount and restore cleanly on unmount
  useEffect(() => {
    const initialStoreState = useGameStore.getState();
    const savedSnapshot = {
      resetCounter: initialStoreState.resetCounter,
      isLoadingLevel: initialStoreState.isLoadingLevel,
      gameStarted: initialStoreState.gameStarted,
      levelFinished: initialStoreState.levelFinished,
      gameOver: initialStoreState.gameOver,
      isStarting: initialStoreState.isStarting,
      isFinishing: initialStoreState.isFinishing,
      sunStatus: initialStoreState.sunStatus,
      sunRemnant: initialStoreState.sunRemnant,
      isPortalAnnihilated: initialStoreState.isPortalAnnihilated,
      orbitingPlanetIndex: initialStoreState.orbitingPlanetIndex,
      portalPosition: initialStoreState.portalPosition.clone(),
      isPortalInitialized: initialStoreState.isPortalInitialized,
      lastPlanetDist: initialStoreState.lastPlanetDist,
      difficultyPreset: initialStoreState.settings.difficultyPreset,
      demoPlayer: { ...initialStoreState.settings.demoPlayer },
    };

    return () => {
      const currentSettings = useGameStore.getState().settings;
      useGameStore.setState({
        resetCounter: savedSnapshot.resetCounter,
        isLoadingLevel: savedSnapshot.isLoadingLevel,
        gameStarted: savedSnapshot.gameStarted,
        levelFinished: savedSnapshot.levelFinished,
        gameOver: savedSnapshot.gameOver,
        isStarting: savedSnapshot.isStarting,
        isFinishing: savedSnapshot.isFinishing,
        sunStatus: savedSnapshot.sunStatus,
        sunRemnant: savedSnapshot.sunRemnant,
        isPortalAnnihilated: savedSnapshot.isPortalAnnihilated,
        orbitingPlanetIndex: savedSnapshot.orbitingPlanetIndex,
        portalPosition: savedSnapshot.portalPosition,
        isPortalInitialized: savedSnapshot.isPortalInitialized,
        lastPlanetDist: savedSnapshot.lastPlanetDist,
        annihilatedPlanets: new Set<number>(),
        annihilatedRings: new Set<number>(),
        floatingScores: [],
        settings: {
          ...currentSettings,
          difficultyPreset: savedSnapshot.difficultyPreset,
          demoPlayer: savedSnapshot.demoPlayer,
        },
      });
    };
  }, []);

  /**
   * Sets up a dedicated scene and replays its visual effect from start to finish
   * @param sceneSpecification - scene identifier, label, and optional variant parameters
   */
  const playScene = (sceneSpecification: Omit<VfxBoardActiveScene, 'playId'>) => {
    const currentSettings = useGameStore.getState().settings;
    if (currentSettings.sfxEnabled) {
      sfx.init();
      sfx.setVolume(currentSettings.sfxVolume);
    }
    setActiveScene((previousScene) => ({
      ...sceneSpecification,
      playId: previousScene.playId + 1,
    }));
  };

  /**
   * Replays the currently active scene from frame 0
   */
  const handleReplayActiveScene = () => {
    const currentSettings = useGameStore.getState().settings;
    if (currentSettings.sfxEnabled) {
      sfx.init();
      sfx.setVolume(currentSettings.sfxVolume);
    }
    setActiveScene((previousScene) => ({
      ...previousScene,
      playId: previousScene.playId + 1,
    }));
  };

  /**
   * Restores all sliders and returns to the full Overview scene
   */
  const handleResetStage = () => {
    setSunRadius(VFX_BOARD_SUN_RADIUS_DEFAULT);
    setShowPlanetRings(true);
    setAtmosphereOverspeedFactor(0);
    setAtmosphereReleaseHintFactor(0);
    setSpaceshipWarmingGlow(1.0);
    setSpaceshipSunInfluence(0.0);
    setPlanetAnnihilationSpeed(80);
    setCometAnnihilationSpeed(360);
    setSpaceshipCrashSpeed(480);
    playScene(DEFAULT_OVERVIEW_SCENE);
  };

  return (
    <div className="vfxboard-container">
      <header className="vfxboard-header">
        <h1>Slingularity VFX Board</h1>
        <p>
          Press any effect button to set up its scene and play it — press again to replay from start
          to finish
        </p>
        <button
          type="button"
          className="vfxboard-back-button"
          onClick={() => {
            window.location.hash = '';
          }}
        >
          Back to Game
        </button>
      </header>

      <section className="vfxboard-stage-panel" aria-label="VFX Preview Stage">
        <div className="vfxboard-canvas-frame">
          <Canvas
            camera={{
              position: VFX_BOARD_SCENE_CAMERAS.overview.position,
              fov: CAMERA_FOV,
              near: CAMERA_NEAR,
              far: CAMERA_FAR,
            }}
            onCreated={({ camera }) => {
              // enable layer 1 so background elements, Comet Tails, and Spaceship trails render
              camera.layers.enable(1);
            }}
            dpr={
              settings.resolutionScale === 'high'
                ? [1, 2]
                : settings.resolutionScale === 'medium'
                  ? 1.5
                  : 1
            }
            gl={{
              antialias: settings.antialiasing !== 'low',
              powerPreference: 'high-performance',
              stencil: false,
              alpha: false,
            }}
          >
            <VfxBoardStage
              activeScene={activeScene}
              sunRadius={sunRadius}
              showPlanetRings={showPlanetRings}
              atmosphereOverspeedFactor={atmosphereOverspeedFactor}
              atmosphereReleaseHintFactor={atmosphereReleaseHintFactor}
              spaceshipWarmingGlow={spaceshipWarmingGlow}
              spaceshipSunInfluence={spaceshipSunInfluence}
              planetAnnihilationSpeed={planetAnnihilationSpeed}
              cometAnnihilationSpeed={cometAnnihilationSpeed}
              spaceshipCrashSpeed={spaceshipCrashSpeed}
            />
          </Canvas>
        </div>

        <div className="vfxboard-toolbar">
          <div className="vfxboard-toolbar-group">
            <span className="vfxboard-scene-status">Scene: {activeScene.label}</span>
            <button
              type="button"
              className="vfxboard-chip-button active"
              onClick={handleReplayActiveScene}
            >
              Replay
            </button>
            <button
              type="button"
              className="vfxboard-chip-button vfxboard-reset-button"
              onClick={handleResetStage}
            >
              Overview / Reset
            </button>
          </div>

          <div className="vfxboard-toolbar-group">
            <span className="vfxboard-toolbar-label">Shaders</span>
            {SHADER_QUALITY_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                className={`vfxboard-chip-button ${settings.shaders === tier ? 'active' : ''}`}
                onClick={() => updateSettings({ shaders: tier })}
              >
                {tier}
              </button>
            ))}

            <span className="vfxboard-toolbar-label">Bloom</span>
            <button
              type="button"
              className={`vfxboard-chip-button ${settings.postProcessing ? 'active' : ''}`}
              onClick={() => updateSettings({ postProcessing: !settings.postProcessing })}
            >
              {settings.postProcessing ? 'On' : 'Off'}
            </button>

            <span className="vfxboard-toolbar-label">Detail</span>
            {DETAIL_LEVEL_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                className={`vfxboard-chip-button ${settings.detailLevel === tier ? 'active' : ''}`}
                onClick={() => updateSettings({ detailLevel: tier })}
              >
                {tier}
              </button>
            ))}

            <span className="vfxboard-toolbar-label">Spaceship</span>
            {SPACESHIP_DETAIL_TIERS.map((tier) => (
              <button
                key={tier}
                type="button"
                className={`vfxboard-chip-button ${settings.spaceshipDetail === tier ? 'active' : ''}`}
                onClick={() => updateSettings({ spaceshipDetail: tier })}
              >
                {tier}
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="vfxboard-grid">
        {/* 1. Annihilation Laser */}
        <article className="vfx-card">
          <div className="vfx-info">
            <h3>Annihilation Laser</h3>
            <p className="vfx-description">
              Stages the Spaceship facing Planet 1 and fires the additive red annihilation beam.
            </p>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button ${activeScene.sceneId === 'annihilation-laser' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'annihilation-laser', label: 'Annihilation Laser' })
              }
            >
              Play
            </button>
          </div>
        </article>

        {/* 2. Planet Annihilation */}
        <article className="vfx-card">
          <div className="vfx-info">
            <h3>Planet Annihilation</h3>
            <p className="vfx-description">
              Centers an intact ringed Planet, then runs collapse, egg shockwave, and debris burst.
            </p>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-planet-speed">Speed ({planetAnnihilationSpeed})</label>
              <input
                id="vfx-planet-speed"
                type="range"
                min="0"
                max="600"
                step="10"
                value={planetAnnihilationSpeed}
                onChange={(event) => setPlanetAnnihilationSpeed(Number(event.target.value))}
              />
            </div>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button danger ${activeScene.sceneId === 'planet-annihilation' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'planet-annihilation', label: 'Planet Annihilation' })
              }
            >
              Play
            </button>
          </div>
        </article>

        {/* 3. Comet Annihilation */}
        <article className="vfx-card">
          <div className="vfx-info">
            <h3>Comet Annihilation</h3>
            <p className="vfx-description">
              Streams a Comet with its Comet Tail across the stage, then triggers its forward plasma
              cone and debris burst.
            </p>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-comet-speed">Speed ({cometAnnihilationSpeed})</label>
              <input
                id="vfx-comet-speed"
                type="range"
                min="0"
                max="800"
                step="10"
                value={cometAnnihilationSpeed}
                onChange={(event) => setCometAnnihilationSpeed(Number(event.target.value))}
              />
            </div>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button danger ${activeScene.sceneId === 'comet-annihilation' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'comet-annihilation', label: 'Comet Annihilation' })
              }
            >
              Play
            </button>
          </div>
        </article>

        {/* 4. Spaceship Crash Shockwave */}
        <article className="vfx-card">
          <div className="vfx-info">
            <h3>Spaceship Crash Shockwave</h3>
            <p className="vfx-description">
              Flies the Spaceship into frame center, then detonates the forward plasma cone shader
              and crash debris.
            </p>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-crash-speed">Speed ({spaceshipCrashSpeed})</label>
              <input
                id="vfx-crash-speed"
                type="range"
                min="0"
                max="1000"
                step="10"
                value={spaceshipCrashSpeed}
                onChange={(event) => setSpaceshipCrashSpeed(Number(event.target.value))}
              />
            </div>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button danger ${activeScene.sceneId === 'spaceship-crash' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'spaceship-crash', label: 'Spaceship Crash Shockwave' })
              }
            >
              Play
            </button>
          </div>
        </article>

        {/* 5. Annihilation Debris */}
        <article className="vfx-card vfx-card-stacked">
          <div className="vfx-info">
            <h3>Annihilation Debris</h3>
            <p className="vfx-description">
              Clean centered stage firing pooled 3D tumbling chunks and elongated spark streaks.
            </p>
          </div>
          <div className="vfx-button-row">
            {VFX_BOARD_DEBRIS_PRESETS.map((preset) => (
              <button
                key={preset.kind}
                type="button"
                className={`vfx-action-button ${
                  activeScene.sceneId === 'debris-burst' && activeScene.debrisKind === preset.kind
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  playScene({
                    sceneId: 'debris-burst',
                    label: `Debris: ${preset.label}`,
                    debrisKind: preset.kind,
                  })
                }
              >
                {preset.label}
              </button>
            ))}
          </div>
        </article>

        {/* 5b. Orbital Debris */}
        <article className="vfx-card vfx-card-stacked">
          <div className="vfx-info">
            <h3>Orbital Debris</h3>
            <p className="vfx-description">
              Sun-lit convex and concave rocky shards orbiting in two momentum-conserving streams
              with faint predicted trajectory arcs.
            </p>
          </div>
          <div className="vfx-button-row">
            {VFX_BOARD_ORBITAL_DEBRIS_PRESETS.map((preset) => (
              <button
                key={preset.variant}
                type="button"
                className={`vfx-action-button ${
                  activeScene.sceneId === 'orbital-debris' &&
                  activeScene.orbitalDebrisVariant === preset.variant
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  playScene({
                    sceneId: 'orbital-debris',
                    label: `Orbital Debris: ${preset.label}`,
                    orbitalDebrisVariant: preset.variant,
                  })
                }
              >
                {preset.label}
              </button>
            ))}
          </div>
        </article>

        {/* 6. Spaceship Hull & Warming */}
        <article className="vfx-card continuous">
          <div className="vfx-info">
            <h3>Spaceship Hull &amp; Warming</h3>
            <p className="vfx-description">
              Close-up turntable showing thrusters, wing nav lights, cockpit glow, and atmospheric
              warming shader.
            </p>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-warming-glow">
                Warming Glow ({spaceshipWarmingGlow.toFixed(1)})
              </label>
              <input
                id="vfx-warming-glow"
                type="range"
                min="0"
                max="5"
                step="0.1"
                value={spaceshipWarmingGlow}
                onChange={(event) => setSpaceshipWarmingGlow(Number(event.target.value))}
              />
            </div>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-sun-influence">
                Sun Influence ({spaceshipSunInfluence.toFixed(2)})
              </label>
              <input
                id="vfx-sun-influence"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={spaceshipSunInfluence}
                onChange={(event) => setSpaceshipSunInfluence(Number(event.target.value))}
              />
            </div>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button ${activeScene.sceneId === 'spaceship-hull' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'spaceship-hull', label: 'Spaceship Hull & Warming' })
              }
            >
              Inspect
            </button>
          </div>
        </article>

        {/* 7. Annihilation Boost */}
        <article className="vfx-card">
          <div className="vfx-info">
            <h3>Annihilation Boost</h3>
            <p className="vfx-description">
              Sweeps the Spaceship across frame firing twin afterburner plumes, staggered slipstream
              rings, and surged trail.
            </p>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button ${activeScene.sceneId === 'annihilation-boost' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'annihilation-boost', label: 'Annihilation Boost' })
              }
            >
              Play
            </button>
          </div>
        </article>

        {/* 8. Spaceship Engine Trail */}
        <article className="vfx-card continuous">
          <div className="vfx-info">
            <h3>Spaceship Engine Trail</h3>
            <p className="vfx-description">
              Traces a centered figure-8 loop starting from an empty ring-buffer ribbon.
            </p>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button ${activeScene.sceneId === 'spaceship-trail' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'spaceship-trail', label: 'Spaceship Engine Trail' })
              }
            >
              Play
            </button>
          </div>
        </article>

        {/* 9. Planet, Rings & Atmosphere */}
        <article className="vfx-card continuous">
          <div className="vfx-info">
            <h3>Planet, Rings &amp; Atmosphere</h3>
            <p className="vfx-description">
              Close-up procedural 3D fBM surface, planetary rings, overspeed warning tint, and Easy
              release-timing aid.
            </p>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-overspeed-warning">
                Overspeed Warning ({Math.round(atmosphereOverspeedFactor * 100)}%)
              </label>
              <input
                id="vfx-overspeed-warning"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={atmosphereOverspeedFactor}
                onChange={(event) => {
                  const nextValue = Number(event.target.value);
                  setAtmosphereOverspeedFactor(nextValue);
                  if (nextValue > 0) {
                    setAtmosphereReleaseHintFactor(0);
                  }
                }}
              />
            </div>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-release-aid">
                Release-Timing Aid ({Math.round(atmosphereReleaseHintFactor * 100)}%)
              </label>
              <input
                id="vfx-release-aid"
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={atmosphereReleaseHintFactor}
                onChange={(event) => {
                  const nextValue = Number(event.target.value);
                  setAtmosphereReleaseHintFactor(nextValue);
                  if (nextValue > 0) {
                    setAtmosphereOverspeedFactor(0);
                  }
                }}
              />
            </div>
          </div>
          <div className="vfx-actions vfx-actions-stacked">
            <button
              type="button"
              className={`vfx-action-button ${activeScene.sceneId === 'planet-atmosphere' ? 'active' : ''}`}
              onClick={() =>
                playScene({ sceneId: 'planet-atmosphere', label: 'Planet, Rings & Atmosphere' })
              }
            >
              Inspect
            </button>
            <button
              type="button"
              className={`vfx-action-button ${showPlanetRings ? 'active' : ''}`}
              onClick={() => setShowPlanetRings((previousValue) => !previousValue)}
            >
              {showPlanetRings ? 'Rings On' : 'Rings Off'}
            </button>
          </div>
        </article>

        {/* 10. Comets & Comet Tails */}
        <article className="vfx-card vfx-card-stacked continuous">
          <div className="vfx-info">
            <h3>Comets &amp; Comet Tails</h3>
            <p className="vfx-description">
              Sun-centered orbit scene showcasing regular white Comets and icy cyan Interstellar
              Comets with solar-wind Comet Tails.
            </p>
          </div>
          <div className="vfx-button-row">
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'comets' && activeScene.cometVariant === 'regular'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({ sceneId: 'comets', label: 'Regular Comet', cometVariant: 'regular' })
              }
            >
              Regular Comet
            </button>
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'comets' && activeScene.cometVariant === 'interstellar'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({
                  sceneId: 'comets',
                  label: 'Interstellar Comet',
                  cometVariant: 'interstellar',
                })
              }
            >
              Interstellar Comet
            </button>
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'comets' && activeScene.cometVariant === 'both'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({ sceneId: 'comets', label: 'Both Comets', cometVariant: 'both' })
              }
            >
              Both Comets
            </button>
          </div>
        </article>

        {/* 11. Sun & Luminance Rings */}
        <article className="vfx-card continuous">
          <div className="vfx-info">
            <h3>Sun &amp; Luminance Rings</h3>
            <p className="vfx-description">
              Isolated centered Sun showing animated 3D fBM granulation and planar Luminance Rings.
            </p>
            <div className="vfx-slider-row">
              <label htmlFor="vfx-sun-radius">Sun Radius ({sunRadius})</label>
              <input
                id="vfx-sun-radius"
                type="range"
                min={VFX_BOARD_SUN_RADIUS_MIN}
                max={VFX_BOARD_SUN_RADIUS_MAX}
                step="1"
                value={sunRadius}
                onChange={(event) => setSunRadius(Number(event.target.value))}
              />
            </div>
          </div>
          <div className="vfx-actions">
            <button
              type="button"
              className={`vfx-action-button ${activeScene.sceneId === 'sun' ? 'active' : ''}`}
              onClick={() => playScene({ sceneId: 'sun', label: 'Sun & Luminance Rings' })}
            >
              Inspect
            </button>
          </div>
        </article>

        {/* 12. Supernova & Stellar Remnants */}
        <article className="vfx-card vfx-card-stacked">
          <div className="vfx-info">
            <h3>Supernova &amp; Stellar Remnants</h3>
            <p className="vfx-description">
              Sets up the Sun at the right starting radius and plays each stellar evolution phase or
              remnant transition.
            </p>
          </div>
          <div className="vfx-button-row">
            {SUPERNOVA_PHASE_BUTTONS.map((button) => (
              <button
                key={button.phase}
                type="button"
                className={`vfx-action-button ${
                  activeScene.sceneId === 'supernova' && activeScene.sunPhase === button.phase
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  playScene({
                    sceneId: 'supernova',
                    label: `Sun: ${button.label}`,
                    sunPhase: button.phase,
                  })
                }
              >
                {button.label}
              </button>
            ))}
          </div>
        </article>

        {/* 13. Wormhole Portal */}
        <article className="vfx-card vfx-card-stacked">
          <div className="vfx-info">
            <h3>Wormhole Portal</h3>
            <p className="vfx-description">
              Close-up centered Portal executing start emergence, victory swell/collapse, or swallow
              collapse from frame 0.
            </p>
          </div>
          <div className="vfx-button-row">
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'portal' && activeScene.portalAction === 'emerge'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({ sceneId: 'portal', label: 'Portal Emerge', portalAction: 'emerge' })
              }
            >
              Emerge
            </button>
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'portal' && activeScene.portalAction === 'victory'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({
                  sceneId: 'portal',
                  label: 'Portal Victory Entry',
                  portalAction: 'victory',
                })
              }
            >
              Victory Entry
            </button>
            <button
              type="button"
              className={`vfx-action-button danger ${
                activeScene.sceneId === 'portal' && activeScene.portalAction === 'collapse'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({
                  sceneId: 'portal',
                  label: 'Portal Swallow Collapse',
                  portalAction: 'collapse',
                })
              }
            >
              Swallow Collapse
            </button>
          </div>
        </article>

        {/* 14. Floating Score Popups */}
        <article className="vfx-card vfx-card-stacked">
          <div className="vfx-info">
            <h3>Floating Score Popups</h3>
            <p className="vfx-description">
              Frames a centered Planet and launches the selected 3D score and skip-multiplier popup
              from start to fade-out.
            </p>
          </div>
          <div className="vfx-button-row">
            {VFX_BOARD_FLOATING_SCORE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={`vfx-action-button ${
                  activeScene.sceneId === 'floating-scores' &&
                  activeScene.floatingScoreValue === preset.value
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  playScene({
                    sceneId: 'floating-scores',
                    label: `Score ${preset.label}`,
                    floatingScoreValue: preset.value,
                    floatingScoreMultiplier: preset.multiplier,
                  })
                }
              >
                {preset.label}
              </button>
            ))}
          </div>
        </article>

        {/* 15. Navigation & Demo Indicators */}
        <article className="vfx-card vfx-card-stacked continuous">
          <div className="vfx-info">
            <h3>Navigation &amp; Demo Indicators</h3>
            <p className="vfx-description">
              Isolates each navigation overlay across the solar system overview.
            </p>
          </div>
          <div className="vfx-button-row">
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'indicators' && activeScene.indicatorKind === 'orbit-lines'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({
                  sceneId: 'indicators',
                  label: 'Orbit Lines',
                  indicatorKind: 'orbit-lines',
                })
              }
            >
              Orbit Lines
            </button>
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'indicators' && activeScene.indicatorKind === 'target-lines'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({
                  sceneId: 'indicators',
                  label: 'Target Lines',
                  indicatorKind: 'target-lines',
                })
              }
            >
              Target Lines
            </button>
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'indicators' &&
                activeScene.indicatorKind === 'demo-trajectory'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({
                  sceneId: 'indicators',
                  label: 'Demo Trajectory',
                  indicatorKind: 'demo-trajectory',
                })
              }
            >
              Demo Trajectory
            </button>
            <button
              type="button"
              className={`vfx-action-button ${
                activeScene.sceneId === 'indicators' &&
                activeScene.indicatorKind === 'demo-watermark'
                  ? 'active'
                  : ''
              }`}
              onClick={() =>
                playScene({
                  sceneId: 'indicators',
                  label: 'Demo Watermark',
                  indicatorKind: 'demo-watermark',
                })
              }
            >
              Demo Watermark
            </button>
          </div>
        </article>

        {/* 16. Deep-Space Background Layers */}
        <article className="vfx-card vfx-card-stacked continuous">
          <div className="vfx-info">
            <h3>Deep-Space Background Layers</h3>
            <p className="vfx-description">
              Hides foreground objects and aims into deep space showing only the selected sky-dome
              layer (Nebulae, Milky Way, and Galaxies require Advanced Shaders + Medium/High
              Detail).
            </p>
          </div>
          <div className="vfx-button-row">
            {BACKGROUND_LAYER_BUTTONS.map((button) => (
              <button
                key={button.layer}
                type="button"
                className={`vfx-action-button ${
                  activeScene.sceneId === 'background' &&
                  activeScene.backgroundLayer === button.layer
                    ? 'active'
                    : ''
                }`}
                onClick={() =>
                  playScene({
                    sceneId: 'background',
                    label: `Background: ${button.label}`,
                    backgroundLayer: button.layer,
                  })
                }
              >
                {button.label}
              </button>
            ))}
          </div>
        </article>
      </div>
    </div>
  );
}
