/**
 * Game state management using Zustand.
 * Made with the help of Gemini.
 */
import BigNumber from 'bignumber.js';
import { Vector3 } from 'three';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { APP_MIN_LAST_PLANET_DIST } from './app.config';
import {
  DIFFICULTY_DEFAULT_PRESET,
  DIFFICULTY_ENERGY_DIST,
  DIFFICULTY_ENERGY_TIME,
  DIFFICULTY_PRESETS,
  DIFFICULTY_SCORING_INITIAL_SCORE_BASE,
  DIFFICULTY_SCORING_PORTAL_REACH_BONUS,
  DIFFICULTY_SCORING_SKIP_BONUS,
  DIFFICULTY_SCORING_TRAVEL_SCORE_FACTOR,
  DIFFICULTY_SUN_GROWTH,
  type DifficultyParameters,
  type DifficultyPreset,
} from './difficulty.config';
import {
  PHYSICS_SUN_MASS,
  SUN_CORE_SIZE,
  SUN_REMNANT_PROBABILITIES,
  SUN_SUPERNOVA_PROBABILITY_FACTOR,
} from './entities/sun.config';
import {
  DEMO_PLAYER_DEFAULT_SETTINGS,
  type DemoPlayerSettings,
} from './physics/demo-player.config';
import { scaleAsymptotic } from './utils/difficulty';

export interface HighScores {
  allTime: number;
  atLevelFinish: number;
  inStableOrbit: number;
}

/**
 * Independent high score buckets keyed by difficulty preset
 */
export type HighScoresByDifficulty = Record<DifficultyPreset, HighScores>;

/**
 * Creates a fresh zeroed high score record
 */
const createEmptyHighScores = (): HighScores => ({
  allTime: 0,
  atLevelFinish: 0,
  inStableOrbit: 0,
});

/**
 * Creates fresh zeroed high score buckets for every difficulty preset
 */
const createEmptyHighScoresByDifficulty = (): HighScoresByDifficulty => ({
  easy: createEmptyHighScores(),
  normal: createEmptyHighScores(),
  hard: createEmptyHighScores(),
  custom: createEmptyHighScores(),
});

/**
 * Calculates scaled level pacing rates using the active difficulty multipliers
 * @param level - current level index (1-based)
 * @param difficultyParams - active difficulty parameter profile
 */
const calculatePacingFactors = (level: number, difficultyParams: DifficultyParameters) => ({
  sunGrowthRate:
    scaleAsymptotic(
      level,
      DIFFICULTY_SUN_GROWTH.start,
      DIFFICULTY_SUN_GROWTH.limit,
      DIFFICULTY_SUN_GROWTH.halfLife,
    ) * difficultyParams.sunGrowthMultiplier,
  distPenaltyFactor:
    scaleAsymptotic(
      level,
      DIFFICULTY_ENERGY_DIST.start,
      DIFFICULTY_ENERGY_DIST.limit,
      DIFFICULTY_ENERGY_DIST.halfLife,
    ) * difficultyParams.energyDepletionMultiplier,
  timePenaltyFactor:
    scaleAsymptotic(
      level,
      DIFFICULTY_ENERGY_TIME.start,
      DIFFICULTY_ENERGY_TIME.limit,
      DIFFICULTY_ENERGY_TIME.halfLife,
    ) * difficultyParams.energyDepletionMultiplier,
});

export interface FloatingScore {
  id: number;
  value: number;
  multiplier?: number;
  position: Vector3;
  startTime: number;
}

export interface LaserEvent {
  targetIndex: number;
  timestamp: number;
}

/**
 * Supported rendering frame rate cap modes
 */
export type FrameRateLimit = 30 | 60 | 'native';

export type SunStatus =
  'normal' | 'supernova_expanding' | 'supernova_flash' | 'collapsing' | 'remnant';

export interface GameState {
  /** current level number */
  level: number;
  /** total number of planets orbited in the current level */
  planetsOrbited: number;
  /** current player score (energy) */
  score: BigNumber;
  /** total distance the Spaceship has traveled in units */
  distanceTraveled: number;
  /** index of the planet currently being orbited, or null if in free flight */
  orbitingPlanetIndex: number | null;
  /** index of the most recently orbited planet (for skip bonus tracking) */
  lastPlanetIndex: number;
  /** set of indices for planets that have been annihilated */
  annihilatedPlanets: Set<number>;
  /** set of indices for rings that have been annihilated */
  annihilatedRings: Set<number>;
  /** index of the planet most recently annihilated, for one-time physics effects */
  lastAnnihilatedIndex: number | null;
  /** whether the current level has been successfully completed */
  levelFinished: boolean;
  /** whether the mission has failed */
  gameOver: boolean;
  /** whether the initial start screen has been bypassed */
  gameStarted: boolean;
  /** whether the audio prompt has been answered */
  audioPromptAnswered: boolean;
  /** human-readable description of why the game ended */
  gameOverReason: string;
  /** current physical radius of the expanding sun */
  sunRadius: number;
  /** pre-calculated sun expansion rate for the current level */
  sunGrowthRate: number;
  /** the current lifecycle state of the sun */
  sunStatus: SunStatus;
  /** the target radius for the supernova expansion phase */
  sunSupernovaRadius: number;
  /** current mass of the sun, can increase by swallowing planets */
  sunMass: number;
  /** the type of stellar remnant the sun becomes after game over */
  sunRemnant: 'white-dwarf' | 'neutron-star' | 'black-hole' | null;
  /** pre-calculated energy loss per distance traveled for the current level */
  distPenaltyFactor: number;
  /** pre-calculated energy loss per second for the current level */
  timePenaltyFactor: number;
  /** current absolute velocity of the Spaceship */
  velocity: number;
  /** current distance from the Spaceship to the center of the sun */
  distToSun: number;
  /** distance from the sun to the level's objective (portal) */
  lastPlanetDist: number;
  /** world position of the level-finish portal */
  portalPosition: Vector3;
  /** whether the portal position has been properly initialized */
  isPortalInitialized: boolean;
  /** counter incremented on every level change or mission restart to sync systems */
  resetCounter: number;
  /** total number of planets generated for the current level */
  totalPlanets: number;
  /** distance traveled since the last planet was released */
  travelDistanceSinceOrbit: number;
  /** persistent high score tracking for the active difficulty preset */
  highScores: HighScores;
  /** persistent high score records stored separately per difficulty preset */
  highScoresByDifficulty: HighScoresByDifficulty;
  /** whether the Spaceship is currently in its annihilation sequence */
  isDying: boolean;
  /** whether the Spaceship has been Annihilated */
  isSpaceshipAnnihilated: boolean;
  /** whether the Spaceship is currently in its victory orbit sequence */
  isFinishing: boolean;
  /** whether the Spaceship is currently emerging from a starting portal */
  isStarting: boolean;
  /** whether the game is currently loading the level and compiling shaders */
  isLoadingLevel: boolean;
  /** whether GPU shaders have been compiled at least once via compileAsync */
  shadersCompiled: boolean;
  /** whether the game is in debug mode (triggered by URL anchor) */
  isDebug: boolean;
  /** whether the level-finish portal has been consumed/annihilated */
  isPortalAnnihilated: boolean;
  /** active floating point numbers in the 3D scene */
  floatingScores: FloatingScore[];
  /** details of the most recent laser firing event */
  laserEvent: LaserEvent | null;

