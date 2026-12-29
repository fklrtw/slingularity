/**
 * Configuration constants for the VFX Board scene presets, camera framing, and replay timing.
 * Made with the help of Gemini.
 */
import type { AnnihilationDebrisKind } from '../../entities/annihilation-debris';

/**
 * Identifier for a dedicated VFX Board showcase scene
 */
export type VfxBoardSceneId =
  | 'overview'
  | 'annihilation-laser'
  | 'planet-annihilation'
  | 'comet-annihilation'
  | 'spaceship-crash'
  | 'debris-burst'
  | 'orbital-debris'
  | 'spaceship-hull'
  | 'annihilation-boost'
  | 'spaceship-trail'
  | 'planet-atmosphere'
  | 'comets'
  | 'sun'
  | 'supernova'
  | 'portal'
  | 'floating-scores'
  | 'indicators'
  | 'background';

/**
 * Camera transform framing a dedicated VFX Board showcase scene
 */
export interface VfxBoardSceneCamera {
  /** World-space camera position [x, y, z] */
  position: [number, number, number];
  /** World-space camera look-at target [x, y, z] */
  target: [number, number, number];
}

/** safe world-space center for isolated scenes far from APP_SUN_POS to avoid sunInfluence overflow */
export const VFX_BOARD_ISOLATED_STAGE_CENTER: [number, number, number] = [140, 0, 0];

/**
 * Camera transforms framing every dedicated VFX Board scene cleanly
 */
export const VFX_BOARD_SCENE_CAMERAS: Record<VfxBoardSceneId, VfxBoardSceneCamera> = {
  overview: {
    position: [0, 0, 290],
    target: [0, 0, 0],
  },
  'annihilation-laser': {
    position: [140, 12, 145],
    target: [140, 12, 0],
  },
  'planet-annihilation': {
    position: [140, 0, 95],
    target: [140, 0, 0],
  },
  'comet-annihilation': {
    position: [140, 0, 95],
    target: [140, 0, 0],
  },
  'spaceship-crash': {
    position: [140, 0, 78],
    target: [140, 0, 0],
  },
  'debris-burst': {
    position: [140, 0, 52],
    target: [140, 0, 0],
  },
  'orbital-debris': {
    position: [0, 0, 220],
    target: [0, 0, 0],
  },
  'spaceship-hull': {
    position: [140, 0, 32],
    target: [140, 0, 0],
  },
  'annihilation-boost': {
    position: [140, 0, 82],
    target: [140, 0, 0],
  },
  'spaceship-trail': {
    position: [140, 0, 86],
    target: [140, 0, 0],
  },
  'planet-atmosphere': {
    position: [140, 0, 72],
    target: [140, 0, 0],
  },
  comets: {
    position: [0, 0, 200],
    target: [0, 0, 0],
  },
  sun: {
    position: [0, 0, 130],
    target: [0, 0, 0],
  },
  supernova: {
    position: [0, 0, 170],
    target: [0, 0, 0],
  },
  portal: {
    position: [140, 0, 82],
    target: [140, 0, 0],
  },
  'floating-scores': {
    position: [140, 10, 95],
    target: [140, 10, 0],
  },
  indicators: {
    position: [0, 0, 290],
    target: [0, 0, 0],
  },
  background: {
    position: [0, 0, 180],
    target: [0, 0, -120],
  },
};

/** minimum selectable Sun radius on the VFX Board slider */
export const VFX_BOARD_SUN_RADIUS_MIN = 15;
/** maximum selectable Sun radius on the VFX Board slider */
export const VFX_BOARD_SUN_RADIUS_MAX = 95;
/** default Sun radius on the VFX Board stage */
export const VFX_BOARD_SUN_RADIUS_DEFAULT = 20;

/** overview preview position for planet 1 (ringed planet) */
export const VFX_BOARD_PLANET_ONE_POSITION: [number, number, number] = [-78, 34, 0];
/** radius of preview planet 1 */
export const VFX_BOARD_PLANET_ONE_RADIUS = 10;
/** Atmosphere outer radius of preview planet 1 */
export const VFX_BOARD_PLANET_ONE_ATMOSPHERE_RADIUS = 24;
/** semi-major axis of preview planet 1 orbit */
export const VFX_BOARD_PLANET_ONE_SEMI_MAJOR_AXIS = 85;
/** eccentricity of preview planet 1 orbit */
export const VFX_BOARD_PLANET_ONE_ECCENTRICITY = 0.08;

