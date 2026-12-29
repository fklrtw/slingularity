/**
 * Field of view for the main perspective camera
 * Unit: degrees.
 */
export const CAMERA_FOV = 45;
/**
 * Initial world position of the camera at session start
 * Unit: array [x, y, z] (game units).
 */
export const CAMERA_INITIAL_POS: [number, number, number] = [0, 0, 100];
/**
 * Near clipping plane for the main camera
 * Unit: game units. Constraints: must be positive.
 */
export const CAMERA_NEAR = 1;
/**
 * Far clipping plane for the main camera
 * Unit: game units. Constraints: must be greater than CAMERA_NEAR.
 */
export const CAMERA_FAR = 12000;

/**
 * Maximum allowed camera distance from the ecliptic plane across all camera modes
 * Unit: game units. Prevents unbounded zoom-out so the Spaceship and planets stay legible.
 */
export const CAMERA_MAX_DIST = 4000;

/**
 * Minimum extra far-plane clearance beyond the ecliptic plane (z = 0)
 * Unit: game units. Guarantees gameplay objects and deep background layers (z = -1800 to -2300)
 * are never clipped even if the camera distance increases.
 */
export const CAMERA_FAR_DEPTH_MARGIN = 4000;

/**
 * Maximum frame delta time accepted by camera smoothing in seconds
 * Unit: seconds. Keeps 30 FPS frames unclamped while preventing jumps after tab pauses.
 */
export const CAMERA_MAX_SMOOTHING_DELTA_SECONDS = 0.1;

/**
 * Fallback camera distance used when target bounds cannot be computed
 * Unit: game units.
 */
export const CAMERA_DIST_FALLBACK = 200;

/**
 * Fraction of the viewport half-extent used when framing the next target steadily
 * Unit: ratio in (0, 1]. Leaves a small margin from the viewport edges.
 */
export const CAMERA_TARGET_FRAME_FILL = 0.92;

/**
 * Fraction of the viewport half-extent enforced as a containment floor target
 * Unit: ratio in (0, 1]. Used with smooth asymmetric zoom-out so the next target's center
 * stays inside the viewport without snapping in a single frame.
 */
export const CAMERA_TARGET_GUARANTEE_FILL = 0.98;

/**
 * Distance multiple of the approached planet's Atmosphere radius where look-ahead blending starts
 * Unit: multiplier (> 1). Blends smoothly from the approached planet to the following target,
 * reaching 100% right at the Atmosphere boundary so entering orbit has no camera jump.
 */
export const CAMERA_LOOKAHEAD_ATMOSPHERE_MULTIPLIER = 2.5;

/**
 * Faster smoothing factor used when zooming out to reveal a newly selected target
 * Unit: interpolation factor in (0, 1]. Smooths abrupt target switches (e.g., skipping planets)
 * instead of snapping zoom in a single frame.
 */
export const CAMERA_ZOOM_OUT_SMOOTHING = 0.14;

/**
 * Spaceship absolute velocity at or below which no extra speed-based zoom-out is applied
 * Unit: game units per second. Matches Level 1's initial orbital speed (DIFFICULTY_INITIAL_ORBIT_SPEED.start).
 */
export const CAMERA_SPEED_ZOOM_MIN_VELOCITY = 400;

/**
 * Spaceship absolute velocity at or above which speed-based zoom-out reaches its maximum
 * Unit: game units per second. Matches SOLAR_SYSTEM_VELOCITY_MAX.
 */
export const CAMERA_SPEED_ZOOM_MAX_VELOCITY = 1000;

/**
 * Maximum extra camera distance added at peak Spaceship velocity across all camera modes
 * Unit: game units. Still capped by CAMERA_MAX_DIST.
 */
export const CAMERA_SPEED_ZOOM_MAX_ADD_DIST = 120;

/**
 * Slow interpolation (lerp) factor applied exclusively to the speed-based zoom-out offset
 * Unit: interpolation factor in (0, 1]. Prevents rapid velocity changes from swinging the camera zoom.
 */
export const CAMERA_SPEED_ZOOM_SMOOTHING = 0.012;

/**
 * Camera parameters for Heliocentric mode
 *
 * adaptive framing that encompasses the spaceship and its current target.
 */
export const CAMERA_CONFIG_HELIOCENTRIC = {
  /** base smoothing factor for position interpolation */
  smoothing: 0.06,
  /** absolute minimum distance from the focus plane */
  minDist: 200,
  /** extra distance added to calculated framing zoom */
  addDist: 25,
  /** symmetric padding around computed target bounds */
  boxBuffer: 10,
  /** radial offset used to widen the view when skipping targets */
  skipBuffer: 20,
};

/**
 * Camera parameters for Aligned mode
 *
 * vertical alignment with the sun-portal axis.
 */
export const CAMERA_CONFIG_ALIGNED = {
  /** base smoothing factor for position interpolation */
  smoothing: 0.06,
  /** dampening factor for lateral (East-West) movement relative to axis */
  deviationFactor: 0.15,
  /** absolute minimum distance from the focus plane */
  minDist: 200,
  /** extra distance added to calculated framing zoom */
  addDist: 25,
  /** symmetric padding around computed target bounds */
  boxBuffer: 10,
  /** radial offset used to widen the view when skipping targets */
  skipBuffer: 20,
};

/**
 * Camera parameters for Ship Follow mode
 *
 * baseline zoom level centered strictly on the spaceship that zooms out when needed to keep the next target in frame.
 */
export const CAMERA_CONFIG_SHIP = {
  /** high-responsiveness smoothing factor for tight tracking */
  smoothing: 0.2,
  /** baseline (minimum) distance from the focus plane */
  dist: 350,
};