  // --- Settings ---
  settings: {
    shadows: 'off' | 'basic' | 'advanced';
    shaders: 'off' | 'basic' | 'advanced';
    detailLevel: 'low' | 'medium' | 'high';
    antialiasing: 'low' | 'medium' | 'high';
    autoPerformance: boolean;
    resolutionScale: 'low' | 'medium' | 'high';
    frameRateLimit: FrameRateLimit;
    postProcessing: boolean;
    cameraMode: 'heliocentric' | 'aligned' | 'ship';
    sfxEnabled: boolean;
    musicEnabled: boolean;
    sfxVolume: number;
    musicVolume: number;
    spaceshipDetail: 'low' | 'high';
    difficultyPreset: DifficultyPreset;
    difficultyParams: DifficultyParameters;
    demoPlayer: DemoPlayerSettings;
  };

  /** whether the settings menu is currently open */
  settingsMenuOpen: boolean;
  /** whether the privacy menu is currently open */
  privacyMenuOpen: boolean;
  /** whether the credits menu is currently open */
  creditsMenuOpen: boolean;

  /** updates current velocity in state */
  setVelocity: (val: number) => void;
  /** updates current distance to sun in state */
  setDistToSun: (val: number) => void;
  /** updates objective distance in state */
  setLastPlanetDist: (val: number) => void;
  /** updates portal world position in state */
  setPortalPosition: (pos: Vector3) => void;
  /** sets total planet count for the level */
  setTotalPlanets: (val: number) => void;
  /** sets the debug mode state */
  setIsDebug: (val: boolean) => void;
  /** updates game settings */
  updateSettings: (newSettings: Partial<GameState['settings']>) => void;
  /** selects a difficulty preset and applies its parameters and high scores */
  setDifficultyPreset: (preset: DifficultyPreset) => void;
  /** updates a single difficulty parameter and switches the active preset to custom */
  updateDifficultyParam: <K extends keyof DifficultyParameters>(
    key: K,
    value: DifficultyParameters[K],
  ) => void;
  /** updates Demo Player autopilot configuration options */
  updateDemoPlayerSettings: (partial: Partial<DemoPlayerSettings>) => void;
  /** sets settings menu visibility */
  setSettingsMenuOpen: (isOpen: boolean) => void;
  /** sets privacy menu visibility */
  setPrivacyMenuOpen: (isOpen: boolean) => void;
  /** sets credits menu visibility */
  setCreditsMenuOpen: (isOpen: boolean) => void;
  /** initializes state for a new level */
  initLevel: () => void;
  /** updates the current orbiting planet index and handles capture logic */
  setOrbitingPlanet: (index: number | null, shipPos?: Vector3) => void;
  /** marks a planet as annihilated by index */
  disablePlanet: (index: number) => void;
  /** marks a planet's rings as annihilated by index */
  disableRings: (index: number) => void;
  /** marks the portal as annihilated */
  disablePortal: () => void;
  /** annihilates the specified active planet (or the next active planet in sequence) and any skipped inner planets */
  annihilateNextPlanet: (targetPlanetIndex?: number) => void;
  /** clears the last annihilated planet index from state */
  clearLastAnnihilated: () => void;
  /** adds to distance traveled and applies score penalty */
  addDistance: (distance: number) => void;
  /** applies time-based score penalty */
  tickTime: (deltaTime: number) => void;
  /** batches per-tick velocity, sun distance, travel distance, and time penalty into one state update */
  updateSpaceshipTelemetry: (
    velocity: number,
    distToSun: number,
    distanceDelta: number,
    deltaTime: number,
  ) => void;
  /** flushes authoritative sun state and batched Spaceship telemetry into the store in a single notification */
  syncSimulationTelemetry: (
    sunRadius: number,
    hasSunUpdate: boolean,
    reachedSupernovaBoundary: boolean,
    reachedCollapseTarget: boolean,
    velocity: number,
    distToSun: number,
    distanceDelta: number,
    telemetryDt: number,
    hasTelemetry: boolean,
  ) => void;
  /** calculates sun expansion for the frame */
  growSun: (dt: number) => void;
  /** updates sun status */
  setSunStatus: (status: SunStatus) => void;
  /** adds mass to the sun */
  addSunMass: (mass: number) => void;
  /** triggers the collapse phase */
  triggerCollapse: () => void;
  /** triggers the immediate game over state */
  triggerGameOver: (reason: string) => void;
  /** triggers the start of the final sun sequence */
  triggerSupernova: (reason: string) => void;
  /** finishes the game over state after the supernova */
  completeGameOver: (reason: string) => void;
  /** starts the ship's annihilation sequence */
  startDying: (reason: string) => void;
  /** marks the Spaceship as Annihilated without changing mission status */
  annihilateSpaceship: () => void;
  /** starts the portal victory sequence */
  startFinishing: () => void;
  /** ends the starting portal sequence */
  finishStarting: () => void;
  /** ends the level loading sequence and triggers portal emergence */
  finishLoadingLevel: () => void;
  /** marks that GPU shaders have been compiled, subsequent level loads will skip the loading screen */
  markShadersCompiled: () => void;
  /** bypasses the start screen and begins simulation */
  startGame: () => void;
  /** marks the level as finished and updates high scores */
  finishLevel: () => void;
  /** advances to the next level and increments reset counter */
  startNextLevel: () => void;
  /** resets mission state (optionally returning to start screen) */
  resetGame: (forceReset?: boolean) => void;
  /** restarts the mission directly at the given level (debug tool, level is sanitized to an integer of at least 1) */
  setLevel: (level: number) => void;
  /** spawns a floating point indicator at a specific world position */
  addFloatingScore: (value: number, position: Vector3) => void;
  /** removes a specific floating score by its ID */
  removeFloatingScore: (id: number) => void;
  /** clears all persistent storage and resets the store without triggering immediate re-save */
  clearStoredData: () => void;
}

// --- Action Logic Functions ---

/** shared frozen sentinel returned by no-op action handlers so Zustand skips notifications without allocations */
const EMPTY_PATCH: Partial<GameState> = Object.freeze({});

/**
 * Computes the next sun radius for a single physics step without mutating store state
 * @param currentRadius - current physical sun radius
 * @param sunGrowthRate - level-scaled exponential sun growth rate
 * @param sunStatus - current lifecycle state of the sun
 * @param sunSupernovaRadius - target radius triggering supernova flash
 * @param deltaTime - elapsed physics time step in seconds
 */
