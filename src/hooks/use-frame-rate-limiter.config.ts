/**
 * Timing jitter tolerance in milliseconds for the frame rate limiter
 * Prevents minor requestAnimationFrame drift on a 60 Hz display from missing a VSync and dropping to 30 FPS.
 */
export const FRAME_RATE_LIMITER_JITTER_TOLERANCE_MS = 1.5;
