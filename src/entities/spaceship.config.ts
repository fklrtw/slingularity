/**
 * Default emissive intensity for the Spaceship's material
 * Unit: intensity. Constraints: must be non-negative.
 */
export const SPACESHIP_EMISSIVE_INTENSITY = 1.0;
/**
 * Properties for the engine thrusters attached to the player Spaceship
 * Includes intensity (brightness), distance (reach), core size, emissive power, and count.
 */
export const SPACESHIP_THRUSTERS = {
  /**
   * Brightness intensity of the thruster light
   * Unit: intensity.
   */
  intensity: 150.0,
  /**
   * Maximum distance the thruster light reaches
   * Unit: game units.
   */
  distance: 40,
  /**
   * Number of engine thrusters
   */
  count: 2,
  /**
   * Spacing between thrusters
   */
  spacing: 1.2,
  /**
   * Position of the thrusters group relative to the spaceship center
   */
  position: { x: 0, y: -2.0, z: 0.8 },
  /**
   * Visual radius of the glowing thruster core
   */
  coreRadius: 0.25,
  /**
   * Emissive intensity for the core mesh (for post-processing bloom)
   */
  coreEmissiveIntensity: 40.0,
  color: '#00ffff', // Cyan
};
/**
 * Navigation lights configuration
 */
export const SPACESHIP_NAV_LIGHTS = {
  intensity: 20,
  distance: 25,
  size: 0.15,
  emissiveIntensity: 60,
  position: { x: 2.35, y: -0.2, z: 0.8 },
  segments: 8,
  portColor: '#ff0000', // Red
  starboardColor: '#00ff00', // Green
};
/**
 * Spaceship orientation
 * Euler rotation [x, y, z]
 */
export const SPACESHIP_ROTATION: [number, number, number] = [0, 0, Math.PI / 2];
/**
 * Cockpit internal light configuration
 */
export const SPACESHIP_COCKPIT_LIGHT = {
  intensity: 15,
  distance: 10,
  color: '#aaddff',
  position: { x: 0, y: 0.8, z: 0.8 },
};
/**
 * Shared sphere segment count for small emissive Spaceship light spheres (thruster cores and nav lights)
 * Unit: segments per axis. Constraints: must be a positive integer.
 */
export const SPACESHIP_LIGHT_SPHERE_SEGMENTS = 8;
/**
 * Intensity multiplier applied to the single shared thruster centroid pointLight per detail tier
 * Disabled tiers use intensity 0 (never unmounted or visible=false) so Three.js WebGLLights keeps
 * NUM_POINT_LIGHTS constant and avoids mid-game shader recompilation on tier switches.
 */
export const SPACESHIP_THRUSTER_LIGHT_INTENSITY_MULTIPLIER_BY_DETAIL: Record<
  'low' | 'high',
  number
> = {
  low: 0,
  high: 1,
};
/**
 * Intensity multiplier applied to the internal cockpit pointLight per detail tier
 * Disabled tiers use intensity 0 (never unmounted or visible=false) so Three.js WebGLLights keeps
 * NUM_POINT_LIGHTS constant and avoids mid-game shader recompilation on tier switches.
 */
export const SPACESHIP_COCKPIT_LIGHT_INTENSITY_MULTIPLIER_BY_DETAIL: Record<
  'low' | 'high',
  number
> = {
  low: 0,
  high: 1,
};
/**
 * Whether wing navigation lights emit dynamic pointLights (emissive meshes always remain visible)
 */
export const SPACESHIP_NAV_LIGHTS_POINT_LIGHT_ENABLED = false;

/**
 * Dynamic light budget derived for a given Spaceship detail tier
 */
export interface SpaceshipLightBudget {
  /** intensity multiplier applied to the always-mounted thruster centroid pointLight */
  thrusterLightIntensityMultiplier: number;
  /** whether wing navigation pointLights are mounted */
  navLights: boolean;
  /** intensity multiplier applied to the always-mounted internal cockpit pointLight */
  cockpitLightIntensityMultiplier: number;
  /** total dynamic pointLights mounted by the Spaceship (constant across every tier) */
  totalDynamicLights: number;
}

