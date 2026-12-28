/**
 * Configuration for the sun's exponential growth.
 */
export const DIFFICULTY_SUN_GROWTH = {
  /** The base exponential growth rate at Level 1. */
  start: 2.0,
  /** The maximum growth rate the sun can reach. */
  limit: 6.0,
  /** Number of levels to reach 50% of the maximum growth increase. */
  halfLife: 10.0,
  /** Maximum radial expansion speed in game units per simulation second (kept below SOLAR_SYSTEM_VELOCITY_MAX). */
  maxRadialSpeed: 900.0,
};

/**
 * Configuration for the planet's Atmosphere (gravity zone) ratio.
 * The physical Atmosphere radius is calculated as PlanetRadius * Multiplier.
 * Note: The visual glow includes an additional buffer equal to the spaceship's radius.
 */
export const DIFFICULTY_ATMOSPHERE = {
  /** The absolute minimum multiplier (floor) regardless of level. */
  minFactor: 4.5,
  /** The maximum multiplier available at Level 1. */
  maxFactorStart: 9.0,
  /** The limit that the maximum multiplier approaches at high levels. */
  maxFactorLimit: 6.0,
  /** Number of levels to reach 50% of the range reduction. */
  halfLife: 8.0,
};

/**
 * Configuration for planet visual radius.
 */
export const DIFFICULTY_PLANET_SIZE = {
  /** The minimum planet radius at Level 1. */
  minStart: 8.0,
  /** The limit for minimum planet radius as difficulty increases. */
  minLimit: 4.0,
  /** The maximum planet radius at Level 1. */
  maxStart: 11.0,
  /** The limit for maximum planet radius as difficulty increases. */
  maxLimit: 6.0,
  /** Number of levels to reach 50% of the size reduction. */
  halfLife: 12.0,
};

/**
 * Configuration for energy depletion based on distance traveled.
 */
export const DIFFICULTY_ENERGY_DIST = {
  /** Energy lost per game unit traveled at Level 1. */
  start: 5.0,
  /** The maximum possible energy loss per distance unit. */
  limit: 20.0,
  /** Number of levels to reach 50% of the penalty increase. */
  halfLife: 15.0,
};

/**
 * Configuration for energy depletion based on elapsed time.
 */
export const DIFFICULTY_ENERGY_TIME = {
  /** Energy lost per second at Level 1. */
  start: 25.0,
  /** The maximum possible energy loss per second. */
  limit: 120.0,
  /** Number of levels to reach 50% of the penalty increase. */
  halfLife: 15.0,
};

/**
 * Configuration for the radial gap between consecutive planets.
 */
export const DIFFICULTY_PLANET_GAP = {
  /** The average radial gap at Level 1. */
  start: 45.0,
  /** The maximum average radial gap allowed. */
  limit: 100.0,
  /** Number of levels to reach 50% of the gap expansion. */
  halfLife: 10.0,
};

/**
 * Configuration for the Spaceship's initial orbital speed when a mission starts.
 */
export const DIFFICULTY_INITIAL_ORBIT_SPEED = {
  /** Initial speed at Level 1. */
  start: 400.0,
  /** The maximum initial speed the ship can start with. */
  limit: 700.0,
  /** Number of levels to reach 50% of the speed increase. */
  halfLife: 15.0,
};

// --- Fixed Difficulty Parameters ---
/**
 * Configuration for the number of planets generated per level
 * Uses asymptotic scaling so solar systems remain realistic and playable at high levels.
 */
export const DIFFICULTY_PLANET_COUNT = {
  /** Number of planets at Level 1. */
  start: 1.0,
  /** Maximum number of planets approached at high levels. */
  limit: 25.0,
  /** Number of levels to reach 50% of the planet count increase. */
  halfLife: 10.0,
};

/** The starting energy value (score) at the beginning of a mission. */
export const DIFFICULTY_SCORING_INITIAL_SCORE_BASE = 10000.0;

/** Score value below which the Hud indicator turns red to warn the player. */
export const DIFFICULTY_SCORING_SCORE_CRITICAL_THRESHOLD = 5000.0;

/** Base bonus score awarded for skipping a planet. */
export const DIFFICULTY_SCORING_SKIP_BONUS = 1000.0;

/** Multiplier for distance traveled between orbits to award score. */
export const DIFFICULTY_SCORING_TRAVEL_SCORE_FACTOR = 50.0;

/** Fixed bonus score awarded for reaching the end target portal. */
export const DIFFICULTY_SCORING_PORTAL_REACH_BONUS = 2500.0;

