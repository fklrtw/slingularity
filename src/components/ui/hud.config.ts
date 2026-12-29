/**
 * Interval between Hud state updates
 * Unit: seconds. Constraints: must be positive.
 */
export const HUD_UPDATE_INTERVAL = 0.033;

/**
 * Horizontal center coordinate for the velocity semicircle arc dial in SVG viewBox units
 */
export const HUD_VELOCITY_ARC_CENTER_X = 50;

/**
 * Vertical center coordinate for the velocity semicircle arc dial in SVG viewBox units
 */
export const HUD_VELOCITY_ARC_CENTER_Y = 52;

/**
 * Radius of the velocity semicircle arc dial in SVG viewBox units
 */
export const HUD_VELOCITY_ARC_RADIUS = 38;

/**
 * Total stroke length of the 180-degree velocity semicircle arc
 * Used for SVG stroke-dasharray and stroke-dashoffset progress updates.
 */
export const HUD_VELOCITY_ARC_LENGTH = Math.PI * HUD_VELOCITY_ARC_RADIUS;

/**
 * SVG path definition for the upper semicircle velocity arc dial
 */
export const HUD_VELOCITY_ARC_PATH = 'M 12 52 A 38 38 0 0 1 88 52';

/**
 * Angles in degrees for radial tick marks placed along the velocity semicircle arc
 */
export const HUD_VELOCITY_ARC_TICK_ANGLES = [180, 150, 120, 90, 60, 30, 0] as const;

/**
 * Inner radius for velocity arc dial radial tick marks in SVG viewBox units
 */
export const HUD_VELOCITY_ARC_TICK_INNER_RADIUS = 31;

/**
 * Outer radius for velocity arc dial radial tick marks in SVG viewBox units
 */
export const HUD_VELOCITY_ARC_TICK_OUTER_RADIUS = 35;

/**
 * Highest level selectable through the debug HUD level input
 * Constraints: must be an integer of at least 1.
 */
export const HUD_DEBUG_LEVEL_MAX = 15;

/**
 * Minimum interval between HUD numeric readout and gauge DOM updates
 * Unit: milliseconds (~15 Hz). Keeps browser layout/paint work low while remaining responsive.
 */
export const HUD_TELEMETRY_UPDATE_INTERVAL_MS = 66;

/**
 * Minimum interval between #debug HUD innerHTML updates
 * Unit: milliseconds. Constraints: must be positive.
 */
export const HUD_DEBUG_UPDATE_INTERVAL_MS = 100;

/**
 * Distance from the top cockpit bar bounds where proximity translucency fading begins
 * Unit: pixels. Constraints: must be positive.
 */
export const HUD_COCKPIT_PROXIMITY_FADE_DISTANCE_PX = 120;

/**
 * Minimum opacity of the top cockpit bar when the Spaceship touches or overlaps it
 * Constraints: must be between 0 and 1.
 */
export const HUD_COCKPIT_PROXIMITY_MIN_OPACITY = 0.25;