export function computeNextSunRadius(
  currentRadius: number,
  sunGrowthRate: number,
  sunStatus: SunStatus,
  sunSupernovaRadius: number,
  deltaTime: number,
): { radius: number; reachedSupernovaBoundary: boolean; reachedCollapseTarget: boolean } {
  if (sunStatus === 'collapsing') {
    const collapseTarget = SUN_CORE_SIZE * 0.1;
    // extremely fast exponential collapse: 1000x smaller every 0.2s game time
    const newRadius = currentRadius * 0.001 ** (deltaTime * 50.0);
    if (newRadius <= collapseTarget) {
      return {
        radius: collapseTarget,
        reachedSupernovaBoundary: false,
        reachedCollapseTarget: true,
      };
    }
    return {
      radius: newRadius,
      reachedSupernovaBoundary: false,
      reachedCollapseTarget: false,
    };
  }

  if (sunStatus === 'normal' || sunStatus === 'supernova_expanding') {
    const exponentialRadius = currentRadius * (1 + sunGrowthRate) ** deltaTime;
    // cap radial expansion speed below the Spaceship velocity cap so every level remains outrunnable
    const maxCappedRadius = currentRadius + DIFFICULTY_SUN_GROWTH.maxRadialSpeed * deltaTime;
    const newRadius = Math.min(exponentialRadius, maxCappedRadius);
    if (newRadius >= sunSupernovaRadius) {
      return {
        radius: sunSupernovaRadius,
        reachedSupernovaBoundary: true,
        reachedCollapseTarget: false,
      };
    }
    return {
      radius: newRadius,
      reachedSupernovaBoundary: false,
      reachedCollapseTarget: false,
    };
  }

  return {
    radius: currentRadius,
    reachedSupernovaBoundary: false,
    reachedCollapseTarget: false,
  };
}

/**
 * Builds the state for a fresh mission that starts at a given level.
 *
 * Shared by `resetGame` (always level 1) and `setLevel` (debug jump to any level) so both
 * reset exactly the same set of fields. Score, counters, sun and loading flags are reset and the
 * reset counter is incremented so all systems regenerate the solar system.
 * @param state - current game state
 * @param level - level to start at (1-based, already sanitized)
 * @param forceReset - whether to return to the start screen
 */
const buildMissionResetState = (
  state: GameState,
  level: number,
  forceReset: boolean,
): Partial<GameState> => {
  const pacingFactors = calculatePacingFactors(level, state.settings.difficultyParams);
  return {
    level,
    planetsOrbited: 0,
    distanceTraveled: 0,
    travelDistanceSinceOrbit: 0,
    score: new BigNumber(DIFFICULTY_SCORING_INITIAL_SCORE_BASE),
    orbitingPlanetIndex: 1 as number | null,
    lastPlanetIndex: 1,
    annihilatedPlanets: new Set<number>(),
    annihilatedRings: new Set<number>(),
    lastAnnihilatedIndex: null,
    levelFinished: false,
    gameOver: false,
    gameStarted: forceReset ? false : state.gameStarted,
    gameOverReason: '',
    sunRadius: SUN_CORE_SIZE,
    sunGrowthRate: pacingFactors.sunGrowthRate,
    sunStatus: 'normal',
    sunSupernovaRadius: APP_MIN_LAST_PLANET_DIST * SUN_SUPERNOVA_PROBABILITY_FACTOR,
    sunMass: PHYSICS_SUN_MASS,
    distPenaltyFactor: pacingFactors.distPenaltyFactor,
    timePenaltyFactor: pacingFactors.timePenaltyFactor,
    velocity: 0,
    distToSun: 0,
    lastPlanetDist: APP_MIN_LAST_PLANET_DIST,
    portalPosition: new Vector3(),
    isPortalInitialized: false,
    resetCounter: state.resetCounter + 1,
    isDying: false,
    isSpaceshipAnnihilated: false,
    isFinishing: false,
    isStarting: state.shadersCompiled,
    isLoadingLevel: !state.shadersCompiled,
    floatingScores: [] as FloatingScore[],
    laserEvent: null,
  };
};

/**
 * Initializes state for a new level.
 * @param difficultyParams - active difficulty parameter profile
 */
const initializeLevel = (difficultyParams: DifficultyParameters) => {
  const level = 1;
  const pacingFactors = calculatePacingFactors(level, difficultyParams);
  return {
    orbitingPlanetIndex: 1 as number | null,
    lastPlanetIndex: 1,
    annihilatedPlanets: new Set<number>(),
    annihilatedRings: new Set<number>(),
    lastAnnihilatedIndex: null as number | null,
    levelFinished: false,
    distanceTraveled: 0,
    travelDistanceSinceOrbit: 0,
    sunRadius: SUN_CORE_SIZE,
    sunGrowthRate: pacingFactors.sunGrowthRate,
    sunStatus: 'normal' as SunStatus,
    sunSupernovaRadius: 1000 * SUN_SUPERNOVA_PROBABILITY_FACTOR,
    sunMass: PHYSICS_SUN_MASS,
    distPenaltyFactor: pacingFactors.distPenaltyFactor,
    timePenaltyFactor: pacingFactors.timePenaltyFactor,
    velocity: 0,
    distToSun: 0,
    lastPlanetDist: 1000,
    portalPosition: new Vector3(),
    isPortalInitialized: false,
    gameOver: false,
    gameOverReason: '',
    isDying: false,
    isSpaceshipAnnihilated: false,
    isFinishing: false,
    isStarting: false,
    isLoadingLevel: true,
    isPortalAnnihilated: false,
    floatingScores: [] as FloatingScore[],
    laserEvent: null as LaserEvent | null,
  };
};

/**
 * Updates the current orbiting planet index and handles capture logic.
 */
const applyOrbitCapture = (
  state: GameState,
  index: number | null,
  shipPos?: Vector3,
): Partial<GameState> => {
  if (index === null) {
    return { orbitingPlanetIndex: null };
  }
  // keep orbital capture physics active during game over observation mode without scoring or skip-annihilation
  if (state.gameOver) {
    return { orbitingPlanetIndex: index };
  }
  if (index !== state.orbitingPlanetIndex) {
    const currentIdx = state.lastPlanetIndex;
    const nextIdx = index;

    // automatically annihilate all planets closer to the sun than the captured one
    const newAnnihilated = new Set(state.annihilatedPlanets);
    let laserTarget: number | null = null;
    for (let i = 1; i < nextIdx; i++) {
      if (!newAnnihilated.has(i)) {
        newAnnihilated.add(i);
        laserTarget = i;
      }
    }

    if (state.isDebug) {
      return {
        orbitingPlanetIndex: index,
        lastPlanetIndex: index,
        planetsOrbited: state.planetsOrbited + 1,
        annihilatedPlanets: newAnnihilated,
        travelDistanceSinceOrbit: 0,
        ...(laserTarget !== null
          ? { laserEvent: { targetIndex: laserTarget, timestamp: performance.now() } }
          : {}),
      };
    }

    // calculate skip bonus: extra points for jumping over planets
    const numSkipped = Math.max(0, nextIdx - currentIdx - 1);
    const skipBonus = numSkipped * DIFFICULTY_SCORING_SKIP_BONUS;

    // exponential multiplier based on planets skipped since last capture
    const multiplier = 2 ** numSkipped;
    const travelPoints =
      state.travelDistanceSinceOrbit * DIFFICULTY_SCORING_TRAVEL_SCORE_FACTOR * multiplier;
    const totalBonus = skipBonus + travelPoints;

    // update score and persistent high scores for the active difficulty preset
    const activePreset = state.settings.difficultyPreset;
    let newScore = state.score;
    const newHighScores = { ...state.highScoresByDifficulty[activePreset] };
    const newHighScoresByDifficulty: HighScoresByDifficulty = {
      ...state.highScoresByDifficulty,
    };
    if (!state.isDebug) {
      newScore = state.score.plus(totalBonus);
      if (!state.settings.demoPlayer.enabled) {
        const sNum = newScore.integerValue().toNumber();
        if (sNum > newHighScores.inStableOrbit) {
          newHighScores.inStableOrbit = sNum;
        }
        if (sNum > newHighScores.allTime) {
          newHighScores.allTime = sNum;
        }
        newHighScoresByDifficulty[activePreset] = newHighScores;
      }
    }

    // spawn a floating point indicator if points were awarded
    const newFloatingScores = [...state.floatingScores];
    if (!state.isDebug && totalBonus > 0 && shipPos) {
      newFloatingScores.push({
        id: Date.now() + Math.random(),
        value: Math.floor(totalBonus),
        multiplier: multiplier > 1 ? multiplier : undefined,
        position: shipPos.clone(),
        startTime: performance.now(),
      });
    }

    return {
      orbitingPlanetIndex: index,
      lastPlanetIndex: index,
      planetsOrbited: state.planetsOrbited + 1,
      annihilatedPlanets: newAnnihilated,
      score: newScore,
      highScores: newHighScores,
      highScoresByDifficulty: newHighScoresByDifficulty,
      floatingScores: newFloatingScores,
      travelDistanceSinceOrbit: 0,
      ...(laserTarget !== null
        ? { laserEvent: { targetIndex: laserTarget, timestamp: performance.now() } }
        : {}),
    };
  }
  return EMPTY_PATCH;
};

