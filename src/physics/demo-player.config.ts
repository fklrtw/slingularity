/**
 * Configuration and types for the predictive Demo Player autopilot.
 * Made with the help of Gemini.
 */
import type { DifficultyPreset } from '../difficulty.config';
import { SOLAR_SYSTEM_FIXED_PHYSICS_STEP } from '../entities/solar-system.config';

/**
 * Planet skipping strategy used when evaluating candidate release windows
 */
export type DemoSkipStrategy = 'off' | 'opportunistic' | 'aggressive';

/**
 * Flight style controlling whether the Demo Player favors direct efficiency or visual tricks
 */
export type DemoFlightStyle = 'direct' | 'stylish';

/**
 * User-configurable behavior options for the Demo Player autopilot
 */
export interface DemoPlayerSettings {
  /** whether the Demo Player currently pilots the Spaceship */
  enabled: boolean;
  /** strategy controlling whether the Demo Player skips planets */
  skipStrategy: DemoSkipStrategy;
  /** flight style preference ('direct' for stability, 'stylish' for physically real tricks) */
  flightStyle: DemoFlightStyle;
  /** whether the Demo Player prefers releasing within the first orbit */
  avoidFullOrbits: boolean;
  /** whether the Demo Player may slingshot off Comets to reach the portal */
  useComets: boolean;
  /** whether the Demo Player automatically advances levels or restarts after game over */
  autoAdvance: boolean;
  /** whether to render the 3D planned trajectory and release-point overlay */
  showTrajectory: boolean;
}

/**
 * Default settings for the Demo Player autopilot
 */
export const DEMO_PLAYER_DEFAULT_SETTINGS: DemoPlayerSettings = {
  enabled: false,
  skipStrategy: 'opportunistic',
  flightStyle: 'stylish',
  avoidFullOrbits: true,
  useComets: true,
  autoAdvance: true,
  showTrajectory: true,
};

/**
 * Physics-time step used when precomputing the solar system timeline
 * Matches the live fixed physics tick so fine and beam rollouts hit exact integer slots.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_TIMELINE_STEP = SOLAR_SYSTEM_FIXED_PHYSICS_STEP;

/**
 * Maximum number of steps stored in the precomputed solar system timeline
 * Covers 9.0 physics-time units at 1/600s so full-level beam-search chains fit in a single timeline.
 */
export const DEMO_PLAYER_TIMELINE_MAX_STEPS = 5400;

/**
 * Safety margin before a predicted Comet impact on the orbited planet by which the release must happen
 * Covers planning latency, tick quantization, and the annihilation boost lead time.
 * Unit: physics seconds. Constraints: must be non-negative.
 */
export const DEMO_PLAYER_COMET_IMPACT_MARGIN = 0.06;

/**
 * Tighter fallback safety margin before a predicted Comet impact on the orbited planet
 * Used only when zero valid routes exist before DEMO_PLAYER_COMET_IMPACT_MARGIN.
 * Unit: physics seconds. Constraints: must be non-negative and less than DEMO_PLAYER_COMET_IMPACT_MARGIN.
 */
export const DEMO_PLAYER_COMET_IMPACT_EMERGENCY_MARGIN = 0.015;

/**
 * Longest free-flight duration allowed for a natural-exit hold slingshot while any alternative root exists
 * Raised now that fixed-timestep lockstep eliminates frame-rate drift on outer-planet hops.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_HOLD_MAX_FLIGHT_TIME = 0.85;

/**
 * Longest root hop duration included in beam search when shorter roots exist
 * Raised from 0.55s now that fixed-timestep lockstep eliminates frame-rate drift.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_BEAM_MAX_ROOT_FLIGHT_TIME = 1.1;

/**
 * Orbit wait plus flight duration of a root hop that is free of any elapsed-time penalty
 * Unit: physics seconds. Constraints: must be non-negative.
 */
export const DEMO_PLAYER_ELAPSED_TIME_FREE = 0.3;

/**
 * Beam-search ranking penalty per physics second of root hop time beyond the free allowance
 * Waiting and coasting let the Sun grow, which shrinks the budget of every later hop.
 * Unit: score points per physics second. Constraints: must be non-negative.
 */
export const DEMO_PLAYER_ELAPSED_TIME_PENALTY_PER_SECOND = 6000;

/**
 * Maximum number of times a plan is recomputed because its release tick had already passed on arrival
 * Constraints: must be a non-negative integer.
 */
export const DEMO_PLAYER_MAX_LATE_REPLANS = 2;

/**
 * Preferred minimum release delay for plans computed asynchronously in the Web Worker
 * Gives the worker ~5 fixed physics ticks of headroom so planned release ticks do not expire
 * before the worker response arrives on the main thread.
 * Unit: physics seconds. Constraints: must be non-negative.
 */
