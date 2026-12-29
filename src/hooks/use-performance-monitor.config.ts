/**
 * Default target frames per second assumed before native refresh rate probing completes
 */
export const PERFORMANCE_MONITOR_DEFAULT_TARGET_FPS = 60;

/**
 * Fraction of the target frame rate below which a window is classified as slow
 * Yields 45 FPS at 60 Hz, 90 FPS at 120 Hz, and 22.5 FPS at 30 Hz.
 */
export const PERFORMANCE_MONITOR_ACCEPTABLE_FPS_RATIO = 0.75;

/**
 * Approximate wall-clock duration in seconds of each tumbling evaluation window
 */
export const PERFORMANCE_MONITOR_WINDOW_DURATION_SECONDS = 1;

/**
 * Minimum number of frame delta samples collected per evaluation window
 */
export const PERFORMANCE_MONITOR_MIN_FRAME_SAMPLE_COUNT = 30;

/**
 * Standard display refresh rates in hertz used when snapping probed requestAnimationFrame rates
 */
export const PERFORMANCE_MONITOR_STANDARD_REFRESH_RATES = [60, 90, 120, 144, 165, 240] as const;

/**
 * Number of requestAnimationFrame intervals sampled on mount to estimate the native display refresh rate
 */
export const PERFORMANCE_MONITOR_NATIVE_PROBE_SAMPLE_COUNT = 20;

/**
 * Per-frame delta cap in milliseconds to reject isolated garbage-collection or shader spikes
 */
export const PERFORMANCE_MONITOR_MAX_FRAME_DELTA_MS = 100;

/**
 * Minimum fraction of frames in a window that must exceed the frame budget to classify the window as slow
 */
export const PERFORMANCE_MONITOR_SLOW_FRAME_RATIO_THRESHOLD = 0.6;

/**
 * Number of consecutive slow evaluation windows required before stepping down one graphics setting
 */
export const PERFORMANCE_MONITOR_CONSECUTIVE_SLOW_WINDOWS_REQUIRED = 3;

/**
 * Post-downgrade cooldown in milliseconds so shader recompilation and resolution changes settle before re-measuring
 */
export const PERFORMANCE_MONITOR_DOWNGRADE_COOLDOWN_MS = 3000;
