/**
 * Timing jitter tolerance in milliseconds for the frame rate limiter
 * Prevents minor requestAnimationFrame drift on a 60 Hz display from missing a VSync and dropping to 30 FPS.
 */
export const FRAME_RATE_LIMITER_JITTER_TOLERANCE_MS = 1.5;

/**
 * Reduced rendering frame rate used while an idle overlay or settled end screen is visible
 * Cuts GPU heat and battery drain on Start, Finish, settled Game Over, and open menu overlays.
 */
export const FRAME_RATE_LIMITER_IDLE_OVERLAY_FPS = 15;