export const DEMO_PLAYER_WORKER_MIN_RELEASE_DELAY = 0.008;

/**
 * Coarse simulation step used during the initial candidate sweep
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_COARSE_SIM_STEP = 0.0033;

/**
 * Maximum orbit state count evaluated directly at fine step without a separate coarse pass
 * Short outer-planet flybys run fast enough to skip coarse Euler drift entirely.
 */
export const DEMO_PLAYER_DIRECT_FINE_ORBIT_THRESHOLD = 60;

/**
 * Default fine simulation step matching the shared fixed physics tick
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_FINE_SIM_STEP = SOLAR_SYSTEM_FIXED_PHYSICS_STEP;

/**
 * Minimum clamp bound for measured live physics step passed to the planner
 * Unit: physics seconds.
 */
export const DEMO_PLAYER_FINE_SIM_STEP_MIN = 0.001;

/**
 * Maximum clamp bound for measured live physics step passed to the planner
 * Unit: physics seconds.
 */
export const DEMO_PLAYER_FINE_SIM_STEP_MAX = 0.0033;

/**
 * Number of evenly spaced coarse candidate release points evaluated along the orbit
 */
export const DEMO_PLAYER_ORBIT_COARSE_SAMPLES = 36;

/**
 * Number of fine refinement samples evaluated around the winning coarse release delay
 */
export const DEMO_PLAYER_ORBIT_FINE_SAMPLES = 10;

/**
 * Angular spacing between coarse candidate release samples along the orbit
 * Keeps sampling dense enough (~2.6 degrees) to never step over a narrow portal window.
 * Unit: radians.
 */
export const DEMO_PLAYER_COARSE_ANGLE_STEP = 0.045;

/**
 * Maximum number of distinct coarse candidate peaks refined at full fine resolution
 */
export const DEMO_PLAYER_COARSE_PEAK_COUNT = 5;

/**
 * Maximum cumulative orbit angle scanned when avoiding full orbits
 * Covers a full 360-degree revolution plus wrap margin so no target angle is blind.
 * Unit: radians.
 */
export const DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_SINGLE = Math.PI * 2.15;

/**
 * Maximum cumulative orbit angle scanned when full orbits are allowed
 * Unit: radians.
 */
export const DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_MULTI = Math.PI * 4.2;

/**
 * Maximum free-flight rollout duration simulated per candidate release
 * Shared between coarse and fine passes so both inspect the same flight horizon.
 * Unit: physics seconds.
 */
export const DEMO_PLAYER_FLIGHT_MAX_TIME = 1.9;

/**
 * Remaining physics time before planned release at which a live fine refinement runs
 * Eliminates accumulated frame-rate drift right before launching.
 * Unit: physics seconds.
 */
export const DEMO_PLAYER_PRERELEASE_REFINE_WINDOW = 0.06;

/**
 * Duration simulated inside a target planet Atmosphere to verify entry safety
 * Replaces fixed step counts so fast Hard-mode core dives are caught before release.
 * Unit: physics seconds.
 */
export const DEMO_PLAYER_CAPTURE_VERIFY_TIME = 0.22;

/**
 * Number of trailing orbit states trimmed when the orbit scan ends in a collision
 * Prevents scheduling a release one frame before core or sun impact.
 */
export const DEMO_PLAYER_ORBIT_CRASH_MARGIN_STEPS = 3;

/**
 * Maximum steps allowed inside a Comet Atmosphere when evaluating a Comet slingshot
 */
export const DEMO_PLAYER_COMET_SLINGSHOT_MAX_STEPS = 70;

/**
 * Extra distance margin around the target portal center used by the planner
 * Tighter than the live capture margin so the Spaceship aims cleanly through the portal.
 * Unit: game units.
 */
export const DEMO_PLAYER_PORTAL_HIT_MARGIN = 1.0;

/**
 * Maximum number of vertices allocated for the 3D planned trajectory overlay
 */
export const DEMO_PLAYER_TRAJECTORY_MAX_POINTS = 320;

/**
 * Upper bound of the curvature tolerance searched when simplifying the planned trajectory
 * Any path fits the overlay budget at this tolerance.
 * Unit: world units. Constraints: must be positive.
 */
export const DEMO_PLAYER_TRAJECTORY_MAX_TOLERANCE = 400;

/**
 * Delay before automatically advancing to the next level after victory in demo mode
 * Unit: milliseconds.
 */
export const DEMO_PLAYER_AUTO_ADVANCE_DELAY_MS = 2200;

/**
 * Delay before automatically restarting after game over in demo mode
 * Unit: milliseconds.
 */
export const DEMO_PLAYER_AUTO_RESTART_DELAY_MS = 2500;