/**
 * Returns the constant dynamic light budget for the given Spaceship detail tier
 *
 * Keeps mounted pointLight counts identical across every detail tier, flight state, and
 * level reset because Three.js skips lights with `visible === false` in `projectObject`
 * and hashes `pointLength` into `NUM_POINT_LIGHTS` in `WebGLLights.setup`. Using
 * intensity `0` on low detail avoids mid-game shader recompilation.
 * @param spaceshipDetail - active Spaceship geometric detail tier
 */
export function getSpaceshipLightBudget(spaceshipDetail: 'low' | 'high'): SpaceshipLightBudget {
  const thrusterLightIntensityMultiplier =
    SPACESHIP_THRUSTER_LIGHT_INTENSITY_MULTIPLIER_BY_DETAIL[spaceshipDetail];
  const navLights = SPACESHIP_NAV_LIGHTS_POINT_LIGHT_ENABLED;
  const cockpitLightIntensityMultiplier =
    SPACESHIP_COCKPIT_LIGHT_INTENSITY_MULTIPLIER_BY_DETAIL[spaceshipDetail];
  // thruster centroid and cockpit pointLights stay mounted on every tier
  const totalDynamicLights = 1 + (navLights ? 2 : 0) + 1;
  return {
    thrusterLightIntensityMultiplier,
    navLights,
    cockpitLightIntensityMultiplier,
    totalDynamicLights,
  };
}
/**
 * Frame-rate-independent exponential smoothing rate for free-flight Spaceship orientation
 * Unit: 1/second. Constraints: must be positive.
 */
export const SPACESHIP_STEER_ROTATION_RATE = 18.0;
/**
 * Base acceleration scale for the smooth outer gravity funnel outside a planet's Atmosphere
 * Unit: multiplier relative to centripetal acceleration at current speed and distance.
 */
export const SPACESHIP_OUTER_FUNNEL_SCALE = 0.85;
/**
 * Weight applied to the outer gravity funnel when the Spaceship is moving away from the planet
 * Unit: ratio (0-1). Lower values let escaping trajectories depart more cleanly.
 */
export const SPACESHIP_OUTER_FUNNEL_RECEDING_WEIGHT = 0.25;
/**
 * Exponential radial velocity damping rate scaled by orbitStabilization inside the Atmosphere
 * Unit: 1/second. Constraints: must be positive.
 */
export const SPACESHIP_RADIAL_DAMPING_RATE = 10.0;
/**
 * Smooth radial spring rate steering the Spaceship toward its speed-coupled orbit radius
 * Unit: 1/second. Constraints: must be positive.
 */
export const SPACESHIP_RADIUS_SPRING_RATE = 8.0;
/**
 * Deflection gain applied to steep off-center descents when coreAvoidance is enabled
 * Unit: multiplier. Constraints: higher = stronger curve around planet core.
 */
export const SPACESHIP_CORE_AVOIDANCE_FACTOR = 2.6;
/**
 * Tangential speed fraction below which core avoidance fades out for near-direct core impacts
 * Unit: ratio (0-1).
 */
export const SPACESHIP_CORE_AVOIDANCE_DEAD_ZONE = 0.12;
/**
 * Margin beyond Atmosphere radius at which an outgoing Spaceship exits orbital capture smoothly
 * Unit: multiplier relative to Atmosphere radius.
 */
export const SPACESHIP_ATMOSPHERE_EXIT_MARGIN = 1.02;
/**
 * Orbit stabilization threshold at or above which an orbit is locked inside the Atmosphere
 * Unit: ratio (0-1). Below this threshold fast trajectories can spiral out and escape.
 */
export const SPACESHIP_ORBIT_LOCK_STABILIZATION_THRESHOLD = 0.8;
/**
 * Speed ratio relative to the planet's bound circular speed at atmosphereRadius where the overspeed warning starts
 * Prevents false positives on Planet 1's safe starting orbit at 0.92 * atmosphereRadius.
 */
