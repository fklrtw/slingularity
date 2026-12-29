import type { DifficultyPreset } from './difficulty.config';

/**
 * Per-difficulty music scale and velocity-mapped tempo configuration
 */
export interface MusicPresetConfig {
  /** Base Strudel scale used for ambient background patterns */
  BASE_SCALE: string;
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
      // warm airy lydian drift with slower tempo bounds for easy difficulty
      easy: {
        BASE_SCALE: 'C:lydian',
        ORBIT_SCALE: 'G:major',
        SKIP_SCALE: 'D:major',
        VICTORY_SCALE: 'C:lydian',
        GAMEOVER_SCALE: 'A:minor',
        MIN_BPM: 54,
        MAX_BPM: 72,
      },
      // original balanced c minor soundtrack preserved for normal difficulty
      normal: {
        BASE_SCALE: 'C:minor',
        ORBIT_SCALE: 'Eb:major',
        SKIP_SCALE: 'G:major',
        VICTORY_SCALE: 'C:major',
        GAMEOVER_SCALE: 'C:minor',
        MIN_BPM: 60,
        MAX_BPM: 80,
      },
      // dramatic melodic d minor soundtrack with gently faster tempo bounds for hard difficulty
      hard: {
        BASE_SCALE: 'D:minor',
        ORBIT_SCALE: 'F:major',
        SKIP_SCALE: 'A:major',
        VICTORY_SCALE: 'D:major',
        GAMEOVER_SCALE: 'D:minor',
        MIN_BPM: 64,
        MAX_BPM: 84,
      },
      // experimental polyrhythmic dorian soundtrack for custom difficulty
      custom: {
        BASE_SCALE: 'C:dorian',
        ORBIT_SCALE: 'F:major',
        SKIP_SCALE: 'Bb:major',
        VICTORY_SCALE: 'C:major',
        GAMEOVER_SCALE: 'C:minor',
        MIN_BPM: 60,
        MAX_BPM: 80,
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