/**
 * Marks a planet as annihilated by index.
 */
const annihilatePlanet = (state: GameState, index: number): Partial<GameState> => {
  if (state.annihilatedPlanets.has(index)) {
    return EMPTY_PATCH;
  }
  const nextAnnihilated = new Set(state.annihilatedPlanets);
  nextAnnihilated.add(index);
  return {
    annihilatedPlanets: nextAnnihilated,
    lastAnnihilatedIndex: index,
    // if the current primary target is annihilated, return to free flight
    orbitingPlanetIndex: state.orbitingPlanetIndex === index ? null : state.orbitingPlanetIndex,
  };
};

/**
 * marks a planet's rings as annihilated by index
 */
const annihilateRings = (state: GameState, index: number): Partial<GameState> => {
  if (state.annihilatedRings.has(index)) {
    return EMPTY_PATCH;
  }
  const nextAnnihilatedRings = new Set(state.annihilatedRings);
  nextAnnihilatedRings.add(index);
  return { annihilatedRings: nextAnnihilatedRings };
};

/**
 * Annihilates the target active planet and any active planets closer to the sun
 * @param state - current game state
 * @param targetPlanetIndex - optional explicit planet index to annihilate; defaults to the first active planet
 */
const annihilateNext = (state: GameState, targetPlanetIndex?: number): Partial<GameState> => {
  let resolvedTargetIndex: number | null = null;

  if (targetPlanetIndex !== undefined) {
    // validate explicit target is an active planet within bounds (excluding sun and comets)
    if (
      targetPlanetIndex < 1 ||
      targetPlanetIndex > state.totalPlanets ||
      state.annihilatedPlanets.has(targetPlanetIndex)
    ) {
      return EMPTY_PATCH;
    }
    resolvedTargetIndex = targetPlanetIndex;
  } else {
    // fall back to the first active planet closest to the sun
    for (let planetIndex = 1; planetIndex <= state.totalPlanets; planetIndex++) {
      if (!state.annihilatedPlanets.has(planetIndex)) {
        resolvedTargetIndex = planetIndex;
        break;
      }
    }
  }

  if (resolvedTargetIndex === null) {
    return EMPTY_PATCH;
  }

  // annihilate the targeted planet and all skipped planets closer to the sun
  const nextAnnihilatedPlanets = new Set(state.annihilatedPlanets);
  for (let planetIndex = 1; planetIndex <= resolvedTargetIndex; planetIndex++) {
    nextAnnihilatedPlanets.add(planetIndex);
  }

  // clear orbiting target only if that planet was annihilated (preserve comet orbits)
  const nextOrbitingPlanetIndex =
    state.orbitingPlanetIndex !== null && nextAnnihilatedPlanets.has(state.orbitingPlanetIndex)
      ? null
      : state.orbitingPlanetIndex;

  return {
    annihilatedPlanets: nextAnnihilatedPlanets,
    lastAnnihilatedIndex: resolvedTargetIndex,
    orbitingPlanetIndex: nextOrbitingPlanetIndex,
    laserEvent: { targetIndex: resolvedTargetIndex, timestamp: performance.now() },
  };
};

/**
 * Adds to distance traveled and applies score penalty
 * @param state - Current game state
 * @param distance - Distance traveled during the physics step
 */
const applyDistance = (state: GameState, distance: number): Partial<GameState> => {
  if (
    state.gameOver ||
    state.levelFinished ||
    state.isStarting ||
    state.isLoadingLevel ||
    state.settingsMenuOpen ||
    state.privacyMenuOpen ||
    state.creditsMenuOpen
  ) {
    return EMPTY_PATCH;
  }

  const newTravelDist =
    state.orbitingPlanetIndex === null
      ? state.travelDistanceSinceOrbit + distance
      : state.travelDistanceSinceOrbit;

  if (state.isDebug) {
    return {
      distanceTraveled: state.distanceTraveled + distance,
      travelDistanceSinceOrbit: newTravelDist,
    };
  }

  const penalty = distance * state.distPenaltyFactor;
  const nextScore = state.score.minus(penalty);
  // clamp score at zero without annihilating the spaceship so it can drift through deep space
  const clampedScore = nextScore.lte(0) ? new BigNumber(0) : nextScore;

  return {
    distanceTraveled: state.distanceTraveled + distance,
    score: clampedScore,
    travelDistanceSinceOrbit: newTravelDist,
  };
};

/**
 * Applies time-based score penalty
 * @param state - Current game state
 * @param deltaTime - Elapsed physics time step
 */
const applyTime = (state: GameState, deltaTime: number): Partial<GameState> => {
  if (
    state.gameOver ||
    state.levelFinished ||
    state.isStarting ||
    state.isLoadingLevel ||
    state.settingsMenuOpen ||
    state.privacyMenuOpen ||
    state.creditsMenuOpen
  ) {
    return EMPTY_PATCH;
  }

  if (state.isDebug) {
    return EMPTY_PATCH;
  }

  const penalty = deltaTime * state.timePenaltyFactor;
  const nextScore = state.score.minus(penalty);
  // clamp score at zero without annihilating the spaceship so it can drift through deep space
  const clampedScore = nextScore.lte(0) ? new BigNumber(0) : nextScore;

  return { score: clampedScore };
};

/**
 * Applies the authoritative sun radius and lifecycle transitions computed by the fixed-timestep loop
 * @param state - current game state
 * @param sunRadius - authoritative sun radius from the non-reactive telemetry holder
 * @param hasSunUpdate - whether the sun radius or transition flags changed since the last sync
 * @param reachedSupernovaBoundary - whether the sun reached its supernova boundary
 * @param reachedCollapseTarget - whether a collapsing sun reached its collapse target radius
 */