export const SPACESHIP_ORBIT_OVERSPEED_START_RATIO = 1.05;
/**
 * Speed ratio relative to the planet's bound circular speed at atmosphereRadius where the overspeed warning peaks
 * Unit: multiplier. At or above this ratio orbitOverspeedFactor clamps to 1.0.
 */
export const SPACESHIP_ORBIT_OVERSPEED_FULL_RATIO = 1.35;
/**
 * Physics time step used when simulating the Easy-mode release-timing preview rollout
 * Unit: physics seconds. Constraints: must be positive.
 */
export const SPACESHIP_RELEASE_HINT_STEP_DT = 0.015;
/**
 * Maximum number of forward rollout steps evaluated for the Easy-mode release-timing aid
 * Unit: step count. Constraints: must be a positive integer.
 */
export const SPACESHIP_RELEASE_HINT_MAX_STEPS = 64;
/**
 * Outer lead-in margin multiplier relative to the target capture radius for the green release hint
 * Unit: multiplier. Constraints: must be non-negative.
 */
export const SPACESHIP_RELEASE_HINT_MARGIN_MULTIPLIER = 1.25;
/**
 * Minimum outer lead-in margin in game units for small targets like the Target Portal
 * Unit: game units. Constraints: must be non-negative.
 */
export const SPACESHIP_RELEASE_HINT_MIN_MARGIN = 55.0;
/**
 * Minimum green release hint intensity at the outer edge of the target capture radius
 * Unit: ratio (0-1). Ramps smoothly from this floor at the capture edge to 1.0 at dead center.
 */
export const SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR = 0.65;
/**
 * Maximum total secondary-body gravity relative to the active planet's gravity while orbiting
 * Prevents the sun or passing Comets from ripping an orbiting Spaceship out of its orbit.
 */
export const SPACESHIP_SECONDARY_GRAVITY_MAX_RATIO = 0.08;
/**
 * Attenuation applied to the along-velocity (speed-boosting) component of planet gravity
 * Scaled by orbitStabilization: 0.9 removes 90% of unnatural dive boost in Easy while keeping
 * 100% of perpendicular curving and full Newtonian energy conservation in Hard.
 */
export const SPACESHIP_PARALLEL_GRAVITY_DAMPING = 0.9;
/**
 * Velocity magnitude squared below which orientation updates are skipped
 * Unit: units squared.
 */
export const SPACESHIP_ORIENTATION_THRESHOLD = 0.001;
/**
 * Smoothing factor for orientation during locked orbit
 * Unit: smoothing factor. Constraints: 1.0 = instant.
 */
export const SPACESHIP_ORBIT_ROTATION_SMOOTHING = 1.0;
/**
 * Duration for the visual boost effect when receiving an Annihilation speed boost
 * Unit: seconds. Constraints: must be non-negative.
 */
export const SPACESHIP_BOOST_EFFECT_DURATION = 0.8;
/**
 * Peak emissive intensity for the boost effect
 * Unit: intensity. Constraints: must be positive.
 */
export const SPACESHIP_BOOST_EMISSIVE_MULT = 40.0;
/**
 * Peak length of each twin afterburner plasma plume along local -Y
 * Unit: game units. Constraints: must be positive.
 */
export const SPACESHIP_BOOST_PLUME_LENGTH = 10.5;
/**
 * Base radius of the outer cyan afterburner cone at the thruster nozzle
 * Unit: game units. Constraints: must be positive.
 */
export const SPACESHIP_BOOST_PLUME_RADIUS = 0.55;
/**
 * Relative radius and length scale of the inner white-hot core cone
 * Unit: ratio (0-1). Constraints: must be positive.
 */
export const SPACESHIP_BOOST_PLUME_INNER_SCALE = 0.52;
/**
 * Angular frequency for the subtle afterburner plasma flicker during boost
 * Unit: radians per second. Constraints: must be non-negative.
 */