/**
 * Available difficulty presets controlling both physics assist and pacing multipliers
 */
export type DifficultyPreset = 'easy' | 'normal' | 'hard' | 'custom';

/**
 * Human-readable labels for each difficulty preset
 */
export const DIFFICULTY_PRESET_LABELS: Record<DifficultyPreset, string> = {
  easy: 'Easy',
  normal: 'Normal',
  hard: 'Hard',
  custom: 'Custom',
};

/**
 * Concise player-facing descriptions for each difficulty preset
 */
export const DIFFICULTY_PRESET_DESCRIPTIONS: Record<DifficultyPreset, string> = {
  easy: 'Guided arcade flight with forgiving captures, automatic orbit stabilization, larger Atmospheres, a green release-timing Atmosphere aid, and slower sun growth.',
  normal:
    'Balanced flight blending natural orbital momentum with light capture assist and moderate orbit stabilization.',
  hard: 'Pure Newtonian physics with no flight assists—fast approaches can slingshot straight through Atmospheres, with faster sun growth and tighter margins.',
  custom: 'Custom physics and pacing settings configured in the Settings menu.',
};

/**
 * Complete set of physics and pacing parameters configurable per difficulty preset
 */
export interface DifficultyParameters {
  /** strength of the smooth outer gravity funnel outside a planet's Atmosphere (0 to 1) */
  outerFunnelStrength: number;
  /** outer range of the gravity funnel as a multiple of Atmosphere radius (1.0 to 2.2) */
  outerFunnelRange: number;
  /** strength of continuous radial damping and circular orbit stabilization (0 to 1) */
  orbitStabilization: number;
  /** strength of steep-entry core avoidance deflection during descent (0 to 1) */
  coreAvoidance: number;
  /** multiplier applied to planet and comet gravitational pull */
  planetGravityMultiplier: number;
  /** multiplier applied to the sun's gravitational pull */
  sunGravityMultiplier: number;
  /** multiplier applied to atmospheric drag inside a planet's Atmosphere */
  atmosphericDragMultiplier: number;
  /** scalar boost multiplier applied to Spaceship velocity on planet Annihilation */
  annihilationBoostMultiplier: number;
  /** multiplier applied to the Spaceship's initial orbital speed */
  initialSpeedMultiplier: number;
  /** multiplier applied to the sun's exponential growth rate */
  sunGrowthMultiplier: number;
  /** multiplier applied to time and distance energy depletion */
  energyDepletionMultiplier: number;
  /** multiplier applied to generated planet Atmosphere radii */
  atmosphereSizeMultiplier: number;
  /** multiplier applied to generated planet surface radii */
  planetSizeMultiplier: number;
  /** multiplier applied to radial spacing between consecutive planets */
  planetGapMultiplier: number;
}

/**
 * Default difficulty preset assigned to new players
 */
export const DIFFICULTY_DEFAULT_PRESET: DifficultyPreset = 'easy';

/**
 * Built-in difficulty preset definitions covering Arcade, Hybrid, and Pure Newtonian physics
 */
export const DIFFICULTY_PRESETS: Record<
  Exclude<DifficultyPreset, 'custom'>,
  DifficultyParameters
> = {
  easy: {
    outerFunnelStrength: 0.45,
    outerFunnelRange: 1.45,
    orbitStabilization: 1.0,
    coreAvoidance: 1.0,
    planetGravityMultiplier: 1.0,
    sunGravityMultiplier: 0.7,
    atmosphericDragMultiplier: 0.7,
    annihilationBoostMultiplier: 1.125,
    initialSpeedMultiplier: 0.95,
    sunGrowthMultiplier: 0.75,
    energyDepletionMultiplier: 0.75,
    atmosphereSizeMultiplier: 1.2,
    planetSizeMultiplier: 1.0,
    planetGapMultiplier: 0.9,
  },
  normal: {
    outerFunnelStrength: 0.25,
    outerFunnelRange: 1.3,
    orbitStabilization: 0.55,
    coreAvoidance: 0.4,
    planetGravityMultiplier: 1.0,
    sunGravityMultiplier: 1.0,
    atmosphericDragMultiplier: 1.0,
    annihilationBoostMultiplier: 1.125,
    initialSpeedMultiplier: 1.0,
    sunGrowthMultiplier: 1.0,
    energyDepletionMultiplier: 1.0,
    atmosphereSizeMultiplier: 1.0,
    planetSizeMultiplier: 1.0,
    planetGapMultiplier: 1.0,
  },
  hard: {
    outerFunnelStrength: 0.0,
    outerFunnelRange: 1.0,
    orbitStabilization: 0.0,
    coreAvoidance: 0.0,
    planetGravityMultiplier: 1.15,
    sunGravityMultiplier: 1.2,
    atmosphericDragMultiplier: 1.15,
    annihilationBoostMultiplier: 1.15,
    initialSpeedMultiplier: 1.05,
    sunGrowthMultiplier: 1.1,
    energyDepletionMultiplier: 1.15,
    atmosphereSizeMultiplier: 1.0,
    planetSizeMultiplier: 0.9,
    planetGapMultiplier: 1.0,
  },
};

