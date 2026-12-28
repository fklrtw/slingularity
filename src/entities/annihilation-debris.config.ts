/**
 * Configuration for pooled Annihilation debris chunks and spark streaks
 */

/**
 * Maximum concurrent tumbling 3D debris chunks in the shared InstancedMesh pool
 * Unit: particle count.
 */
export const ANNIHILATION_DEBRIS_CHUNK_POOL_SIZE = 128;

/**
 * Maximum concurrent glowing 2D spark streaks in the shared InstancedMesh pool
 * Unit: particle count.
 */
export const ANNIHILATION_DEBRIS_SPARK_POOL_SIZE = 192;

/**
 * Burst particle counts per graphics detail level
 * Low omits 3D chunks and renders lightweight spark streaks only.
 */
export const ANNIHILATION_DEBRIS_BURST_COUNTS = {
  low: {
    planetChunks: 0,
    planetSparks: 6,
    cometChunks: 0,
    cometSparks: 5,
    spaceshipChunks: 0,
    spaceshipSparks: 7,
    phase1Sparks: 1,
  },
  medium: {
    planetChunks: 5,
    planetSparks: 10,
    cometChunks: 4,
    cometSparks: 8,
    spaceshipChunks: 4,
    spaceshipSparks: 10,
    phase1Sparks: 1,
  },
  high: {
    planetChunks: 10,
    planetSparks: 18,
    cometChunks: 8,
    cometSparks: 13,
    spaceshipChunks: 8,
    spaceshipSparks: 16,
    phase1Sparks: 1,
  },
} as const;

/**
 * Minimum lifetime for tumbling 3D debris chunks
 * Unit: seconds.
 */
export const ANNIHILATION_DEBRIS_CHUNK_LIFETIME_MIN = 1.4;

/**
 * Maximum lifetime for tumbling 3D debris chunks
 * Unit: seconds.
 */
export const ANNIHILATION_DEBRIS_CHUNK_LIFETIME_MAX = 2.0;

/**
 * Minimum lifetime for elongated glowing spark streaks
 * Unit: seconds.
 */
export const ANNIHILATION_DEBRIS_SPARK_LIFETIME_MIN = 0.7;

/**
 * Maximum lifetime for elongated glowing spark streaks
 * Unit: seconds.
 */
export const ANNIHILATION_DEBRIS_SPARK_LIFETIME_MAX = 1.0;

/**
 * Interval between early spark emissions during celestial Phase 1 collapse
 * Unit: seconds.
 */
export const ANNIHILATION_DEBRIS_PHASE1_SPARK_INTERVAL = 0.14;

/**
 * Gentle radial solar-wind push speed away from the Sun
 * Unit: game units per second.
 */
export const ANNIHILATION_DEBRIS_SOLAR_WIND_SPEED = 12.0;

/**
 * Minimum burst ejection speed for tumbling 3D debris chunks
 * Unit: game units per second.
 */
export const ANNIHILATION_DEBRIS_CHUNK_SPEED_MIN = 10.0;

/**
 * Maximum burst ejection speed for tumbling 3D debris chunks
 * Unit: game units per second.
 */
export const ANNIHILATION_DEBRIS_CHUNK_SPEED_MAX = 32.0;

/**
 * Minimum burst ejection speed for elongated spark streaks
 * Unit: game units per second.
 */
export const ANNIHILATION_DEBRIS_SPARK_SPEED_MIN = 28.0;

/**
 * Maximum burst ejection speed for elongated spark streaks
 * Unit: game units per second.
 */
export const ANNIHILATION_DEBRIS_SPARK_SPEED_MAX = 72.0;

/**
 * Speed multiplier applied to Planet and Phase 1 collapse debris so it drifts calmly
 * Unit: multiplier. Constraints: must be positive.
 */
export const ANNIHILATION_DEBRIS_PLANET_SPEED_FACTOR = 0.45;

/**
 * Exponential deceleration rate applied to spark streaks so they settle into fading embers
 * Unit: 1/second.
 */
export const ANNIHILATION_DEBRIS_SPARK_DRAG = 1.6;

/**
 * Multiplier converting simulation velocity to world-space inherited debris velocity
 * Matches SPACESHIP_SPEED_MULTIPLIER scaling.
 */
export const ANNIHILATION_DEBRIS_INHERITED_VELOCITY_FACTOR = 0.1;

/**
 * Minimum base radius for tumbling 3D debris chunks
 * Unit: game units.
 */
export const ANNIHILATION_DEBRIS_CHUNK_SCALE_MIN = 0.35;

/**
 * Maximum base radius for tumbling 3D debris chunks
 * Unit: game units.
 */
export const ANNIHILATION_DEBRIS_CHUNK_SCALE_MAX = 1.05;

/**
 * Minimum base streak length for elongated 2D sparks
 * Unit: game units.
 */
export const ANNIHILATION_DEBRIS_SPARK_LENGTH_MIN = 1.6;

/**
 * Maximum base streak length for elongated 2D sparks
 * Unit: game units.
 */
export const ANNIHILATION_DEBRIS_SPARK_LENGTH_MAX = 3.8;

/**
 * Base width for elongated 2D spark streaks
 * Unit: game units.
 */
export const ANNIHILATION_DEBRIS_SPARK_WIDTH = 0.32;

/**
 * Maximum per-axis tumble angular velocity for 3D debris chunks
 * Unit: radians per second.
 */
export const ANNIHILATION_DEBRIS_CHUNK_SPIN_MAX = 6.0;