const applyAuthoritativeSunState = (
  state: GameState,
  sunRadius: number,
  hasSunUpdate: boolean,
  reachedSupernovaBoundary: boolean,
  reachedCollapseTarget: boolean,
): Partial<GameState> => {
  if (!hasSunUpdate) {
    return EMPTY_PATCH;
  }
  if (
    state.isStarting ||
    state.isLoadingLevel ||
    state.settingsMenuOpen ||
    state.privacyMenuOpen ||
    state.creditsMenuOpen
  ) {
    return EMPTY_PATCH;
  }

  if (state.sunStatus === 'collapsing') {
    if (reachedCollapseTarget) {
      return { sunRadius, sunStatus: 'remnant' };
    }
    return sunRadius === state.sunRadius ? EMPTY_PATCH : { sunRadius };
  }

  if (state.sunStatus === 'normal' || state.sunStatus === 'supernova_expanding') {
    if (reachedSupernovaBoundary) {
      // reaching the boundary while still normal means the sun swallowed the system before the portal check fired
      if (state.sunStatus === 'normal' && !state.levelFinished && !state.isFinishing) {
        return {
          sunRadius,
          sunStatus: 'supernova_flash',
          gameOverReason: state.gameOverReason || 'The sun consumed the system',
          gameOver: true,
          isDying: false,
        };
      }
      return { sunRadius, sunStatus: 'supernova_flash' };
    }
    return sunRadius === state.sunRadius ? EMPTY_PATCH : { sunRadius };
  }

  return EMPTY_PATCH;
};

/**
 * Applies per-tick Spaceship velocity, sun distance, traveled distance, and time penalty in one update
 * @param state - current game state
 * @param velocity - reported world speed of the Spaceship
 * @param distToSun - distance from the Spaceship to the sun center
 * @param distanceDelta - travel distance accumulated during the physics step
 * @param deltaTime - elapsed physics time step
 * @param isGameOverOverride - optional effective game-over flag from a concurrent sun transition
 */
const applySpaceshipTelemetry = (
  state: GameState,
  velocity: number,
  distToSun: number,
  distanceDelta: number,
  deltaTime: number,
  isGameOverOverride?: boolean,
): Partial<GameState> => {
  const effectiveGameOver = isGameOverOverride ?? state.gameOver;
  const isPausedOrEnded =
    effectiveGameOver ||
    state.levelFinished ||
    state.isStarting ||
    state.isLoadingLevel ||
    state.settingsMenuOpen ||
    state.privacyMenuOpen ||
    state.creditsMenuOpen;

  if (isPausedOrEnded) {
    if (velocity === state.velocity && distToSun === state.distToSun) {
      return EMPTY_PATCH;
    }
    return { velocity, distToSun };
  }

  const nextDistanceTraveled = state.distanceTraveled + distanceDelta;
  const nextTravelDistanceSinceOrbit =
    state.orbitingPlanetIndex === null
      ? state.travelDistanceSinceOrbit + distanceDelta
      : state.travelDistanceSinceOrbit;

  if (state.isDebug) {
    return {
      velocity,
      distToSun,
      distanceTraveled: nextDistanceTraveled,
      travelDistanceSinceOrbit: nextTravelDistanceSinceOrbit,
    };
  }

  const distancePenalty = distanceDelta * state.distPenaltyFactor;
  const scoreAfterDistanceRaw = state.score.minus(distancePenalty);
  // clamp score at zero without annihilating the Spaceship so it can drift through deep space
  const scoreAfterDistance = scoreAfterDistanceRaw.lte(0)
    ? new BigNumber(0)
    : scoreAfterDistanceRaw;

  const timePenalty = deltaTime * state.timePenaltyFactor;
  const scoreAfterTimeRaw = scoreAfterDistance.minus(timePenalty);
  const clampedScore = scoreAfterTimeRaw.lte(0) ? new BigNumber(0) : scoreAfterTimeRaw;

  return {
    velocity,
    distToSun,
    distanceTraveled: nextDistanceTraveled,
    travelDistanceSinceOrbit: nextTravelDistanceSinceOrbit,
    score: clampedScore,
  };
};

/**
 * Applies authoritative sun state and batched Spaceship telemetry in a single store transition
 * @param state - current game state
 * @param sunRadius - authoritative sun radius from the non-reactive telemetry holder
 * @param hasSunUpdate - whether the sun radius or transition flags changed since the previous sync
 * @param reachedSupernovaBoundary - whether the sun reached its supernova boundary
 * @param reachedCollapseTarget - whether a collapsing sun reached its collapse target radius
 * @param velocity - latest reported world speed of the Spaceship
 * @param distToSun - latest distance from the Spaceship to the sun center
 * @param distanceDelta - accumulated travel distance since the previous sync
 * @param telemetryDt - accumulated physics time step since the previous sync
 * @param hasTelemetry - whether Spaceship telemetry fields should be updated
 */
const applySimulationTelemetrySync = (
  state: GameState,
  sunRadius: number,
  hasSunUpdate: boolean,
  reachedSupernovaBoundary: boolean,
  reachedCollapseTarget: boolean,
  velocity: number,
  distToSun: number,
  distanceDelta: number,
  telemetryDt: number,
  hasTelemetry: boolean,
): Partial<GameState> => {
  const sunPatch = applyAuthoritativeSunState(
    state,
    sunRadius,
    hasSunUpdate,
    reachedSupernovaBoundary,
    reachedCollapseTarget,
  );
  const telemetryPatch = hasTelemetry
    ? applySpaceshipTelemetry(
        state,
        velocity,
        distToSun,
        distanceDelta,
        telemetryDt,
        sunPatch.gameOver ?? state.gameOver,
      )
    : EMPTY_PATCH;

  if (sunPatch === EMPTY_PATCH && telemetryPatch === EMPTY_PATCH) {
    return EMPTY_PATCH;
  }
  if (sunPatch === EMPTY_PATCH) {
    return telemetryPatch;
  }
  if (telemetryPatch === EMPTY_PATCH) {
    return sunPatch;
  }
  return {
    ...sunPatch,
    ...telemetryPatch,
  };
};

/** cached references for persisted slices so non-persisted 60 Hz updates skip JSON.stringify and localStorage writes */
let lastPersistedSettings: GameState['settings'] | null = null;
let lastPersistedHighScores: HighScores | null = null;
let lastPersistedHighScoresByDifficulty: HighScoresByDifficulty | null = null;

/**
 * Clears cached persisted slice references after clearing storage
 */
const resetPersistedSliceCache = () => {
  lastPersistedSettings = null;
  lastPersistedHighScores = null;
  lastPersistedHighScoresByDifficulty = null;
};

/**
 * Custom persist storage wrapper that skips serialization when persisted references are unchanged
 */
const selectiveLocalStorage = {
  getItem: (name: string) => {
    const rawValue = localStorage.getItem(name);
    if (!rawValue) {
      return null;
    }
    try {
      return JSON.parse(rawValue);
    } catch {
      return null;
    }
  },
  setItem: (
    name: string,
    value: {
      state?: {
        settings?: GameState['settings'];
        highScores?: HighScores;
        highScoresByDifficulty?: HighScoresByDifficulty;
      };
    },
  ) => {
    const nextState = value?.state;
    if (
      nextState &&
      nextState.settings === lastPersistedSettings &&
      nextState.highScores === lastPersistedHighScores &&
      nextState.highScoresByDifficulty === lastPersistedHighScoresByDifficulty
    ) {
      return;
    }
    if (nextState) {
      lastPersistedSettings = nextState.settings ?? null;
      lastPersistedHighScores = nextState.highScores ?? null;
      lastPersistedHighScoresByDifficulty = nextState.highScoresByDifficulty ?? null;
    }
    localStorage.setItem(name, JSON.stringify(value));
  },
  removeItem: (name: string) => {
    resetPersistedSliceCache();
    localStorage.removeItem(name);
  },
};

