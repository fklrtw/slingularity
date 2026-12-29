/**
 * Exponential moving average smoothing factor applied to debug CPU and frame time readouts
 * Balances responsiveness with readability at the ~10 Hz debug HUD update rate.
 */
export const RENDER_STATS_TIMING_SMOOTHING_ALPHA = 0.15;

/**
 * Maximum frame interval in milliseconds accepted into smoothed frame time tracking
 * Rejects multi-second stalls caused by tab backgrounding or debugger pauses.
 */
export const RENDER_STATS_MAX_VALID_FRAME_TIME_MS = 1000;

/**
 * Rolling window duration in milliseconds used to track the worst single frame interval
 */
export const RENDER_STATS_MAX_FRAME_WINDOW_MS = 1000;