/** overview preview position for planet 2 (unringed planet) */
export const VFX_BOARD_PLANET_TWO_POSITION: [number, number, number] = [-118, -32, 0];
/** radius of preview planet 2 */
export const VFX_BOARD_PLANET_TWO_RADIUS = 8;
/** Atmosphere outer radius of preview planet 2 */
export const VFX_BOARD_PLANET_TWO_ATMOSPHERE_RADIUS = 19;
/** semi-major axis of preview planet 2 orbit */
export const VFX_BOARD_PLANET_TWO_SEMI_MAJOR_AXIS = 122;
/** eccentricity of preview planet 2 orbit */
export const VFX_BOARD_PLANET_TWO_ECCENTRICITY = 0.06;

/** orbital radius of the regular Comet preview */
export const VFX_BOARD_REGULAR_COMET_ORBIT_RADIUS = 72;
/** orbital angular speed of the regular Comet preview in radians per second */
export const VFX_BOARD_REGULAR_COMET_ORBIT_SPEED = 0.65;
/** semi-major axis of the regular Comet preview ellipse */
export const VFX_BOARD_REGULAR_COMET_SEMI_MAJOR_AXIS = 92;
/** eccentricity of the regular Comet preview ellipse */
export const VFX_BOARD_REGULAR_COMET_ECCENTRICITY = 0.55;

/** orbital radius of the Interstellar Comet preview */
export const VFX_BOARD_INTERSTELLAR_COMET_ORBIT_RADIUS = 96;
/** orbital angular speed of the Interstellar Comet preview in radians per second */
export const VFX_BOARD_INTERSTELLAR_COMET_ORBIT_SPEED = -0.82;
/** semi-major axis of the Interstellar Comet preview path */
export const VFX_BOARD_INTERSTELLAR_COMET_SEMI_MAJOR_AXIS = 112;
/** eccentricity of the Interstellar Comet preview path */
export const VFX_BOARD_INTERSTELLAR_COMET_ECCENTRICITY = 0.62;

/** overview world-space position of the preview end Portal */
export const VFX_BOARD_PORTAL_POSITION: [number, number, number] = [130, 0, 0];

/** center of the preview Spaceship loop in overview mode */
export const VFX_BOARD_SPACESHIP_CENTER: [number, number, number] = [75, 45, 0];
/** horizontal amplitude of the preview Spaceship figure-8 loop */
export const VFX_BOARD_SPACESHIP_LOOP_RADIUS_X = 28;
/** vertical amplitude of the preview Spaceship figure-8 loop */
export const VFX_BOARD_SPACESHIP_LOOP_RADIUS_Y = 16;
/** angular speed of the preview Spaceship loop in radians per second */
export const VFX_BOARD_SPACESHIP_LOOP_SPEED = 0.9;

/** duration of the Annihilation laser beam flash in seconds */
export const VFX_BOARD_BEAM_DURATION_SECONDS = 0.55;
/** duration of the Annihilation boost afterburner surge in seconds */
export const VFX_BOARD_BOOST_DURATION_SECONDS = 1.05;
/** base expansion duration of the preview Spaceship crash shockwave in seconds */
export const VFX_BOARD_SHOCKWAVE_DURATION_SECONDS = 0.95;

/**
 * Dedicated camera framing per supernova phase so compact stellar remnants fill the viewport
 */
export const VFX_BOARD_SUN_PHASE_CAMERAS: Record<string, VfxBoardSceneCamera> = {
  normal: { position: [0, 0, 170], target: [0, 0, 0] },
  supernova_expanding: { position: [0, 0, 170], target: [0, 0, 0] },
  supernova_flash: { position: [0, 0, 170], target: [0, 0, 0] },
  collapsing: { position: [0, 0, 170], target: [0, 0, 0] },
  'white-dwarf': { position: [0, 0, 26], target: [0, 0, 0] },
  'neutron-star': { position: [0, 0, 14], target: [0, 0, 0] },
  'black-hole': { position: [0, 0, 18], target: [0, 0, 0] },
};

