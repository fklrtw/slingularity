/**
 * Configuration for the death shockwave effect
 */

/**
 * Radial segment count for the Spaceship Annihilation shockwave geometry
 * Unit: segments.
 */
export const SHOCKWAVE_SEGMENTS = 32;

/**
 * Asymptotic half-speed reference for narrowing Annihilation cone angle across Comet/Spaceship speeds
 * Unit: simulation velocity units per second.
 */
export const SHOCKWAVE_CONE_HALF_SPEED = 350.0;

/**
 * Minimum cone half-angle at high speeds
 * Unit: radians. Constraints: range (0, Math.PI].
 */
export const SHOCKWAVE_CONE_MIN_HALF_ANGLE = 0.55;

/**
 * Angular edge feathering width for soft plasma cone boundaries
 * Unit: radians.
 */
export const SHOCKWAVE_CONE_EDGE_SOFTNESS = 0.14;

/**
 * Maximum forward reach multiplier relative to the base radius at reference speed
 * Unit: multiplier. Constraints: must be >= 1.0.
 */
export const SHOCKWAVE_CONE_MAX_LENGTH_MULTIPLIER = 3.5;

/**
 * Simulation velocity at which Annihilation cone length reaches SHOCKWAVE_CONE_MAX_LENGTH_MULTIPLIER
 * Unit: simulation velocity units per second. Matches SOLAR_SYSTEM_VELOCITY_MAX.
 */
export const SHOCKWAVE_CONE_LENGTH_REFERENCE_SPEED = 1000.0;

/**
 * Dedicated asymptotic half-speed reference for Planet forward egg deformation
 * Unit: simulation velocity units per second.
 */
export const SHOCKWAVE_PLANET_DEFORM_HALF_SPEED = 150.0;

/**
 * Maximum forward bulge factor for a moving Planet's circular Annihilation wave
 * Unit: ratio relative to Atmosphere radius. Constraints: must be non-negative.
 */
export const SHOCKWAVE_PLANET_MAX_FORWARD_DEFORM = 0.35;

/**
 * Default wedge half-angle for non-shader fallback Annihilation geometry
 * Unit: radians.
 */
export const SHOCKWAVE_CONE_FALLBACK_HALF_ANGLE = 0.75;

/**
 * Duration for the Spaceship Annihilation cone expansion sweep from 0 to 1
 * Unit: seconds.
 */
export const SHOCKWAVE_SPACESHIP_EXPANSION_DURATION = 0.35;

/**
 * Base radial expansion speed for the death shockwave
 * Unit: game units per second.
 */
export const SHOCKWAVE_EXPANSION_SPEED = 2.0;

/**
 * Maximum scale factor for the shockwave compared to its original radius
 * Unit: multiplier.
 */
export const SHOCKWAVE_MAX_SCALE = 15.0;

/**
 * Duration for the collapse phase of Annihilation
 * Unit: seconds.
 */
export const SHOCKWAVE_ANNIHILATION_PHASE1_DURATION = 0.4;

/**
 * Duration for the radial paint phase of Annihilation (the "shockwave" expansion)
 * Unit: seconds.
 */
export const SHOCKWAVE_ANNIHILATION_PHASE2_DURATION = 0.2;

/**
 * Duration for the final fade phase of Annihilation
 * Unit: seconds.
 */
export const SHOCKWAVE_ANNIHILATION_PHASE3_DURATION = 0.3;

/**
 * Peak opacity for fine-mist forward plasma cones so solid debris remains clearly visible
 * Unit: opacity. Constraints: range (0, 1].
 */
export const SHOCKWAVE_CONE_MIST_OPACITY = 0.42;

/**
 * Multiplier mapping pre-collision world speed onto the cone wavefront expansion speed
 * Keeps fast crash cones rushing outward ahead of the body's pre-collision trajectory.
 * Unit: multiplier. Constraints: must be non-negative.
 */
export const SHOCKWAVE_CONE_EXPANSION_SPEED_MULTIPLIER = 2.2;

/**
 * Minimum expansion duration for ultra-fast collision cones so they stay readable
 * Unit: seconds. Constraints: must be positive.
 */
export const SHOCKWAVE_CONE_MIN_EXPANSION_DURATION = 0.08;

/**
 * Minimum Phase 1 collapse duration for high-speed celestial collisions
 * Unit: seconds. Constraints: must be positive.
 */
export const SHOCKWAVE_COLLISION_PHASE1_MIN_DURATION = 0.06;

/**
 * Fraction of relative collision speed added to pre-collision speed for cone sizing
 * Unit: ratio. Constraints: must be non-negative.
 */
export const SHOCKWAVE_COLLISION_RELATIVE_SPEED_WEIGHT = 0.45;
