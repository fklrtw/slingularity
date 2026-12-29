import type { DifficultyPreset } from './difficulty.config';

/**
 * Per-difficulty music scale and velocity-mapped tempo configuration
 */
export interface MusicPresetConfig {
  /** Base Strudel scale used for ambient background patterns */
  BASE_SCALE: string;
  /** Slow-cycling Strudel scale progression introducing occasional key changes */
  BASE_SCALE_PROGRESSION: string;
  /** Strudel scale used for orbit capture cues without skips */
  ORBIT_SCALE: string;
  /** Strudel scale used for planet skip cues */
  SKIP_SCALE: string;
  /** Strudel scale used for level victory cues */
  VICTORY_SCALE: string;
  /** Strudel scale used for game over chord cues */
  GAMEOVER_SCALE: string;
  /** Minimum tempo in beats per minute at or below MIN_VELOCITY */
  MIN_BPM: number;
  /** Maximum tempo in beats per minute at or above MAX_VELOCITY */
  MAX_BPM: number;
  /** Duration in milliseconds that orbit and skip event cues play before reverting */
  EVENT_DURATION_MS: number;
}

export const AUDIO_CONFIG = {
  MUSIC: {
    SCALES: {
      BASE: 'C:minor',
      VICTORY: 'C:major',
      ORBIT: 'Eb:major',
      SKIP: 'G:major',
    },
    PRESETS: {
      // dreamy slow lydian drift with occasional shift to the fifth and soft tempo bounds
      easy: {
        BASE_SCALE: 'C:lydian',
        BASE_SCALE_PROGRESSION: '<C:lydian C:lydian G:lydian>/12',
        ORBIT_SCALE: 'G:major',
        SKIP_SCALE: 'D:major',
        VICTORY_SCALE: 'C:lydian',
        GAMEOVER_SCALE: 'A:minor',
        MIN_BPM: 46,
        MAX_BPM: 62,
        EVENT_DURATION_MS: 1000,
      },
      // balanced c minor soundtrack with occasional shift to relative eb major
      normal: {
        BASE_SCALE: 'C:minor',
        BASE_SCALE_PROGRESSION: '<C:minor C:minor Eb:major>/12',
        ORBIT_SCALE: 'Eb:major',
        SKIP_SCALE: 'G:major',
        VICTORY_SCALE: 'C:major',
        GAMEOVER_SCALE: 'C:minor',
        MIN_BPM: 60,
        MAX_BPM: 80,
        EVENT_DURATION_MS: 1000,
      },
      // clean fast-paced d minor soundtrack with occasional shift to relative f major
      hard: {
        BASE_SCALE: 'D:minor',
        BASE_SCALE_PROGRESSION: '<D:minor D:minor F:major>/12',
        ORBIT_SCALE: 'F:major',
        SKIP_SCALE: 'A:major',
        VICTORY_SCALE: 'D:major',
        GAMEOVER_SCALE: 'D:minor',
        MIN_BPM: 70,
        MAX_BPM: 92,
        EVENT_DURATION_MS: 550,
      },
      // experimental polyrhythmic dorian soundtrack with occasional shift to subdominant
      custom: {
        BASE_SCALE: 'C:dorian',
        BASE_SCALE_PROGRESSION: '<C:dorian C:dorian F:dorian>/12',
        ORBIT_SCALE: 'F:major',
        SKIP_SCALE: 'Bb:major',
        VICTORY_SCALE: 'C:major',
        GAMEOVER_SCALE: 'C:minor',
        MIN_BPM: 60,
        MAX_BPM: 80,
        EVENT_DURATION_MS: 1000,
      },
    } satisfies Record<DifficultyPreset, MusicPresetConfig>,
    // lookahead buffer keeping strudel scheduling resilient during main-thread frame spikes
    SCHEDULER_LATENCY_SECONDS: 0.25,
    TEMPO: {
      MIN_VELOCITY: 400,
      MAX_VELOCITY: 1000,
      MIN_BPM: 60,
      MAX_BPM: 80,
      CPS_CHANGE_THRESHOLD: 0.02,
      // minimum interval between velocity-mapped tempo updates to avoid spamming scheduler checkpoints
      UPDATE_INTERVAL_MS: 200,
    },
  },
  SFX: {
    // duration of the single pre-allocated shared white-noise buffer
    NOISE_BUFFER_DURATION_SECONDS: 2,
    // exponential smoothing time constant for continuous proximity and drag parameters
    CONTINUOUS_PARAM_TIME_CONSTANT_SECONDS: 0.05,
    // delay before stopping faded-out continuous noise sources
    CONTINUOUS_STOP_DELAY_MS: 200,
    VOLUMES: {
      LASER: 0.4,
      CRASH_SNAP: 1.5,
      CRASH_RUMBLE: 1.5,
      CRASH_NOISE: 1.5,
      PLANET_ANNIHILATION_NOISE: 0.8,
      PLANET_ANNIHILATION_CLUSTER: 0.2,
      PLANET_ANNIHILATION_SUB: 1.2,
      COMET_ANNIHILATION_SWEEP: 0.15,
      COMET_ANNIHILATION_NOISE: 0.5,
      SUN_GULP_SEAR: 0.8,
      SUN_GULP_VAPOR: 0.4,
      SUN_GULP_THUD: 1.5,
      LOW_ENERGY: 0.25,
      PORTAL_EMERGE: 0.3,
      PORTAL_ENTER: 0.3,
      CELEBRATION_CHIME: 0.15,
      GAME_OVER: 0.5,
      UI_CLICK: 0.1,
      START_MISSION: 0.05,
      RESTART: 0.05,
      DRAG_MAX: 0.2,
      COMET_PROXIMITY_MAX: 0.08,
      COMET_PROXIMITY_FACTOR: 800,
      SUN_PROXIMITY_MAX: 0.15,
      SUN_PROXIMITY_FACTOR: 2000,
    },
  },
};