/** staggered burst delays in milliseconds for debris-burst scene replay waves */
export const VFX_BOARD_DEBRIS_WAVE_DELAYS_MS: number[] = [140, 820, 1500];
/** flight time in milliseconds before the Spaceship enters the End Portal in Victory Entry */
export const VFX_BOARD_PORTAL_VICTORY_ENTRY_MS = 480;
/** brief beat in milliseconds before the Annihilation laser fires and destroys Planet 1 */
export const VFX_BOARD_LASER_BEAT_MS = 160;

/** brief beat showing the intact Planet before triggering Annihilation */
export const VFX_BOARD_ANNIHILATION_BEAT_MS = 280;
/** brief beat letting the Comet Tail stream before triggering Comet Annihilation */
export const VFX_BOARD_COMET_ANNIHILATION_BEAT_MS = 450;
/** brief beat showing the Spaceship flying before triggering crash shockwave */
export const VFX_BOARD_CRASH_BEAT_MS = 240;
/** brief beat showing the intact Portal before triggering collapse */
export const VFX_BOARD_PORTAL_BEAT_MS = 280;
/** short delay after resetCounter bump so debris/score components clear before emitting */
export const VFX_BOARD_POST_RESET_EMIT_DELAY_MS = 60;
/** duration of the supernova flash whiteout before transitioning into collapse */
export const VFX_BOARD_SUPERNOVA_FLASH_DURATION_MS = 450;
/** number of periodic spark emissions in the phase1-spark debris preview stream */
export const VFX_BOARD_PHASE1_SPARK_STREAM_COUNT = 8;
/** interval between periodic spark emissions in the phase1-spark debris preview stream */
export const VFX_BOARD_PHASE1_SPARK_STREAM_INTERVAL_MS = 120;

/**
 * Preset floating score popup entries shown on the VFX Board
 */
export interface VfxBoardFloatingScorePreset {
  /** button label shown in the UI */
  label: string;
  /** base point value passed to the floating score popup */
  value: number;
  /** optional skip multiplier displayed beneath the value */
  multiplier?: number;
}

/** floating score trigger presets */
export const VFX_BOARD_FLOATING_SCORE_PRESETS: VfxBoardFloatingScorePreset[] = [
  { label: '+100', value: 100 },
  { label: '+250 x2', value: 250, multiplier: 2 },
  { label: '+500 x4', value: 500, multiplier: 4 },
  { label: '+1000 x8', value: 1000, multiplier: 8 },
];

/**
 * Debris burst trigger preset entries shown on the VFX Board
 */
export interface VfxBoardDebrisPreset {
  /** button label shown in the UI */
  label: string;
  /** debris burst kind emitted into AnnihilationDebris */
  kind: AnnihilationDebrisKind;
}

/**
 * Camera transform framing the isolated 3-shape Orbital Debris close-up inspection
 */
export const VFX_BOARD_ORBITAL_DEBRIS_CLOSEUP_CAMERA: VfxBoardSceneCamera = {
  position: [140, 0, 44],
  target: [140, 0, 0],
};

/**
 * Orbital Debris showcase preset entries shown on the VFX Board
 */
export interface VfxBoardOrbitalDebrisPreset {
  /** button label shown in the UI */
  label: string;
  /** orbital debris showcase variant played on stage */
  variant: 'comet-planet' | 'spaceship-comet' | 'closeup';
}

/** Orbital Debris showcase presets */
export const VFX_BOARD_ORBITAL_DEBRIS_PRESETS: VfxBoardOrbitalDebrisPreset[] = [
  { label: 'Comet–Planet', variant: 'comet-planet' },
  { label: 'Spaceship–Comet', variant: 'spaceship-comet' },
  { label: 'Shapes Close-Up', variant: 'closeup' },
];

/** Annihilation debris burst presets */
export const VFX_BOARD_DEBRIS_PRESETS: VfxBoardDebrisPreset[] = [
  { label: 'Planet', kind: 'planet' },
  { label: 'Comet', kind: 'comet' },
  { label: 'Spaceship', kind: 'spaceship' },
  { label: 'Sparks', kind: 'phase1-spark' },
];
