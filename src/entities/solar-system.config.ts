/**
 * Solar system's gravitational constant
 * Gravitational constant used in the physics simulation in mass-distance units. Must be positive.
 */
export const SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT = 800.0;
/**
 * Gravity falloff exponent
 * Exponent used to calculate gravitational falloff distance. Must be positive.
 */
export const SOLAR_SYSTEM_GRAVITY_FALLOFF_EXPONENT = 2;
/**
 * Solar system's sun gravity factor
 * Multiplier to scale the sun's gravitational pull on the Spaceship relative to planets.
 */
export const SOLAR_SYSTEM_SUN_GRAVITY_FACTOR = 0.2;
/**
 * Base gravity multiplier applied to planets and comets so true Newtonian orbits remain playable
 * Unit: multiplier. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR = 4.0;
/**
 * Softening radius factor used in softened Newtonian gravity (softening = body.radius * factor)
 * Prevents extreme acceleration spikes near planetary cores while preserving reach.
 */
export const SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR = 1.2;
/**
 * Distance from the sun to the first spawned planet
 * Unit: game units. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_PLANET_START_DIST = 100.0;
/**
 * Variance applied to the angle offset between consecutive planets
 * Unit: radians. Constraints: must be non-negative.
 */
export const SOLAR_SYSTEM_PLANET_ANGLE_VARIANCE = 0.4;
/**
 * Min eccentricity range for elliptical planet orbits
 * Unit: ratio. Constraints: range [0, 1].
 */
export const SOLAR_SYSTEM_PLANET_ECCENTRICITY_RANGE_MIN = 0.04;
/**
 * Max eccentricity range for elliptical planet orbits
 * Unit: ratio. Constraints: range [0, 1], must be >= min.
 */
export const SOLAR_SYSTEM_PLANET_ECCENTRICITY_RANGE_MAX = 0.12;
/**
 * Minimum radial clearance maintained between adjacent planet Atmosphere envelopes
 * Unit: game units. Constraints: must be non-negative.
 */
export const SOLAR_SYSTEM_ORBIT_CLEARANCE_MARGIN = 8.0;
/**
 * Starting orbital radius multiplier inside the first planet's Atmosphere edge
 * Provides a safety margin so chord drift or sun pull cannot push the Spaceship outside on frame 1.
 */
export const SOLAR_SYSTEM_START_ORBIT_RADIUS_FACTOR = 0.9;
/**
 * Minimum gravity margin multiplier applied to the first planet's mass
 * Ensures the starting planet holds a bound circular orbit even with a wide Atmosphere.
 */
export const SOLAR_SYSTEM_START_PLANET_GRAVITY_MARGIN = 1.25;
/**
 * Minimum visual radius of a generated planet
 * Unit: game units. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_MIN_PLANET_SIZE = 5;
/**
 * Fixed visual radius of the first planet in every level
 * Unit: game units. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_FIRST_PLANET_SIZE = 6.0;
/**
 * Percentage chance that a generated planet will have visual rings
 * Unit: probability. Constraints: range [0.0, 1.0].
 */
export const SOLAR_SYSTEM_PLANET_RING_CHANCE = 0.3;
/**
 * Multiplier range min for randomized ring rotation
 * Unit: multiplier.
 */
export const SOLAR_SYSTEM_PLANET_RING_ROTATION_MIN = 2;
/**
 * Multiplier range max for randomized ring rotation
 * Unit: multiplier.
 */
export const SOLAR_SYSTEM_PLANET_RING_ROTATION_MAX = 3;
/**
 * Constant angular velocity for all orbiting planets
 * Unit: radians per second.
 */
export const SOLAR_SYSTEM_PLANET_OMEGA = 0.25;
/**
 * Constant angular velocity for comets
 * Unit: radians per second.
 */
export const SOLAR_SYSTEM_COMET_OMEGA = 2.0;
/**
 * Multiplier scaling the Sun's Newtonian gravitational pull on Comets
 * Matches vis-viva orbital speeds to the solar system pacing.
 */
