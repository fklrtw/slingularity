/**
 * World Z coordinate for the Demo watermark plane
 * Placed between the solar system (z = 0) and the background star sphere (z <= -1800).
 */
export const DEMO_WATERMARK_Z_DEPTH = -150;

/**
 * Target fraction of the visible viewport width occupied by the Demo watermark
 */
export const DEMO_WATERMARK_SCREEN_WIDTH_RATIO = 0.25;

/**
 * Subtle counterclockwise slant angle applied around the Z axis in radians
 */
export const DEMO_WATERMARK_SLANT_RADIANS = 0.16;

/**
 * Opacity of the background Demo watermark text
 */
export const DEMO_WATERMARK_OPACITY = 0.18;

/**
 * Approximate rendered width of the word "DEMO" at fontSize = 1 in Tiny5 monospace
 */
export const DEMO_WATERMARK_BASE_TEXT_WIDTH = 2.4;

/**
 * Render order keeping the watermark in front of background stars and behind the solar system
 */
export const DEMO_WATERMARK_RENDER_ORDER = -5;
