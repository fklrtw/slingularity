/**
 * Configuration for persistent orbiting debris chunks spawned by Comet–Planet collisions
 */

/**
 * Maximum concurrent orbiting debris chunks held in the shared pre-allocated pool
 * Unit: chunk count. Constraints: must be a positive integer.
 */
export const ORBITAL_DEBRIS_MAX_COUNT = 48;

/**
 * Minimum number of orbiting debris chunks spawned from a single Comet collision
 * Unit: chunk count. Constraints: must be a positive integer.
 */
export const ORBITAL_DEBRIS_SPAWN_COUNT_MIN = 3;

/**
 * Maximum number of orbiting debris chunks spawned from a single Comet–Planet collision
 * Unit: chunk count. Constraints: must be >= ORBITAL_DEBRIS_SPAWN_COUNT_MIN.
 */
export const ORBITAL_DEBRIS_SPAWN_COUNT_MAX = 10;

/**
 * Reference relative impact speed that maps to full energy scaling for chunk count and ejection
 * Unit: simulation velocity units per second. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_ENERGY_SPEED_REFERENCE = 350.0;

/**
 * Minimum mass fraction of the combined parent mass assigned to a single debris chunk
 * Unit: ratio. Constraints: range (0, 1).
 */
export const ORBITAL_DEBRIS_MASS_FRACTION_MIN = 0.015;

/**
 * Maximum mass fraction of the combined parent mass assigned to a single debris chunk
 * Unit: ratio. Constraints: range (0, 1), must be >= ORBITAL_DEBRIS_MASS_FRACTION_MIN.
 */
export const ORBITAL_DEBRIS_MASS_FRACTION_MAX = 0.09;

/**
 * Minimum visual and collision radius of a debris chunk
 * Unit: game units. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_RADIUS_MIN = 0.55;

/**
 * Maximum visual and collision radius of a debris chunk
 * Unit: game units. Constraints: must be >= ORBITAL_DEBRIS_RADIUS_MIN.
 */
export const ORBITAL_DEBRIS_RADIUS_MAX = 3.2;

/**
 * Scales relative impact speed into the base ejection impulse applied to each debris chunk
 * Unit: multiplier. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_EJECTION_SPEED_FACTOR = 0.18;

/**
 * Exponent controlling inverse mass scaling of ejection speed (higher scatters light shards faster)
 * Unit: exponent. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_MASS_IMPULSE_EXPONENT = 0.35;

/**
 * Multiplier applied to the combined parent radii when fanning chunks around the impact point
 * Unit: multiplier. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_SPAWN_RING_MARGIN = 1.15;

/**
 * Maximum per-axis 3D angular tumble velocity for orbiting debris chunks
 * Unit: radians per second. Constraints: must be non-negative.
 */
export const ORBITAL_DEBRIS_SPIN_MAX = 3.5;

/**
 * Multiplier applied to the target portal distance when computing the debris escape boundary
 * Unit: multiplier. Constraints: must be greater than 1.0.
 */
export const ORBITAL_DEBRIS_ESCAPE_BOUNDARY_MULTIPLIER = 1.65;

/**
 * Extra radial margin added beyond the scaled portal distance for the debris escape boundary
 * Unit: game units. Constraints: must be non-negative.
 */
export const ORBITAL_DEBRIS_ESCAPE_BOUNDARY_PADDING = 220.0;

/**
 * Number of line segments allocated for each orbiting debris chunk's predicted trajectory arc
 * Unit: segment count. Constraints: must be a positive integer.
 */
export const ORBITAL_DEBRIS_ARC_SEGMENTS = 32;

/**
 * Forward lookahead duration for each debris chunk's faint predicted trajectory arc
 * Unit: physics seconds. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_ARC_PREDICTION_DURATION_SECONDS = 0.55;

/**
 * Base opacity of the dashed predicted trajectory arcs for orbiting debris chunks
 * Unit: opacity. Constraints: range [0, 1].
 */
export const ORBITAL_DEBRIS_ARC_OPACITY = 0.16;

/**
 * Dash length for the debris predicted trajectory arc material
 * Unit: game units. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_ARC_DASH_SIZE = 0.55;

/**
 * Gap length for the debris predicted trajectory arc material
 * Unit: game units. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_ARC_GAP_SIZE = 1.35;

/**
 * Probability that a spawned debris chunk uses a concave geometry variant (cratered or notched)
 * Unit: probability. Constraints: range [0, 1].
 */
export const ORBITAL_DEBRIS_CONCAVE_VARIANT_PROBABILITY = 0.65;

/**
 * Minimum per-axis non-uniform scale factor applied to each debris chunk silhouette
 * Unit: multiplier. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_ASPECT_SCALE_MIN = 0.65;

/**
 * Maximum per-axis non-uniform scale factor applied to each debris chunk silhouette
 * Unit: multiplier. Constraints: must be >= ORBITAL_DEBRIS_ASPECT_SCALE_MIN.
 */
export const ORBITAL_DEBRIS_ASPECT_SCALE_MAX = 1.35;

/**
 * Blend ratio pulling debris chunk colors toward natural stone grey so they feel less neon
 * Unit: ratio. Constraints: range [0, 1].
 */
export const ORBITAL_DEBRIS_COLOR_DESATURATION = 0.35;

/**
 * Brightness multiplier applied to debris chunk colors before Sun lighting
 * Unit: multiplier. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_COLOR_BRIGHTNESS = 0.82;

/**
 * Representative hull color used when spawning orbital debris from Spaceship–Comet impacts
 * Matches the Spaceship's weathered red/grey hull plating.
 */
export const ORBITAL_DEBRIS_SPACESHIP_HULL_COLOR = '#b85444';

/**
 * Representative physical radius used when spawning orbital debris from Spaceship–Comet impacts
 * Unit: game units. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_SPACESHIP_RADIUS = 2.0;

/**
 * Forward scatter cone half-angle for heavy debris chunks following their parent body
 * Unit: radians (~20 degrees). Constraints: range (0, Math.PI).
 */
export const ORBITAL_DEBRIS_HEAVY_CONE_HALF_ANGLE = 0.35;

/**
 * Forward scatter cone half-angle for lighter sheared debris shards
 * Unit: radians (~38 degrees). Constraints: range [ORBITAL_DEBRIS_HEAVY_CONE_HALF_ANGLE, Math.PI).
 */
export const ORBITAL_DEBRIS_LIGHT_CONE_HALF_ANGLE = 0.66;

/**
 * Minimum scatter weight ensuring a heavy body hit by a light impactor still sheds subtle fragments
 * Unit: ratio. Constraints: range (0, 1].
 */
export const ORBITAL_DEBRIS_MIN_OPPONENT_SCATTER_WEIGHT = 0.12;

/**
 * Equivalent combined radius (cbrt(R_a^3 + R_b^3)) representing a full Comet–Planet impact
 * Unit: game units. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_REFERENCE_COMBINED_RADIUS = 10.5;

/**
 * Scales a chunk's parent radius and cube-root stream mass share into its visual/collision radius
 * Unit: multiplier. Constraints: must be positive.
 */
export const ORBITAL_DEBRIS_PARENT_RADIUS_SCALE = 0.56;

/**
 * Hard cap ensuring no single debris chunk exceeds this fraction of its parent body's radius
 * Unit: ratio. Constraints: range (0, 1).
 */
export const ORBITAL_DEBRIS_PARENT_RADIUS_CAP_RATIO = 0.42;