/**
 * calculates sun expansion for the frame
 */
const applySunGrowth = (state: GameState, dt: number): Partial<GameState> => {
  if (
    state.isStarting ||
    state.isLoadingLevel ||
    state.settingsMenuOpen ||
    state.privacyMenuOpen ||
    state.creditsMenuOpen
  ) {
    return EMPTY_PATCH;
  }

  const nextSun = computeNextSunRadius(
    state.sunRadius,
    state.sunGrowthRate,
    state.sunStatus,
    state.sunSupernovaRadius,
    dt,
  );

  // Handle collapse phase (radius decreases in store too for physics)
  if (state.sunStatus === 'collapsing') {
    if (nextSun.reachedCollapseTarget) {
      return { sunRadius: nextSun.radius, sunStatus: 'remnant' };
    }
    return { sunRadius: nextSun.radius };
  }

  // Normal growth (continues even after game over/finish until it hits supernova boundary)
  if (state.sunStatus === 'normal' || state.sunStatus === 'supernova_expanding') {
    // Check if it reached the supernova boundary
    if (nextSun.reachedSupernovaBoundary) {
      // reaching the boundary while still normal means the sun swallowed the system without the portal
      // check firing first (the portal can orbit beyond the randomized boundary), so end the run too
      if (state.sunStatus === 'normal' && !state.levelFinished && !state.isFinishing) {
        return {
          sunRadius: state.sunSupernovaRadius,
          sunStatus: 'supernova_flash',
          gameOverReason: state.gameOverReason || 'The sun consumed the system',
          gameOver: true,
          isDying: false,
        };
      }
      return { sunRadius: state.sunSupernovaRadius, sunStatus: 'supernova_flash' };
    }

    return { sunRadius: nextSun.radius };
  }

  return EMPTY_PATCH;
};

/**
 * Starts the portal victory sequence and annihilates any skipped planets
 * @param state - current game state
 */
const applyStartFinishing = (state: GameState): Partial<GameState> => {
  if (state.isFinishing || state.levelFinished) {
    return EMPTY_PATCH;
  }

  // automatically annihilate all remaining active planets (indices 1..totalPlanets, excluding sun and comets)
  const nextAnnihilatedPlanets = new Set(state.annihilatedPlanets);
  let laserTargetIndex: number | null = null;
  for (let planetIndex = 1; planetIndex <= state.totalPlanets; planetIndex++) {
    if (!nextAnnihilatedPlanets.has(planetIndex)) {
      nextAnnihilatedPlanets.add(planetIndex);
      laserTargetIndex = planetIndex;
    }
  }

  // clear orbiting target if it was annihilated as part of finishing
  const nextOrbitingPlanetIndex =
    state.orbitingPlanetIndex !== null && nextAnnihilatedPlanets.has(state.orbitingPlanetIndex)
      ? null
      : state.orbitingPlanetIndex;

  // emit laser event only if at least one skipped planet was annihilated
  const laserEventUpdate =
    laserTargetIndex !== null
      ? { laserEvent: { targetIndex: laserTargetIndex, timestamp: performance.now() } }
      : {};

  if (state.isDebug) {
    return {
      isFinishing: true,
      levelFinished: true,
      annihilatedPlanets: nextAnnihilatedPlanets,
      orbitingPlanetIndex: nextOrbitingPlanetIndex,
      ...laserEventUpdate,
    };
  }

  // calculate skip multiplier and portal reach bonus
  const skippedPlanetCount = Math.max(0, state.totalPlanets - state.lastPlanetIndex);
  const skipMultiplier = 2 ** skippedPlanetCount;
  const portalReachBonus = DIFFICULTY_SCORING_PORTAL_REACH_BONUS * skipMultiplier;

  const nextScore = state.score.plus(portalReachBonus);
  const nextFloatingScores = [...state.floatingScores];
  nextFloatingScores.push({
    id: Date.now() + Math.random(),
    value: Math.floor(portalReachBonus),
    multiplier: skipMultiplier > 1 ? skipMultiplier : undefined,
    position: state.portalPosition.clone(),
    startTime: performance.now(),
  });

  return {
    isFinishing: true,
    annihilatedPlanets: nextAnnihilatedPlanets,
    orbitingPlanetIndex: nextOrbitingPlanetIndex,
    score: nextScore,
    floatingScores: nextFloatingScores,
    ...laserEventUpdate,
  };
};

/**
 * global state store for the game using Zustand
 */
