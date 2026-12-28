/**
 * Speed at which the background continuously drifts towards the center
 */
export const BACKGROUND_MOTION_SPEED = 0.8;
/**
 * Fraction of camera horizontal and vertical movement that creates pan parallax
 *
 * A value of 0 locks the background to the camera in X/Y, while 1 leaves it fixed in world space.
 */
export const BACKGROUND_PAN_PARALLAX_FACTOR = 0.25;
/**
 * Range over which the background is randomly offset at the start of a level
 * Unit: game units.
 */
export const BACKGROUND_RANDOM_START_RANGE = 2000;

// --- Concentric 3D Celestial Sphere Radii (closest to deepest) ---
/**
 * Radius of the spherical shell for foreground catalog stars
 * Unit: game units.
 */
export const BACKGROUND_SPHERE_RADIUS_STARS = 5200;
/**
 * Radius of the spherical shell for constellation line segments
 * Unit: game units.
 */
export const BACKGROUND_SPHERE_RADIUS_CONSTELLATIONS = 5200;
/**
 * Radius of the spherical shell for procedural nebulae planes
 * Unit: game units.
 */
export const BACKGROUND_SPHERE_RADIUS_NEBULAE = 5400;
/**
 * Radius of the inside-out sphere rendering the Milky Way galactic band
 * Unit: game units.
 */
export const BACKGROUND_SPHERE_RADIUS_MILKYWAY = 5600;
/**
 * Z offset applied to the concentric sky dome relative to the camera
 *
 * Placing the dome center slightly ahead of the camera along -Z widens the visible
 * sky arc so more constellations, Milky Way structure, nebulae, and galaxies fit in view.
 * Unit: game units.
 */
export const BACKGROUND_SKY_DOME_Z_OFFSET = -2400;
/**
 * Radius of the spherical shell for distant background galaxies
 * Unit: game units.
 */
export const BACKGROUND_SPHERE_RADIUS_GALAXIES = 5800;

// --- Celestial Sphere Render Order (deepest to closest, all behind gameplay z = 0) ---
/**
 * Render order for distant background galaxies
 *
 * Negative value guarantees galaxies render behind the Milky Way dust lanes
 * and all foreground gameplay transparents regardless of camera zoom.
 */
export const BACKGROUND_RENDER_ORDER_GALAXIES = -50;
/**
 * Render order for the Milky Way inside-out sky sphere
 *
 * Negative value prevents the sphere origin from sorting in front of foreground
 * transparents such as the Sun's Luminance Rings when zoomed out past the sky dome offset.
 */
export const BACKGROUND_RENDER_ORDER_MILKYWAY = -40;
/**
 * Render order for procedural and catalog nebula planes
 *
 * Keeps nebulae rendered in front of the Milky Way and behind stars and gameplay transparents.
 */
export const BACKGROUND_RENDER_ORDER_NEBULAE = -30;
/**
 * Render order for foreground catalog stars
 *
 * Keeps stars rendered in front of nebulae and behind constellations and gameplay transparents.
 */
export const BACKGROUND_RENDER_ORDER_STARS = -20;
/**
 * Render order for constellation line segments
 *
 * Keeps constellation lines rendered after stars and behind all foreground gameplay transparents.
 */
export const BACKGROUND_RENDER_ORDER_CONSTELLATIONS = -10;

/**
 * Base opacity of the star points
 */
export const BACKGROUND_STAR_ALPHA = 0.8;
/**
 * Amount of random variance applied to fallback procedural star magnitudes
 */
export const BACKGROUND_STAR_SIZE_VARIANCE = 5;
/**
 * Minimum allowed pixel size for a star
 */
export const BACKGROUND_STAR_MIN_SIZE = 2.2;
/**
 * Multiplier for constellation stars to make them bigger
 */
export const BACKGROUND_STAR_CONSTELLATION_MULT = 2;
/**
 * Reference distance used by the star shader to scale point sizes with depth
 * Unit: game units.
 */
export const BACKGROUND_STAR_ATTENUATION_DIST = 5400;
/**
 * Number of procedural stars generated when remote GeoJSON data cannot be fetched
 * Unit: count.
 */
export const BACKGROUND_FALLBACK_STAR_COUNT = 1200;
/**
 * Base opacity of the constellation line segments
 */
export const BACKGROUND_CONSTELLATION_OPACITY = 0.06;

// --- Nebula Configuration ---
/**
 * Total number of procedural nebula planes to generate
 * Unit: count.
 */
export const BACKGROUND_NEBULA_COUNT = 5;
/**
 * Noise scale for the procedural nebula texture
 * Unit: multiplier.
 */
export const BACKGROUND_NEBULA_NOISE_SCALE = 6.0;
/**
 * Density offset applied to the noise to control cloud thickness
 *
 * A negative offset clamps low-noise regions to zero so empty space remains pure black.
 */
export const BACKGROUND_NEBULA_DENSITY = -0.15;
/**
 * Exponent falloff applied to the noise to sharpen cloud edges
 *
 * Higher values carve sparse, wispy filaments instead of a uniform veil.
 * Unit: exponent.
 */
export const BACKGROUND_NEBULA_FALLOFF = 3.5;
/**
 * Physical width and height of each procedural nebula plane on the celestial sphere
 * Unit: game units.
 */
export const BACKGROUND_NEBULA_PLANE_SIZE = 5500;
/**
 * Global opacity multiplier applied to the rendered nebulae
 *
 * The post-processing value is kept low to compensate for EffectComposer
 * linear-to-sRGB gamma lift and additive overlap across nebula planes.
 * Unit: opacity.
 */
export const BACKGROUND_NEBULA_OPACITY = {
  high: 0.035, // for post-processing enabled (compensates for linear-to-sRGB lift and additive overlap)
  low: 0.45, // for post-processing disabled (needs more base visibility without gamma lift)
};

/**
 * Maximum number of catalog nebulae rendered per detail level
 * Unit: count.
 */
export const BACKGROUND_DSO_NEBULA_MAX_COUNT = {
  high: 40,
  medium: 20,
};

// --- Galaxy Configuration ---
/**
 * Fallback number of procedural distant background galaxies when offline
 * Unit: count.
 */
export const BACKGROUND_GALAXY_COUNT = 8;
/**
 * Maximum number of catalog galaxies rendered per detail level
 * Unit: count.
 */
export const BACKGROUND_DSO_GALAXY_MAX_COUNT = {
  high: 28,
  medium: 14,
};
/**
 * Global opacity multiplier applied to distant background galaxies
 *
 * The post-processing value is kept lower to compensate for EffectComposer
 * linear-to-sRGB gamma lift.
 * Unit: opacity.
 */
export const BACKGROUND_GALAXY_OPACITY = {
  high: 0.075, // for post-processing enabled (compensates for linear-to-sRGB lift)
  low: 0.28, // for post-processing disabled (needs more base visibility without gamma lift)
};

// --- Milky Way Configuration ---
/**
 * Seed offset added to the level reset counter for deterministic Milky Way generation
 */
export const BACKGROUND_MILKY_WAY_SEED_OFFSET = 555;
/**
 * Global opacity multiplier applied to the rendered Milky Way band
 *
 * The post-processing value is kept lower to compensate for EffectComposer
 * linear-to-sRGB gamma lift while keeping the dust lanes legible.
 * Unit: opacity.
 */
export const BACKGROUND_MILKY_WAY_OPACITY = {
  high: 0.065, // for post-processing enabled (compensates for linear-to-sRGB lift)
  low: 0.42, // for post-processing disabled (needs more base visibility without gamma lift)
};