/**
 * Metadata describing a tunable difficulty parameter slider for the settings interface
 */
export interface DifficultyParameterMeta {
  key: keyof DifficultyParameters;
  label: string;
  description: string;
  group: 'physics' | 'pacing';
  min: number;
  max: number;
  step: number;
  suffix: string;
}

/**
 * Declarative slider configuration for all Custom difficulty parameters
 */
export const DIFFICULTY_PARAMETER_META: DifficultyParameterMeta[] = [
  {
    key: 'outerFunnelStrength',
    label: 'Outer Funnel Strength',
    description: 'Inward pull assisting near-misses outside the Atmosphere',
    group: 'physics',
    min: 0,
    max: 1,
    step: 0.05,
    suffix: '',
  },
  {
    key: 'outerFunnelRange',
    label: 'Outer Funnel Range',
    description: 'Reach of the outer gravity funnel relative to Atmosphere radius',
    group: 'physics',
    min: 1.0,
    max: 2.2,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'orbitStabilization',
    label: 'Orbit Stabilization',
    description: 'Smooth radial damping that settles the Spaceship into circular orbit',
    group: 'physics',
    min: 0,
    max: 1,
    step: 0.05,
    suffix: '',
  },
  {
    key: 'coreAvoidance',
    label: 'Core Avoidance',
    description: 'Deflects steep off-center descents around the planet core',
    group: 'physics',
    min: 0,
    max: 1,
    step: 0.05,
    suffix: '',
  },
  {
    key: 'planetGravityMultiplier',
    label: 'Planet Gravity',
    description: 'Scales gravitational pull exerted by planets and comets',
    group: 'physics',
    min: 0.5,
    max: 2.0,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'sunGravityMultiplier',
    label: 'Sun Gravity',
    description: 'Scales gravitational pull exerted by the central sun',
    group: 'physics',
    min: 0.0,
    max: 2.0,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'atmosphericDragMultiplier',
    label: 'Atmospheric Drag',
    description: 'Scales speed loss while moving inside a planet Atmosphere',
    group: 'physics',
    min: 0.3,
    max: 2.0,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'annihilationBoostMultiplier',
    label: 'Annihilation Boost',
    description: 'Velocity multiplier granted when releasing from an Annihilated planet',
    group: 'physics',
    min: 1.0,
    max: 1.4,
    step: 0.025,
    suffix: '×',
  },
  {
    key: 'initialSpeedMultiplier',
    label: 'Orbital Speed',
    description: 'Scales the Spaceship starting orbital speed (applies on restart/next level)',
    group: 'pacing',
    min: 0.5,
    max: 1.5,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'sunGrowthMultiplier',
    label: 'Sun Growth Rate',
    description: 'Scales how quickly the sun expands toward the target portal',
    group: 'pacing',
    min: 0.5,
    max: 2.0,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'energyDepletionMultiplier',
    label: 'Energy Depletion',
    description: 'Scales score drain over time and distance traveled',
    group: 'pacing',
    min: 0.5,
    max: 2.0,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'atmosphereSizeMultiplier',
    label: 'Atmosphere Size',
    description: 'Scales generated Atmosphere radius (applies on restart/next level)',
    group: 'pacing',
    min: 0.7,
    max: 1.5,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'planetSizeMultiplier',
    label: 'Planet Size',
    description: 'Scales generated planet radius (applies on restart/next level)',
    group: 'pacing',
    min: 0.7,
    max: 1.4,
    step: 0.05,
    suffix: '×',
  },
  {
    key: 'planetGapMultiplier',
    label: 'Planet Spacing',
    description: 'Scales radial gap between consecutive planets (applies on restart/next level)',
    group: 'pacing',
    min: 0.7,
    max: 1.5,
    step: 0.05,
    suffix: '×',
  },
];