export const SOLAR_SYSTEM_COMET_SUN_GRAVITY_FACTOR = 1.0;
/**
 * Multiplier scaling active planet gravitational pull on Comets
 * Produces visible orbital deflection and slingshots while keeping distant orbits stable.
 */
export const SOLAR_SYSTEM_COMET_PLANET_GRAVITY_FACTOR = 0.45;
/**
 * Minimum distance a comet's orbit can pass from the sun center
 */
export const SOLAR_SYSTEM_COMET_MIN_PERIAPSIS = 70.0;
/**
 * Minimum planet mass
 * Minimum mass range for generated planets in mass units. Must be positive.
 */
export const SOLAR_SYSTEM_PLANET_MASS_RANGE_MIN = 2200.0;
/**
 * Maximum planet mass
 * Maximum mass range for generated planets in mass units. Must be greater than or equal to min mass.
 */
export const SOLAR_SYSTEM_PLANET_MASS_RANGE_MAX = 4000.0;
/**
 * Maximum physics delta time
 * Maximum allowed delta time per physics frame in seconds. Approx 30fps clamp to prevent instability.
 */
export const SOLAR_SYSTEM_DT_MAX = 0.033;
/**
 * Maximum spacecraft speed
 * Maximum absolute speed the spacecraft can reach in game units per second.
 */
export const SOLAR_SYSTEM_VELOCITY_MAX = 1000;
/**
 * Annihilation velocity boost
 * Multiplier applied to velocity when a planet is annihilated.
 */
export const SOLAR_SYSTEM_ANNIHILATION_BOOST_MULTIPLIER = 1.125;
/**
 * Chance that a generated celestial body will be a comet instead of a planet
 * Unit: probability. Constraints: range [0.0, 1.0].
 */
export const SOLAR_SYSTEM_COMET_CHANCE = 0.15;
/**
 * Min eccentricity range for comet orbits
 * Unit: ratio. Constraints: range [0, 1].
 */
export const SOLAR_SYSTEM_COMET_ECCENTRICITY_MIN = 0.6;
/**
 * Max eccentricity range for comet orbits
 * Unit: ratio. Constraints: range [0, 1], must be >= min.
 */
export const SOLAR_SYSTEM_COMET_ECCENTRICITY_MAX = 0.99;
/**
 * Power-law exponent biasing Comet semi-major axis distribution toward tighter inner orbits
 * Values above 1 skew random draws closer to the inner system while still spanning the full radius.
 */
export const SOLAR_SYSTEM_COMET_SEMI_MAJOR_AXIS_BIAS_EXPONENT = 1.6;
/**
 * Fraction of planet count used to determine how many interstellar Comets spawn per level
 * Always clamped to at least one interstellar Comet per level.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_CHANCE = 0.08;
/**
 * Minimum eccentricity for hyperbolic interstellar Comet trajectories
 * Must be strictly greater than 1.0 to form an open hyperbola.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MIN = 1.25;
/**
 * Maximum eccentricity for hyperbolic interstellar Comet trajectories
 * Must be greater than or equal to the minimum eccentricity.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MAX = 2.2;
/**
 * Minimum asymptotic cruise speed for interstellar Comets
 * Unit: game units per second. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN = 150.0;
/**
 * Maximum asymptotic cruise speed for interstellar Comets
 * Unit: game units per second. Constraints: must be greater than or equal to min speed.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MAX = 220.0;
/**
 * Multiplier applied to the outermost planet distance for interstellar entry and exit bounds
 * Unit: multiplier. Constraints: must be greater than 1.0.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_MULTIPLIER = 1.45;
/**
 * Additional radial margin added to the interstellar Comet entry and exit boundary
 * Unit: game units. Constraints: must be non-negative.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_PADDING = 160.0;
/**
 * Minimum dormant cooldown duration between periodic interstellar Comet flybys
 * Unit: seconds. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MIN = 4.0;
/**
 * Maximum dormant cooldown duration between periodic interstellar Comet flybys
 * Unit: seconds. Constraints: must be greater than or equal to min cooldown.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MAX = 9.0;
/**
 * Maximum periapsis distance as a fraction of the system outer radius for interstellar Comets
 * Keeps hyperbolic passes cutting through the playable solar system.
 */