/**
 * Idle duration on the Start Screen before automatically starting Demo Player
 * Unit: milliseconds.
 */
export const DEMO_PLAYER_IDLE_START_DELAY_MS = 60000;

/**
 * Difficulty preset applied automatically when the Demo Player starts after the Start Screen idle timeout
 */
export const DEMO_PLAYER_IDLE_AUTO_START_DIFFICULTY: DifficultyPreset = 'hard';

/**
 * Maximum number of planets skipped in a single jump when skipStrategy is 'opportunistic'
 */
export const DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS = 1;

/**
 * Normalized device coordinate margin used to test whether a body is visible on screen
 * Unit: NDC ratio (0 to 1).
 */
export const DEMO_PLAYER_VIEWPORT_NDC_MARGIN = 0.98;

/**
 * Minimum contiguous valid fine steps required for any skipped planet or early portal shot
 * Guarantees at least one valid neighboring step on each side of the chosen center release.
 */
export const DEMO_PLAYER_SKIP_MIN_WINDOW_WIDTH = 3;

/**
 * Coarse simulation step used when checking 2-hop onward reachability on Normal and Hard modes
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_ONWARD_CHECK_STEP = 0.004;

/**
 * Maximum number of evenly spaced flyby points sampled for 2-hop onward reachability checks
 */
export const DEMO_PLAYER_ONWARD_SAMPLE_COUNT = 4;

/**
 * Maximum free-flight duration simulated per 2-hop onward reachability check
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_ONWARD_MAX_TIME = 1.2;

/**
 * Fine verification step inside the 2nd-hop planet Atmosphere
 * Keeps per-step travel <= 2 units so fast Hard-mode passes cannot tunnel through a 5.5-unit core.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_THIRD_HOP_VERIFY_STEP = 0.002;

/**
 * Duration simulated inside the 2nd-hop planet Atmosphere before checking 3rd-hop reachability
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_THIRD_HOP_VERIFY_TIME = 0.14;

/**
 * Maximum number of evenly spaced 2nd-hop flyby points sampled for 3rd-hop reachability checks
 */
export const DEMO_PLAYER_THIRD_HOP_SAMPLE_COUNT = 3;

/**
 * Duration simulated inside a target planet Atmosphere to record flyby states for beam search
 * Longer than DEMO_PLAYER_CAPTURE_VERIFY_TIME so outer-planet release windows remain visible.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_BEAM_FLYBY_VERIFY_TIME = 0.36;

/**
 * Number of surviving chains retained at each depth during full-level beam search
 */
export const DEMO_PLAYER_BEAM_WIDTH = 8;

/**
 * Maximum number of flyby release branches expanded per beam node
 */
export const DEMO_PLAYER_BEAM_BRANCHES_PER_NODE = 6;

/**
 * Free-flight integration step used inside full-level beam-search rollouts
 * Matches the live fixed physics step to prevent coarse Euler portal false positives.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_BEAM_SIM_STEP = SOLAR_SYSTEM_FIXED_PHYSICS_STEP;

/**
 * Atmosphere flyby integration step used inside full-level beam-search capture checks
 * Matches the live fixed physics step so fast Hard-mode passes cannot tunnel through a planet core.
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_BEAM_ORBIT_STEP = SOLAR_SYSTEM_FIXED_PHYSICS_STEP;

/**
 * Stricter fraction of PORTALS_PORTAL_SIZE required inside beam-search hops
 * Prevents the beam search from committing to a grazing portal clip that misses at fine resolution.
 * Unit: ratio. Constraints: range (0, 1].
 */
export const DEMO_PLAYER_BEAM_PORTAL_HIT_FACTOR = 0.75;

/**
 * Maximum free-flight duration simulated per beam-search hop
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_BEAM_FLIGHT_MAX_TIME = 1.4;

/**
 * Minimum desirable Atmosphere dwell time before applying the shallow outer-edge graze penalty
 * Unit: physics seconds. Constraints: must be positive.
 */
export const DEMO_PLAYER_BEAM_MIN_DWELL_TIME = 0.022;

/**
 * Minimum dwell time inside a future planet Atmosphere before beam-search branches may release
 * Reserves headroom for async Web Worker planning latency so the planner never commits to an
 * onward release tick that would already expire before the worker responds.
 * Unit: physics seconds. Constraints: must be non-negative.
 */
export const DEMO_PLAYER_BEAM_MIN_RELEASE_LEAD_TIME = 0.012;

/**
 * Hard cap on total beam-search hop expansions per planning call
 * Keeps Web Worker latency bounded even on deep multi-planet levels.
 */
export const DEMO_PLAYER_BEAM_MAX_EXPANSIONS = 600;