export const useGameStore = create<GameState>()(
  persist(
    (set) => ({
      level: 1,
      planetsOrbited: 0,
      score: new BigNumber(DIFFICULTY_SCORING_INITIAL_SCORE_BASE),
      distanceTraveled: 0,
      orbitingPlanetIndex: null as number | null,
      lastPlanetIndex: 0,
      annihilatedPlanets: new Set<number>(),
      annihilatedRings: new Set<number>(),
      lastAnnihilatedIndex: null as number | null,
      levelFinished: false,
      gameOver: false,
      gameStarted: false,
      audioPromptAnswered: false,
      gameOverReason: '',
      sunRadius: SUN_CORE_SIZE,
      ...calculatePacingFactors(1, DIFFICULTY_PRESETS.easy),
      sunStatus: 'normal',
      sunSupernovaRadius: 0,
      sunMass: PHYSICS_SUN_MASS,
      velocity: 0,
      distToSun: 0,
      lastPlanetDist: APP_MIN_LAST_PLANET_DIST,
      portalPosition: new Vector3(),
      isPortalInitialized: false,
      totalPlanets: 0,
      travelDistanceSinceOrbit: 0,
      resetCounter: 0,
      isDying: false,
      isSpaceshipAnnihilated: false,
      isFinishing: false,
      isStarting: false,
      isLoadingLevel: true,
      shadersCompiled: false,
      isDebug: false,
      isPortalAnnihilated: false,
      floatingScores: [] as FloatingScore[],
      laserEvent: null as LaserEvent | null,
      sunRemnant: null,

      settingsMenuOpen: false,
      privacyMenuOpen: false,
      creditsMenuOpen: false,

      settings: {
        shadows: 'advanced',
        shaders: 'advanced',
        detailLevel: 'high',
        antialiasing: 'high',
        autoPerformance: true,
        resolutionScale: 'high',
        frameRateLimit: 'native',
        postProcessing: true,
        cameraMode: 'heliocentric',
        sfxEnabled: true,
        musicEnabled: true,
        sfxVolume: 1.0,
        musicVolume: 1.0,
        spaceshipDetail: 'high',
        difficultyPreset: DIFFICULTY_DEFAULT_PRESET,
        difficultyParams: { ...DIFFICULTY_PRESETS.easy },
        demoPlayer: { ...DEMO_PLAYER_DEFAULT_SETTINGS },
      },

      highScores: createEmptyHighScores(),
      highScoresByDifficulty: createEmptyHighScoresByDifficulty(),

      setVelocity: (val) => set({ velocity: val }),
      setDistToSun: (val) => set({ distToSun: val }),
      setLastPlanetDist: (val) =>
        set({
          lastPlanetDist: val,
          sunSupernovaRadius: val * (1 + (SUN_SUPERNOVA_PROBABILITY_FACTOR - 1) * Math.random()),
        }),
      setPortalPosition: (pos) =>
        set((state) => {
          if (state.portalPosition.distanceToSquared(pos) < 0.01) {
            return state;
          }
          return { portalPosition: pos.clone(), isPortalInitialized: true };
        }),
      setTotalPlanets: (val) => set({ totalPlanets: val }),
      setIsDebug: (val) => set({ isDebug: val }),
      updateSettings: (newSettings) =>
        set((state) => ({
          settings: { ...state.settings, ...newSettings },
        })),
      setDifficultyPreset: (preset) =>
        set((state) => {
          const nextDifficultyParams =
            preset === 'custom'
              ? { ...state.settings.difficultyParams }
              : { ...DIFFICULTY_PRESETS[preset] };
          const pacingFactors = calculatePacingFactors(state.level, nextDifficultyParams);
          return {
            settings: {
              ...state.settings,
              difficultyPreset: preset,
              difficultyParams: nextDifficultyParams,
            },
            highScores: { ...state.highScoresByDifficulty[preset] },
            sunGrowthRate: pacingFactors.sunGrowthRate,
            distPenaltyFactor: pacingFactors.distPenaltyFactor,
            timePenaltyFactor: pacingFactors.timePenaltyFactor,
            // regenerate level 1 immediately when changing preset on the start screen
            resetCounter: state.gameStarted ? state.resetCounter : state.resetCounter + 1,
          };
        }),
      updateDifficultyParam: (key, value) =>
        set((state) => {
          const nextDifficultyParams: DifficultyParameters = {
            ...state.settings.difficultyParams,
            [key]: value,
          };
          const pacingFactors = calculatePacingFactors(state.level, nextDifficultyParams);
          return {
            settings: {
              ...state.settings,
              difficultyPreset: 'custom',
              difficultyParams: nextDifficultyParams,
            },
            highScores: { ...state.highScoresByDifficulty.custom },
            sunGrowthRate: pacingFactors.sunGrowthRate,
            distPenaltyFactor: pacingFactors.distPenaltyFactor,
            timePenaltyFactor: pacingFactors.timePenaltyFactor,
            // regenerate level 1 immediately when changing preset on the start screen
            resetCounter: state.gameStarted ? state.resetCounter : state.resetCounter + 1,
          };
        }),
      updateDemoPlayerSettings: (partial) =>
        set((state) => ({
          settings: {
            ...state.settings,
            demoPlayer: {
              ...state.settings.demoPlayer,
              ...partial,
            },
          },
        })),
      setSettingsMenuOpen: (isOpen) => set({ settingsMenuOpen: isOpen }),
      setPrivacyMenuOpen: (isOpen) => set({ privacyMenuOpen: isOpen }),
      setCreditsMenuOpen: (isOpen) => set({ creditsMenuOpen: isOpen }),
      initLevel: () =>
        set((state) => {
          const skipLoading = state.shadersCompiled;
          return {
            ...initializeLevel(state.settings.difficultyParams),
            isLoadingLevel: !skipLoading,
            isStarting: skipLoading,
          };
        }),
      setOrbitingPlanet: (index, shipPos) =>
        set((state) => {
          const patch = applyOrbitCapture(state, index, shipPos);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      disablePlanet: (index) =>
        set((state) => {
          const patch = annihilatePlanet(state, index);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      disableRings: (index) =>
        set((state) => {
          const patch = annihilateRings(state, index);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      disablePortal: () => set({ isPortalAnnihilated: true }),
      annihilateNextPlanet: (targetPlanetIndex) =>
        set((state) => {
          const patch = annihilateNext(state, targetPlanetIndex);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      clearLastAnnihilated: () => set({ lastAnnihilatedIndex: null }),
      addDistance: (distance) =>
        set((state) => {
          const patch = applyDistance(state, distance);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      tickTime: (deltaTime) =>
        set((state) => {
          const patch = applyTime(state, deltaTime);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      updateSpaceshipTelemetry: (velocity, distToSun, distanceDelta, deltaTime) =>
        set((state) => {
          const patch = applySpaceshipTelemetry(
            state,
            velocity,
            distToSun,
            distanceDelta,
            deltaTime,
          );
          return patch === EMPTY_PATCH ? state : patch;
        }),
      syncSimulationTelemetry: (
        sunRadius,
        hasSunUpdate,
        reachedSupernovaBoundary,
        reachedCollapseTarget,
        velocity,
        distToSun,
        distanceDelta,
        telemetryDt,
        hasTelemetry,
      ) =>
        set((state) => {
          const patch = applySimulationTelemetrySync(
            state,
            sunRadius,
            hasSunUpdate,
            reachedSupernovaBoundary,
            reachedCollapseTarget,
            velocity,
            distToSun,
            distanceDelta,
            telemetryDt,
            hasTelemetry,
          );
          return patch === EMPTY_PATCH ? state : patch;
        }),
      growSun: (dt) =>
        set((state) => {
          const patch = applySunGrowth(state, dt);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      setSunStatus: (status) => set({ sunStatus: status }),
      addSunMass: (mass) => set((state) => ({ sunMass: state.sunMass + mass })),
      triggerGameOver: (reason) =>
        set((state) => {
          // prevent overriding a completed or finishing level during victory observation mode
          if (state.levelFinished || state.isFinishing) {
            return state;
          }
          return { gameOver: true, gameOverReason: reason, isDying: false };
        }),
      triggerSupernova: (reason) =>
        set((state) => {
          if (state.sunStatus !== 'normal') {
            return state;
          }
          // keep victory observation mode intact while allowing the supernova sequence to play
          if (state.levelFinished || state.isFinishing) {
            return {
              sunStatus: 'supernova_expanding',
              sunSupernovaRadius: state.lastPlanetDist,
            };
          }
          return {
            sunStatus: 'supernova_expanding',
            sunSupernovaRadius: state.lastPlanetDist,
            gameOverReason: reason,
            gameOver: true,
            isDying: false,
          };
        }),
      triggerCollapse: () =>
        set((state) => {
          if (state.sunStatus !== 'supernova_flash') {
            return state;
          }

          let remnant: 'white-dwarf' | 'neutron-star' | 'black-hole' = 'white-dwarf';
          const r = Math.random();
          if (r < SUN_REMNANT_PROBABILITIES.blackHole) {
            remnant = 'black-hole';
          } else if (
            r <
            SUN_REMNANT_PROBABILITIES.blackHole + SUN_REMNANT_PROBABILITIES.neutronStar
          ) {
            remnant = 'neutron-star';
          }

          // mass change on collapse
          let newMass = state.sunMass;
          if (remnant === 'white-dwarf') {
            newMass = PHYSICS_SUN_MASS * 0.5;
          } else if (remnant === 'neutron-star') {
            newMass = PHYSICS_SUN_MASS * 0.8;
          }

          return {
            sunStatus: 'collapsing',
            sunRemnant: remnant,
            sunMass: newMass,
          };
        }),
      completeGameOver: (reason: string) =>
        set((state) => {
          if (state.levelFinished || state.isFinishing) {
            return state;
          }
          return {
            gameOver: true,
            gameOverReason: reason,
            isDying: false,
          };
        }),
      startDying: (reason) =>
        set((state) => {
          if (state.isDying || state.gameOver || state.levelFinished || state.isFinishing) {
            return state;
          }
          return {
            isDying: true,
            isSpaceshipAnnihilated: true,
            gameOverReason: reason,
          };
        }),
      annihilateSpaceship: () =>
        set((state) => {
          // ignore if already Annihilated or during victory/finishing observation mode
          if (state.isSpaceshipAnnihilated || state.levelFinished || state.isFinishing) {
            return state;
          }
          return {
            isSpaceshipAnnihilated: true,
          };
        }),
      startFinishing: () =>
        set((state) => {
          const patch = applyStartFinishing(state);
          return patch === EMPTY_PATCH ? state : patch;
        }),
      finishStarting: () => set({ isStarting: false }),
      finishLoadingLevel: () => set({ isLoadingLevel: false, isStarting: true }),
      markShadersCompiled: () => set({ shadersCompiled: true }),
      startGame: () => set({ gameStarted: true }),
      finishLevel: () =>
        set((state) => {
          if (state.isDebug || state.settings.demoPlayer.enabled) {
            return {
              levelFinished: true,
              isFinishing: false,
            };
          }
          const activePreset = state.settings.difficultyPreset;
          const sNum = state.score.integerValue().toNumber();
          const newHighScores = { ...state.highScoresByDifficulty[activePreset] };
          if (sNum > newHighScores.atLevelFinish) {
            newHighScores.atLevelFinish = sNum;
          }
          if (sNum > newHighScores.allTime) {
            newHighScores.allTime = sNum;
          }
          const newHighScoresByDifficulty: HighScoresByDifficulty = {
            ...state.highScoresByDifficulty,
            [activePreset]: newHighScores,
          };
          return {
            levelFinished: true,
            highScores: newHighScores,
            highScoresByDifficulty: newHighScoresByDifficulty,
            isFinishing: false,
          };
        }),
      startNextLevel: () =>
        set((state) => {
          const nextLevel = state.level + 1;
          const pacingFactors = calculatePacingFactors(nextLevel, state.settings.difficultyParams);
          return {
            level: nextLevel,
            levelFinished: false,
            orbitingPlanetIndex: 1 as number | null,
            lastPlanetIndex: 1,
            annihilatedPlanets: new Set<number>(),
            annihilatedRings: new Set<number>(),
            lastAnnihilatedIndex: null,
            sunRadius: SUN_CORE_SIZE,
            sunGrowthRate: pacingFactors.sunGrowthRate,
            sunStatus: 'normal',
            sunSupernovaRadius: APP_MIN_LAST_PLANET_DIST * SUN_SUPERNOVA_PROBABILITY_FACTOR,
            sunMass: PHYSICS_SUN_MASS,
            distPenaltyFactor: pacingFactors.distPenaltyFactor,
            timePenaltyFactor: pacingFactors.timePenaltyFactor,
            velocity: 0,
            distToSun: 0,
            lastPlanetDist: APP_MIN_LAST_PLANET_DIST,
            portalPosition: new Vector3(),
            isPortalInitialized: false,
            resetCounter: state.resetCounter + 1,
            isDying: false,
            isSpaceshipAnnihilated: false,
            isFinishing: false,
            isStarting: state.shadersCompiled,
            isLoadingLevel: !state.shadersCompiled,
            travelDistanceSinceOrbit: 0,
            laserEvent: null,
          };
        }),
      resetGame: (forceReset = false) =>
        set((state) => buildMissionResetState(state, 1, forceReset)),
      setLevel: (level) =>
        set((state) => {
          // ignore non-numeric input (NaN, Infinity) and clamp to an integer of at least 1
          if (!Number.isFinite(level)) {
            return state;
          }
          return buildMissionResetState(state, Math.max(1, Math.floor(level)), false);
        }),
      addFloatingScore: (value, position) =>
        set((state) => ({
          floatingScores: [
            ...state.floatingScores,
            {
              id: Date.now() + Math.random(),
              value,
              position: position.clone(),
              startTime: performance.now(),
            },
          ],
        })),
      removeFloatingScore: (id) =>
        set((state) => ({
          floatingScores: state.floatingScores.filter((s) => s.id !== id),
        })),
      clearStoredData: () => {
        // 1. clear the underlying storage first
        resetPersistedSliceCache();
        localStorage.removeItem('slingularity-storage');
        // 2. optionally reset the in-memory state to defaults (if needed before reload)
        // 3. we rely on window.location.href or reload to start fresh
      },
    }),
    {
      name: 'slingularity-storage',
      storage: selectiveLocalStorage,
      partialize: (state) => ({
        settings: state.settings,
        highScores: state.highScores,
        highScoresByDifficulty: state.highScoresByDifficulty,
      }),
      // handle hydration for BigNumber, Set, and backwards-compatible difficulty migration
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.score = new BigNumber(state.score || DIFFICULTY_SCORING_INITIAL_SCORE_BASE);
          state.annihilatedPlanets = new Set(state.annihilatedPlanets || []);
          state.annihilatedRings = new Set(state.annihilatedRings || []);

          const preset: DifficultyPreset =
            state.settings?.difficultyPreset ?? DIFFICULTY_DEFAULT_PRESET;
          const params: DifficultyParameters = state.settings?.difficultyParams ?? {
            ...(preset === 'custom' ? DIFFICULTY_PRESETS.easy : DIFFICULTY_PRESETS[preset]),
          };
          const rawFrameRateLimit = state.settings?.frameRateLimit;
          const frameRateLimit: FrameRateLimit =
            rawFrameRateLimit === 30 || rawFrameRateLimit === 60 || rawFrameRateLimit === 'native'
              ? rawFrameRateLimit
              : 'native';
          state.settings = {
            ...state.settings,
            frameRateLimit,
            difficultyPreset: preset,
            difficultyParams: params,
            demoPlayer: {
              ...DEMO_PLAYER_DEFAULT_SETTINGS,
              ...state.settings?.demoPlayer,
              // never boot straight into demo mode after refreshing the page
              enabled: false,
            },
          };

          if (!state.highScoresByDifficulty) {
            const migrated = createEmptyHighScoresByDifficulty();
            if (state.highScores) {
              migrated[preset] = { ...state.highScores };
            }
            state.highScoresByDifficulty = migrated;
          }
          state.highScores = { ...state.highScoresByDifficulty[preset] };

          const pacingFactors = calculatePacingFactors(state.level, params);
          state.sunGrowthRate = pacingFactors.sunGrowthRate;
          state.distPenaltyFactor = pacingFactors.distPenaltyFactor;
          state.timePenaltyFactor = pacingFactors.timePenaltyFactor;

          // seed reference cache so the first non-persisted gameplay tick skips localStorage writes
          lastPersistedSettings = state.settings;
          lastPersistedHighScores = state.highScores;
          lastPersistedHighScoresByDifficulty = state.highScoresByDifficulty;
        }
      },
    },
  ),
);