export const SPACESHIP_BOOST_PLUME_FLICKER_FREQUENCY = 85.0;
/**
 * Relative length amplitude of the subtle afterburner plasma flicker
 * Unit: ratio (0-1). Constraints: keep small to avoid distracting strobing.
 */
export const SPACESHIP_BOOST_PLUME_FLICKER_AMPLITUDE = 0.08;
/**
 * Color of the outer additive afterburner plume cone
 */
export const SPACESHIP_BOOST_PLUME_COLOR = '#00ffff';
/**
 * Color of the inner additive white-hot afterburner core cone
 */
export const SPACESHIP_BOOST_PLUME_CORE_COLOR = '#ffffff';
/**
 * Number of staggered anchored slipstream rings spawned per Annihilation boost
 * Unit: count. Constraints: must be a positive integer.
 */
export const SPACESHIP_BOOST_RING_COUNT = 2;
/**
 * Delay before spawning each subsequent slipstream ring so motion separates them in world space
 * Unit: seconds. Constraints: must be non-negative.
 */
export const SPACESHIP_BOOST_RING_STAGGER_SECONDS = 0.085;
/**
 * Active lifetime of each anchored expanding slipstream ring
 * Unit: seconds. Constraints: must be positive.
 */
export const SPACESHIP_BOOST_RING_DURATION = 0.45;
/**
 * Initial radius of each slipstream ring at spawn
 * Unit: game units. Constraints: must be positive.
 */
export const SPACESHIP_BOOST_RING_START_RADIUS = 2.0;
/**
 * Final radius each slipstream ring expands to before fading out
 * Unit: game units. Constraints: must be greater than start radius.
 */
export const SPACESHIP_BOOST_RING_END_RADIUS = 9.5;
/**
 * Tilt angle around local X so each ring reads as a 3D hoop from the top-down +Z camera
 * Unit: radians.
 */
export const SPACESHIP_BOOST_RING_TILT_RADIANS = 1.05;
/**
 * Color of the anchored additive slipstream rings
 */
export const SPACESHIP_BOOST_RING_COLOR = '#66ffff';
/**
 * Additional ribbon width multiplier applied to SpaceshipTrail samples stamped at peak boost
 * Unit: multiplier offset (1.35 -> 2.35x normal width at peak boost).
 */
export const SPACESHIP_BOOST_TRAIL_WIDTH_BOOST = 1.35;
/**
 * Blend amount shifting SpaceshipTrail vertex RGB toward white at peak boost
 * Unit: ratio (0-1).
 */
export const SPACESHIP_BOOST_TRAIL_CORE_BLEND = 0.75;
/**
 * Extra vertex opacity multiplier applied to SpaceshipTrail samples stamped at peak boost
 * Unit: multiplier offset (final alpha clamped to 1.0).
 */
export const SPACESHIP_BOOST_TRAIL_ALPHA_BOOST = 0.35;

// --- Trail Configuration ---
/**
 * Width of the Spaceship engine trail
 * Unit: pixels/game units. Constraints: must be positive.
 */
export const SPACESHIP_TRAIL_WIDTH = 5;
/**
 * Scale factor for the spaceship model
 */
export const SPACESHIP_SCALE = 1.0;
/**
 * Number of segments in the trail
 * Unit: count. Constraints: higher = smoother/longer.
 */
export const SPACESHIP_TRAIL_LENGTH = 180;
/**
 * Rate at which the trail fades out
 * Unit: decay rate. Constraints: higher = shorter-lived.
 */
export const SPACESHIP_TRAIL_DECAY = 1.0;
/**
 * Mass of the Spaceship used for momentum exchange during collisions
 * Scaled relative to Comets (~440), Planets (2200-4000), and the Sun (20000+).
 * Unit: mass units. Constraints: must be positive.
 */
export const SPACESHIP_MASS = 150.0;
/**
 * Ship speed master multiplier
 * Master speed multiplier for the physics simulation. Must be positive.
 */
export const SPACESHIP_SPEED_MULTIPLIER = 0.1;