export const SOLAR_SYSTEM_INTERSTELLAR_COMET_PERIAPSIS_MAX_FACTOR = 0.85;

// --- Comet Tail Configuration ---
export const SOLAR_SYSTEM_COMET_TAIL = {
  /** Number of segments in the tail history */
  length: 50,
  /** Speed at which the tail moves away from the sun (solar wind) */
  windSpeed: 25.0,
  /** How much of the comet's velocity the tail segments inherit */
  momentumFactor: -0.125,
  /** How much the tail spreads out over time */
  spreadRate: 0.1,
  /** Base opacity of the tail */
  opacity: 0.06,
  /** Width of the tail at the comet head */
  startWidth: 1.0,
  /** Width multiplier at the end of the tail */
  endWidthFactor: 4.0,
};

// --- Importance-Based Planet Visibility Culling ---
/**
 * Throttle interval between planet visibility culling evaluations
 * Unit: seconds (~15 Hz). Constraints: must be positive.
 */
export const SOLAR_SYSTEM_CULLING_INTERVAL_SECONDS = 1 / 15;

/**
 * Minimum projected diameter in CSS pixels for a planet and its Atmosphere to remain visible
 * Unit: pixels. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_CULLING_MIN_SCREEN_PIXELS = 2.0;

/**
 * Margin multiplier applied to the viewport half-diagonal when checking frustum bounds
 * Prevents visible pop-in as the camera pans or rotates. Constraints: must be >= 1.0.
 */
export const SOLAR_SYSTEM_CULLING_FRUSTUM_MARGIN = 1.25;

/**
 * 2D XY distance from the camera center within which Comets are never culled
 * Unit: game units. Constraints: must be non-negative.
 */
export const SOLAR_SYSTEM_CULLING_COMET_KEEP_DISTANCE = 400.0;

/**
 * Number of adjacent planet indices around the next target planet that are never culled
 * Unit: index count. Constraints: must be non-negative integer.
 */
export const SOLAR_SYSTEM_CULLING_ADJACENT_PLANET_WINDOW = 1;

/**
 * Maximum number of simultaneous Annihilation radial-paint meshes kept in the reusable pool
 * Unit: count. Constraints: must be a positive integer.
 */
export const SOLAR_SYSTEM_ANNIHILATOR_POOL_SIZE = 16;

/**
 * Throttle interval between portalPosition writes into the Zustand store
 * Unit: seconds (~15 Hz). High-frequency consumers read systemRef.current.portalPosition directly.
 */
export const SOLAR_SYSTEM_PORTAL_STORE_SYNC_INTERVAL_SECONDS = 1 / 15;

/**
 * Throttle interval between batched sun growth and Spaceship telemetry syncs into the Zustand store
 * Unit: seconds (~15 Hz). Physics ticks read and accumulate in `systemRef.current.highFrequencyTelemetry`.
 */
export const SOLAR_SYSTEM_TELEMETRY_STORE_SYNC_INTERVAL_SECONDS = 1 / 15;

/**
 * Fixed physics integration step shared by the live lockstep loop and Demo Player planner
 * Matches 60 Hz at `SPACESHIP_SPEED_MULTIPLIER = 0.1` while render interpolation keeps all refresh rates smooth.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const SOLAR_SYSTEM_FIXED_PHYSICS_STEP = 1 / 600;

/**
 * Maximum number of fixed physics substeps executed during a single rendered frame
 * Prevents spiral-of-death stalls after background tabs or frame hiccups.
 */
export const SOLAR_SYSTEM_MAX_FIXED_STEPS_PER_FRAME = 6;

/**
 * Fraction of tangential shear velocity blended toward center-of-mass velocity on glancing impacts
 * The normal axis is always 100% inelastic so total linear momentum is conserved in both axes.
 * Unit: ratio. Constraints: range [0, 1].
 */
export const SOLAR_SYSTEM_COLLISION_TANGENTIAL_BLEND = 0.45;
