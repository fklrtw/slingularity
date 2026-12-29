/**
 * Predictive rollout trajectory planner for the Demo Player autopilot.
 * Made with the help of Gemini.
 */
import { Vector3 } from 'three';
import { APP_SUN_POS } from '../app.config';
import { DIFFICULTY_SUN_GROWTH, type DifficultyParameters } from '../difficulty.config';
import type { CelestialBodyData } from '../entities/planet';
import { PORTALS_PORTAL_DIST_OFFSET, PORTALS_PORTAL_SIZE } from '../entities/portal.config';
import { SOLAR_SYSTEM_PLANET_OMEGA } from '../entities/solar-system.config';
import {
  DEMO_PLAYER_BEAM_BRANCHES_PER_NODE,
  DEMO_PLAYER_BEAM_FLIGHT_MAX_TIME,
  DEMO_PLAYER_BEAM_FLYBY_VERIFY_TIME,
  DEMO_PLAYER_BEAM_MAX_EXPANSIONS,
  DEMO_PLAYER_BEAM_MAX_ROOT_FLIGHT_TIME,
  DEMO_PLAYER_BEAM_MIN_DWELL_TIME,
  DEMO_PLAYER_BEAM_MIN_RELEASE_LEAD_TIME,
  DEMO_PLAYER_BEAM_ORBIT_STEP,
  DEMO_PLAYER_BEAM_PORTAL_HIT_FACTOR,
  DEMO_PLAYER_BEAM_SIM_STEP,
  DEMO_PLAYER_BEAM_WIDTH,
  DEMO_PLAYER_CAPTURE_VERIFY_TIME,
  DEMO_PLAYER_COARSE_ANGLE_STEP,
  DEMO_PLAYER_COARSE_PEAK_COUNT,
  DEMO_PLAYER_COARSE_SIM_STEP,
  DEMO_PLAYER_COMET_IMPACT_EMERGENCY_MARGIN,
  DEMO_PLAYER_COMET_IMPACT_MARGIN,
  DEMO_PLAYER_COMET_SLINGSHOT_MAX_STEPS,
  DEMO_PLAYER_DIRECT_FINE_ORBIT_THRESHOLD,
  DEMO_PLAYER_ELAPSED_TIME_FREE,
  DEMO_PLAYER_ELAPSED_TIME_PENALTY_PER_SECOND,
  DEMO_PLAYER_FINE_SIM_STEP,
  DEMO_PLAYER_FINE_SIM_STEP_MAX,
  DEMO_PLAYER_FINE_SIM_STEP_MIN,
  DEMO_PLAYER_FLIGHT_MAX_TIME,
  DEMO_PLAYER_HOLD_MAX_FLIGHT_TIME,
  DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS,
  DEMO_PLAYER_ORBIT_CRASH_MARGIN_STEPS,
  DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_MULTI,
  DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_SINGLE,
  DEMO_PLAYER_PORTAL_HIT_MARGIN,
  DEMO_PLAYER_SKIP_MIN_WINDOW_WIDTH,
  DEMO_PLAYER_TIMELINE_MAX_STEPS,
  DEMO_PLAYER_TIMELINE_STEP,
  DEMO_PLAYER_TRAJECTORY_MAX_POINTS,
  DEMO_PLAYER_TRAJECTORY_MAX_TOLERANCE,
  type DemoPlayerSettings,
} from './demo-player.config';
import type { DemoPlanDiagnostics } from './demo-player-debug';
import { calculatePlanetNextState, getPlanetOrbitState } from './solar-system-physics';
import {
  applyAnnihilationBoost,
  calculateNextState,
  checkOrbitCapture,
  convertVelocityToPlanetFrame,
} from './spaceship-physics';

/**
 * Computed release plan shared between the Demo Player hook and the 3D trajectory overlay
 */
export interface DemoPlayerPlan {
  /** whether a plan is currently active and waiting for release or transit */
  active: boolean;
  /** whether the planned annihilation boost has already been fired */
  hasReleased: boolean;
  /** whether the live pre-release fine refinement has already been performed */
  hasRefined: boolean;
  /** when true, the Demo Player holds annihilation to ride a natural hyperbolic slingshot */
  holdRelease: boolean;
  /** index of the planet being orbited when the plan was created */
  sourcePlanetIndex: number;
  /** physics-time delay from plan creation until annihilation fires */
  releaseDelay: number;
  /** exact integer fixed-physics tick offset from the snapshot tick until release */
  releaseTickOffset: number;
  /** accumulated physics-time since the plan was created */
  elapsedPhysicsTime: number;
  /** type of destination targeted by this plan */
  targetType: 'planet' | 'portal' | 'fallback';
  /** index of the targeted planet when targetType is 'planet' */
  targetPlanetIndex: number | null;
  /** number of planets skipped by this planned jump */
  skippedPlanetCount: number;
  /** whether the planned trajectory slingshots off a Comet to reach the portal */
  usedCometSlingshot: boolean;
  /** whether the full-level beam search confirmed a complete chain to the target portal */
  chainReachesPortal: boolean;
  /** maximum number of hops confirmed in the planned chain */
  chainDepth: number;
  /** label identifying the highest-scoring visual trick along the planned chain */
  styleTag: string;
  /** world X coordinate of the planned release point */
  releasePositionX: number;
  /** world Y coordinate of the planned release point */
  releasePositionY: number;
  /** world X velocity component predicted at the planned release instant */
  releaseVelocityX: number;
  /** world Y velocity component predicted at the planned release instant */
  releaseVelocityY: number;
  /** world X coordinate of the predicted target point */
  targetPositionX: number;
  /** world Y coordinate of the predicted target point */
  targetPositionY: number;
  /** pre-allocated flat XYZ vertex buffer for the planned trajectory line */
  trajectoryPoints: Float32Array;
  /** number of valid XYZ vertices stored in trajectoryPoints */
  trajectoryPointCount: number;
  /** optional `#debug`-only diagnostic breakdown populated when collectDiagnostics is true */
  lastDiagnostics?: DemoPlanDiagnostics;
}

/**
 * Inputs required to compute a predictive release plan for the Demo Player
 */
export interface DemoPlayerPlanParams {
  /** live world position of the Spaceship */
  spaceshipPosition: Vector3;
  /** live world velocity of the Spaceship */
  spaceshipVelocity: Vector3;
  /** live orbital angle relative to the active planet */
  orbitAngle: number | null;
  /** live orbital direction (+1 counter-clockwise, -1 clockwise) */
  orbitDirection: number;
  /** live speed captured inside the active Atmosphere */
  capturedSpeed: number | null;
  /** live radial distance inside the active Atmosphere */
  currentOrbitRadius: number | null;
  /** entry speed recorded on Atmospheric capture */
  entrySpeed: number | null;
  /** entry radius recorded on Atmospheric capture */
  entryRadius: number | null;
  /** index of the planet currently being orbited */
  sourcePlanetIndex: number;
  /** total number of planets (excluding Sun and Comets) in the level */
  totalPlanets: number;
  /** live celestial body array (read-only; never mutated by the planner) */
  planets: CelestialBodyData[];
  /** set of currently annihilated planet indices */
  annihilatedPlanets: Set<number>;
  /** live sun radius */
  sunRadius: number;
  /** live sun mass including swallowed planets and Comets */
  sunMass?: number;
  /** live sun growth rate */
  sunGrowthRate: number;
  /** measured live physics step used for fine orbit/flight integration */
  fineSimulationStep?: number;
  /** optional lookahead time cap in physics seconds for short pre-release refinement */
  maxLookaheadTime?: number;
  /** optional preferred minimum release delay to reserve headroom for async Web Worker latency */
  minReleaseDelay?: number;
  /** active level number */
  level: number;
  /** active difficulty physics parameters */
  difficulty: DifficultyParameters;
  /** active Demo Player configuration options */
  demoSettings: DemoPlayerSettings;
  /** optional set of planet indices currently visible in the camera viewport */
  visiblePlanetIndices?: Set<number>;
  /** optional flag indicating whether the target portal is currently visible in the viewport */
  isPortalVisible?: boolean;
  /** when true, populates outPlan.lastDiagnostics with candidate and window metadata */
  collectDiagnostics?: boolean;
  /** optional existing plan object to reuse without allocating a new buffer */
  outPlan?: DemoPlayerPlan;
}

/**
 * Precomputed snapshot of all celestial bodies and the target portal across future steps
 */
interface SolarSystemTimeline {
  bodyCount: number;
  stepCount: number;
  positionsX: Float64Array;
  positionsY: Float64Array;
  velocitiesX: Float64Array;
  velocitiesY: Float64Array;
  dormantFlags: Uint8Array;
  sunRadii: Float64Array;
  sunMasses: Float64Array;
  portalPositionsX: Float64Array;
  portalPositionsY: Float64Array;
  portalDistances: Float64Array;
  /**
   * Earliest physics time (from timeline start) at which a Comet annihilates each body, or
   * Infinity when no impact is predicted within the timeline horizon
   */
  cometImpactTimes: Float64Array;
}

/**
 * Snapshot of a candidate release state recorded along the predicted orbit
 */
interface OrbitReleaseCandidate {
  timelineStep: number;
  releaseDelay: number;
  sweptOrbitAngle: number;
  positionX: number;
  positionY: number;
  velocityX: number;
  velocityY: number;
}

/**
 * Outcome of simulating a candidate release through free flight
 */
interface RolloutEvaluation {
  targetType: 'planet' | 'portal' | 'fallback';
  targetPlanetIndex: number | null;
  skippedPlanetCount: number;
  usedCometSlingshot: boolean;
  score: number;
  flightSteps: number;
  flightDuration: number;
  closestApproachDistance: number;
  entryClearanceRatio: number;
  releasePositionX: number;
  releasePositionY: number;
  targetPositionX: number;
  targetPositionY: number;
  crashed: boolean;
  validRoute: boolean;
  isEmergencyRescue: boolean;
  styleScore: number;
  styleTag: string;
  captureDwellTime: number;
  capturePhysicsTime: number;
  captureOrbitDirection: number;
  captureSweptOrbitAngle: number;
  captureExitedNaturally: boolean;
  captureFlybyStates: FlybySampleState[] | null;
}

// reusable scratchpad vectors for planning (never mutated across nested calls)
const _workPosition = new Vector3();
const _workVelocity = new Vector3();
const _portalAnchorPosition = new Vector3();
const _portalAnchorVelocity = new Vector3();
const _portalOutwardDirection = new Vector3();
const _verifyPosition = new Vector3();
const _verifyVelocity = new Vector3();
const _beamPosition = new Vector3();
const _beamVelocity = new Vector3();
const _rolloutAnnihilatedSet = new Set<number>();
const _beamAnnihilatedSet = new Set<number>();
// pre-allocated scratchpad buffer for full fine-pass trajectory before downsampling
const _rawTrajectoryBuffer = new Float32Array(
  (Math.ceil(DEMO_PLAYER_FLIGHT_MAX_TIME / DEMO_PLAYER_FINE_SIM_STEP_MIN) + 2) * 3,
);
// pre-allocated scratch buffers for curvature-based trajectory simplification
const _simplifyKeepFlags = new Uint8Array(_rawTrajectoryBuffer.length / 3);
const _simplifyStack = new Int32Array((_rawTrajectoryBuffer.length / 3) * 2 + 4);

/**
 * Creates an empty pre-allocated DemoPlayerPlan object
 */
export function createEmptyDemoPlayerPlan(): DemoPlayerPlan {
  return {
    active: false,
    hasReleased: false,
    hasRefined: false,
    holdRelease: false,
    sourcePlanetIndex: -1,
    releaseDelay: 0,
    releaseTickOffset: 0,
    elapsedPhysicsTime: 0,
    targetType: 'fallback',
    targetPlanetIndex: null,
    skippedPlanetCount: 0,
    usedCometSlingshot: false,
    chainReachesPortal: false,
    chainDepth: 0,
    styleTag: 'direct',
    releasePositionX: 0,
    releasePositionY: 0,
    releaseVelocityX: 0,
    releaseVelocityY: 0,
    targetPositionX: 0,
    targetPositionY: 0,
    trajectoryPoints: new Float32Array(DEMO_PLAYER_TRAJECTORY_MAX_POINTS * 3),
    trajectoryPointCount: 0,
    lastDiagnostics: undefined,
  };
}

/**
 * Clones a celestial body into an isolated physics-only snapshot for planning
 * @param body - live celestial body to snapshot
 */
function cloneBodyForPlanning(body: CelestialBodyData): CelestialBodyData {
  return {
    ...body,
    position: body.position.clone(),
    velocity: body.velocity.clone(),
  };
}

/**
 * Linearly interpolates celestial body positions, velocities, and sun radius at any physics time
 *
 * Uses O(1) lookups into the precomputed timeline with zero allocations so fine rollouts
 * evaluate multi-body gravity smoothly between timeline ticks.
 * @param timeline - precomputed solar system timeline
 * @param bodyClones - cloned celestial body array mutated in place
 * @param physicsTime - elapsed physics seconds from timeline start
 */
function applyInterpolatedTimelineStep(
  timeline: SolarSystemTimeline,
  bodyClones: CelestialBodyData[],
  physicsTime: number,
): { sunRadius: number; portalPositionX: number; portalPositionY: number; portalDistance: number } {
  const maxStepIndex = timeline.stepCount - 1;
  const continuousIndex = Math.max(
    0,
    Math.min(maxStepIndex, physicsTime / DEMO_PLAYER_TIMELINE_STEP),
  );
  const roundedStepIndex = Math.round(continuousIndex);
  // use direct lookup on exact fixed-timestep ticks to avoid linear interpolation drift
  if (Math.abs(continuousIndex - roundedStepIndex) < 1e-6) {
    const exactRowOffset = roundedStepIndex * timeline.bodyCount;
    const sunRadius = timeline.sunRadii[roundedStepIndex];
    const sunMass = timeline.sunMasses[roundedStepIndex];

    for (let bodyIndex = 0; bodyIndex < timeline.bodyCount; bodyIndex++) {
      const exactFlatIndex = exactRowOffset + bodyIndex;
      const body = bodyClones[bodyIndex];
      body.position.set(
        timeline.positionsX[exactFlatIndex],
        timeline.positionsY[exactFlatIndex],
        0,
      );
      body.velocity.set(
        timeline.velocitiesX[exactFlatIndex],
        timeline.velocitiesY[exactFlatIndex],
        0,
      );
      body.isDormant = timeline.dormantFlags[exactFlatIndex] === 1;
      if (body.isSun) {
        body.radius = sunRadius;
        body.atmosphereRadius = sunRadius;
        body.crashRadius = sunRadius;
        body.mass = sunMass;
      }
    }

    return {
      sunRadius,
      portalPositionX: timeline.portalPositionsX[roundedStepIndex],
      portalPositionY: timeline.portalPositionsY[roundedStepIndex],
      portalDistance: timeline.portalDistances[roundedStepIndex],
    };
  }

  const lowerStepIndex = Math.floor(continuousIndex);
  const upperStepIndex = Math.min(maxStepIndex, lowerStepIndex + 1);
  const blendFactor = continuousIndex - lowerStepIndex;
  const inverseBlendFactor = 1 - blendFactor;

  const lowerRowOffset = lowerStepIndex * timeline.bodyCount;
  const upperRowOffset = upperStepIndex * timeline.bodyCount;
  const nearestStepIndex = blendFactor < 0.5 ? lowerStepIndex : upperStepIndex;
  const nearestRowOffset = nearestStepIndex * timeline.bodyCount;

  const sunRadius =
    timeline.sunRadii[lowerStepIndex] * inverseBlendFactor +
    timeline.sunRadii[upperStepIndex] * blendFactor;
  const sunMass =
    timeline.sunMasses[lowerStepIndex] * inverseBlendFactor +
    timeline.sunMasses[upperStepIndex] * blendFactor;

  for (let bodyIndex = 0; bodyIndex < timeline.bodyCount; bodyIndex++) {
    const lowerFlatIndex = lowerRowOffset + bodyIndex;
    const upperFlatIndex = upperRowOffset + bodyIndex;
    const body = bodyClones[bodyIndex];
    body.position.set(
      timeline.positionsX[lowerFlatIndex] * inverseBlendFactor +
        timeline.positionsX[upperFlatIndex] * blendFactor,
      timeline.positionsY[lowerFlatIndex] * inverseBlendFactor +
        timeline.positionsY[upperFlatIndex] * blendFactor,
      0,
    );
    body.velocity.set(
      timeline.velocitiesX[lowerFlatIndex] * inverseBlendFactor +
        timeline.velocitiesX[upperFlatIndex] * blendFactor,
      timeline.velocitiesY[lowerFlatIndex] * inverseBlendFactor +
        timeline.velocitiesY[upperFlatIndex] * blendFactor,
      0,
    );
    body.isDormant = timeline.dormantFlags[nearestRowOffset + bodyIndex] === 1;
    if (body.isSun) {
      body.radius = sunRadius;
      body.atmosphereRadius = sunRadius;
      body.crashRadius = sunRadius;
      body.mass = sunMass;
    }
  }

  return {
    sunRadius,
    portalPositionX:
      timeline.portalPositionsX[lowerStepIndex] * inverseBlendFactor +
      timeline.portalPositionsX[upperStepIndex] * blendFactor,
    portalPositionY:
      timeline.portalPositionsY[lowerStepIndex] * inverseBlendFactor +
      timeline.portalPositionsY[upperStepIndex] * blendFactor,
    portalDistance:
      timeline.portalDistances[lowerStepIndex] * inverseBlendFactor +
      timeline.portalDistances[upperStepIndex] * blendFactor,
  };
}

/**
 * Marks the vertices that a Ramer-Douglas-Peucker simplification keeps for a given tolerance
 *
 * Uses an explicit stack to avoid recursion and writes into the shared scratch flag buffer.
 * @param rawBuffer - source flat XYZ buffer containing rawPointCount vertices
 * @param rawPointCount - number of valid vertices in rawBuffer
 * @param tolerance - maximum allowed perpendicular distance between the path and its simplification
 * @returns the number of kept vertices
 */
function markSimplifiedTrajectoryVertices(
  rawBuffer: Float32Array,
  rawPointCount: number,
  tolerance: number,
): number {
  _simplifyKeepFlags.fill(0, 0, rawPointCount);
  _simplifyKeepFlags[0] = 1;
  _simplifyKeepFlags[rawPointCount - 1] = 1;
  let keptCount = 2;
  let stackSize = 0;
  _simplifyStack[stackSize++] = 0;
  _simplifyStack[stackSize++] = rawPointCount - 1;

  while (stackSize > 0) {
    const segmentEnd = _simplifyStack[--stackSize];
    const segmentStart = _simplifyStack[--stackSize];
    if (segmentEnd - segmentStart < 2) {
      continue;
    }

    const startX = rawBuffer[segmentStart * 3];
    const startY = rawBuffer[segmentStart * 3 + 1];
    const chordX = rawBuffer[segmentEnd * 3] - startX;
    const chordY = rawBuffer[segmentEnd * 3 + 1] - startY;
    const chordLength = Math.hypot(chordX, chordY);

    // find the vertex that deviates the most from the chord
    let maxDeviation = -1;
    let maxIndex = -1;
    for (let vertexIndex = segmentStart + 1; vertexIndex < segmentEnd; vertexIndex++) {
      const offsetX = rawBuffer[vertexIndex * 3] - startX;
      const offsetY = rawBuffer[vertexIndex * 3 + 1] - startY;
      // degenerate chords (closed loops) fall back to the plain distance from the start point
      const deviation =
        chordLength > 1e-6
          ? Math.abs(offsetX * chordY - offsetY * chordX) / chordLength
          : Math.hypot(offsetX, offsetY);
      if (deviation > maxDeviation) {
        maxDeviation = deviation;
        maxIndex = vertexIndex;
      }
    }

    if (maxDeviation > tolerance && maxIndex >= 0) {
      _simplifyKeepFlags[maxIndex] = 1;
      keptCount++;
      _simplifyStack[stackSize++] = segmentStart;
      _simplifyStack[stackSize++] = maxIndex;
      _simplifyStack[stackSize++] = maxIndex;
      _simplifyStack[stackSize++] = segmentEnd;
    }
  }
  return keptCount;
}

/**
 * Downsamples a recorded raw trajectory buffer into the fixed-size overlay buffer
 *
 * Keeps vertices by curvature (Ramer-Douglas-Peucker with the smallest tolerance that fits the
 * overlay budget) so tight orbits and annihilation turns stay round instead of becoming sparse
 * polygons, while straight coasts collapse into few vertices. Always preserves the first release
 * point and the final target/impact point so curved paths are never truncated at the end.
 * @param rawBuffer - source flat XYZ buffer containing rawPointCount vertices
 * @param rawPointCount - number of valid vertices in rawBuffer
 * @param trajectoryOut - destination flat XYZ buffer of length DEMO_PLAYER_TRAJECTORY_MAX_POINTS * 3
 */
export function downsampleTrajectoryBuffer(
  rawBuffer: Float32Array,
  rawPointCount: number,
  trajectoryOut: Float32Array,
): number {
  if (rawPointCount <= DEMO_PLAYER_TRAJECTORY_MAX_POINTS) {
    trajectoryOut.set(rawBuffer.subarray(0, rawPointCount * 3));
    return rawPointCount;
  }

  // binary search the smallest tolerance whose simplification fits into the overlay budget
  let lowTolerance = 0;
  let highTolerance = DEMO_PLAYER_TRAJECTORY_MAX_TOLERANCE;
  for (let iteration = 0; iteration < 14; iteration++) {
    const midTolerance = (lowTolerance + highTolerance) * 0.5;
    const keptCount = markSimplifiedTrajectoryVertices(rawBuffer, rawPointCount, midTolerance);
    if (keptCount > DEMO_PLAYER_TRAJECTORY_MAX_POINTS) {
      lowTolerance = midTolerance;
    } else {
      highTolerance = midTolerance;
    }
  }

  // the upper bound always fits the budget, so mark with it and copy the kept vertices
  let keptCount = markSimplifiedTrajectoryVertices(rawBuffer, rawPointCount, highTolerance);
  if (keptCount > DEMO_PLAYER_TRAJECTORY_MAX_POINTS) {
    // extremely unlikely safety net: fall back to uniform sampling
    const maxOutputIndex = DEMO_PLAYER_TRAJECTORY_MAX_POINTS - 1;
    const maxSourceIndex = rawPointCount - 1;
    for (let outputIndex = 0; outputIndex <= maxOutputIndex; outputIndex++) {
      const sourceOffset = Math.round((outputIndex / maxOutputIndex) * maxSourceIndex) * 3;
      trajectoryOut[outputIndex * 3] = rawBuffer[sourceOffset];
      trajectoryOut[outputIndex * 3 + 1] = rawBuffer[sourceOffset + 1];
      trajectoryOut[outputIndex * 3 + 2] = rawBuffer[sourceOffset + 2];
    }
    return DEMO_PLAYER_TRAJECTORY_MAX_POINTS;
  }

  keptCount = 0;
  for (let vertexIndex = 0; vertexIndex < rawPointCount; vertexIndex++) {
    if (_simplifyKeepFlags[vertexIndex] === 1) {
      trajectoryOut[keptCount * 3] = rawBuffer[vertexIndex * 3];
      trajectoryOut[keptCount * 3 + 1] = rawBuffer[vertexIndex * 3 + 1];
      trajectoryOut[keptCount * 3 + 2] = rawBuffer[vertexIndex * 3 + 2];
      keptCount++;
    }
  }
  return keptCount;
}

/**
 * Precomputes celestial body positions, velocities, sun radius, and portal position over time
 * @param planets - live celestial bodies (not mutated)
 * @param annihilatedPlanets - currently annihilated planet indices
 * @param sunRadius - current live sun radius
 * @param sunGrowthRate - current level sun growth rate
 */
function buildSolarSystemTimeline(
  planets: CelestialBodyData[],
  annihilatedPlanets: Set<number>,
  sunRadius: number,
  sunGrowthRate: number,
  sunMass?: number,
): { timeline: SolarSystemTimeline; bodyClones: CelestialBodyData[] } {
  const bodyCount = planets.length;
  const stepCount = DEMO_PLAYER_TIMELINE_MAX_STEPS;
  const totalSlots = bodyCount * stepCount;

  const timeline: SolarSystemTimeline = {
    bodyCount,
    stepCount,
    positionsX: new Float64Array(totalSlots),
    positionsY: new Float64Array(totalSlots),
    velocitiesX: new Float64Array(totalSlots),
    velocitiesY: new Float64Array(totalSlots),
    dormantFlags: new Uint8Array(totalSlots),
    sunRadii: new Float64Array(stepCount),
    sunMasses: new Float64Array(stepCount),
    portalPositionsX: new Float64Array(stepCount),
    portalPositionsY: new Float64Array(stepCount),
    portalDistances: new Float64Array(stepCount),
    cometImpactTimes: new Float64Array(bodyCount).fill(Number.POSITIVE_INFINITY),
  };

  const bodyClones = planets.map(cloneBodyForPlanning);
  if (sunMass !== undefined && bodyClones[0]?.isSun) {
    bodyClones[0].mass = sunMass;
  }
  const sunPosition = bodyClones[0]?.position ?? APP_SUN_POS;

  // locate outermost normal planet so the target portal tracks its real or ghost elliptical orbit
  let lastPlanetIndex = -1;
  for (let bodyIndex = bodyCount - 1; bodyIndex >= 0; bodyIndex--) {
    if (bodyClones[bodyIndex].isPlanet) {
      lastPlanetIndex = bodyIndex;
      break;
    }
  }
  let portalOrbitAngle = lastPlanetIndex >= 0 ? (bodyClones[lastPlanetIndex].currentAngle ?? 0) : 0;
  let simulatedSunRadius = sunRadius;
  let simulatedSunMass = bodyClones[0]?.mass ?? 0;
  const swallowedBySunFlags = new Uint8Array(bodyCount);

  for (let stepIndex = 0; stepIndex < stepCount; stepIndex++) {
    const rowOffset = stepIndex * bodyCount;

    // mark bodies swallowed by the growing Sun as dormant and absorb their mass
    for (let bodyIndex = 1; bodyIndex < bodyCount; bodyIndex++) {
      const body = bodyClones[bodyIndex];
      if (
        annihilatedPlanets.has(bodyIndex) ||
        body.isDormant ||
        swallowedBySunFlags[bodyIndex] === 1
      ) {
        continue;
      }
      const sunOverlapDistance = simulatedSunRadius + body.radius;
      const distanceToSunSquared = body.position.distanceToSquared(sunPosition);
      if (distanceToSunSquared < sunOverlapDistance * sunOverlapDistance) {
        swallowedBySunFlags[bodyIndex] = 1;
        if (distanceToSunSquared < simulatedSunRadius * simulatedSunRadius) {
          simulatedSunMass += body.mass || 0;
        }
      }
    }

    // record current snapshot before advancing to the next step
    for (let bodyIndex = 0; bodyIndex < bodyCount; bodyIndex++) {
      const flatIndex = rowOffset + bodyIndex;
      const body = bodyClones[bodyIndex];
      timeline.positionsX[flatIndex] = body.position.x;
      timeline.positionsY[flatIndex] = body.position.y;
      timeline.velocitiesX[flatIndex] = body.velocity.x;
      timeline.velocitiesY[flatIndex] = body.velocity.y;
      timeline.dormantFlags[flatIndex] =
        body.isDormant || swallowedBySunFlags[bodyIndex] === 1 ? 1 : 0;
    }
    timeline.sunRadii[stepIndex] = simulatedSunRadius;
    timeline.sunMasses[stepIndex] = simulatedSunMass;

    // predict Comet impacts so the planner can release before the orbited planet is annihilated
    for (let planetIndex = 1; planetIndex < bodyCount; planetIndex++) {
      const planetBody = bodyClones[planetIndex];
      if (
        !planetBody.isPlanet ||
        annihilatedPlanets.has(planetIndex) ||
        swallowedBySunFlags[planetIndex] === 1 ||
        timeline.cometImpactTimes[planetIndex] !== Number.POSITIVE_INFINITY
      ) {
        continue;
      }
      for (let cometIndex = 1; cometIndex < bodyCount; cometIndex++) {
        const cometBody = bodyClones[cometIndex];
        if (!cometBody.isComet || cometBody.isDormant || swallowedBySunFlags[cometIndex] === 1) {
          continue;
        }
        // same overlap test as the live annihilation collision check
        const collisionDistance = planetBody.radius + cometBody.radius;
        if (planetBody.position.distanceToSquared(cometBody.position) < collisionDistance ** 2) {
          timeline.cometImpactTimes[planetIndex] = stepIndex * DEMO_PLAYER_TIMELINE_STEP;
          break;
        }
      }
    }

    if (lastPlanetIndex >= 0) {
      const lastPlanet = bodyClones[lastPlanetIndex];
      if (annihilatedPlanets.has(lastPlanetIndex)) {
        const signedOmega = SOLAR_SYSTEM_PLANET_OMEGA * (lastPlanet.orbitDirection ?? 1);
        getPlanetOrbitState(
          portalOrbitAngle,
          lastPlanet.semiMajorAxis ?? 0,
          lastPlanet.semiMinorAxis ?? 0,
          lastPlanet.focusOffset ?? 0,
          sunPosition,
          _portalAnchorPosition,
          _portalAnchorVelocity,
          signedOmega,
          lastPlanet.orbitRotation ?? 0,
        );
        portalOrbitAngle += DEMO_PLAYER_TIMELINE_STEP * signedOmega;
      } else {
        _portalAnchorPosition.copy(lastPlanet.position);
      }

      _portalOutwardDirection.subVectors(_portalAnchorPosition, sunPosition);
      const anchorLength = _portalOutwardDirection.length();
      if (anchorLength > 0.0001) {
        _portalOutwardDirection.multiplyScalar(1 / anchorLength);
      } else {
        _portalOutwardDirection.set(0, 1, 0);
      }
      const totalPortalOffset = (lastPlanet.atmosphereRadius ?? 0) + PORTALS_PORTAL_DIST_OFFSET;
      _portalOutwardDirection.multiplyScalar(totalPortalOffset).add(_portalAnchorPosition);
      timeline.portalPositionsX[stepIndex] = _portalOutwardDirection.x;
      timeline.portalPositionsY[stepIndex] = _portalOutwardDirection.y;
      timeline.portalDistances[stepIndex] = _portalOutwardDirection.distanceTo(sunPosition);
    }

    // keep cloned Sun mass synced so Newtonian Comets respond to swallowed mass accumulation
    if (bodyClones[0]?.isSun) {
      bodyClones[0].mass = simulatedSunMass;
    }

    // advance all celestial bodies and sun radius for the next timeline tick
    for (let bodyIndex = 1; bodyIndex < bodyCount; bodyIndex++) {
      const body = bodyClones[bodyIndex];
      body.currentAngle = calculatePlanetNextState(
        body,
        sunPosition,
        DEMO_PLAYER_TIMELINE_STEP,
        annihilatedPlanets.has(bodyIndex),
        bodyClones,
        annihilatedPlanets,
      );
    }

    const exponentialRadius = simulatedSunRadius * (1 + sunGrowthRate) ** DEMO_PLAYER_TIMELINE_STEP;
    const cappedRadius =
      simulatedSunRadius + DIFFICULTY_SUN_GROWTH.maxRadialSpeed * DEMO_PLAYER_TIMELINE_STEP;
    simulatedSunRadius = Math.min(exponentialRadius, cappedRadius);
  }

  return { timeline, bodyClones };
}

/**
 * Recorded state during a simulated planet Atmosphere flyby for beam-search expansion
 */
interface FlybySampleState {
  physicsTime: number;
  positionX: number;
  positionY: number;
  velocityX: number;
  velocityY: number;
  orbitDirection: number;
}

/**
 * Computed visual trick metrics for a single hop when Flight Style is set to 'stylish'
 */
interface TrickStyleResult {
  styleScore: number;
  styleTag: string;
}

/**
 * Result of verifying entry safety and recording flyby states inside a captured planet Atmosphere
 */
interface CaptureVerificationResult {
  safe: boolean;
  minClearanceRatio: number;
  dwellTime: number;
  arrivalAlignment: number;
  orbitDirection: number;
  sweptOrbitAngle: number;
  exitedAtmosphereNaturally: boolean;
  flybyStates: FlybySampleState[] | null;
}

/**
 * Candidate node tracked across hops inside the full-level beam search
 */
interface BeamSearchNode {
  rootIndex: number;
  currentPlanetIndex: number;
  annihilatedSet: Set<number>;
  orbitDirection: number;
  flybyStates: FlybySampleState[];
  exitedAtmosphereNaturally: boolean;
  chainDepth: number;
  minClearanceRatio: number;
  minDwellTime: number;
  cumulativeStyleScore: number;
  bestStyleTag: string;
  lastArrivalAlignment: number;
}

/**
 * Root candidate metadata supplied to the full-level beam search
 */
interface BeamRootSeed {
  rootStateIndex: number;
  rootHoldRelease: boolean;
  /** physics time spent orbiting before the release (or natural exit for hold roots) */
  rootReleaseDelay: number;
  rootWindowWidth: number;
  rootBaseScore: number;
  rootEvaluation: RolloutEvaluation;
}

/**
 * Per-root best outcome discovered during full-level beam search
 */
interface BeamRootOutcome {
  chainReachesPortal: boolean;
  maxChainDepth: number;
  bestRobustnessScore: number;
  bestPortalPenalty: number;
  bestStyleScore: number;
  bestStyleTag: string;
}

/**
 * Scores all six physically real visual tricks for a single hop
 *
 * Returns zero style score and `'direct'` when `flightStyle` is `'direct'`, or when a hop is
 * too long or grazes an Atmosphere too shallowly to be reliable under variable frame deltas.
 * @param options - geometric and dynamic metrics collected along the hop
 */
function computeTrickStyleMetrics(options: {
  flightStyle: DemoPlayerSettings['flightStyle'];
  flightDuration: number;
  captureDwellTime: number;
  arcLength: number;
  chordLength: number;
  startSunDistance: number;
  minSunDistance: number;
  previousOrbitDirection: number;
  nextOrbitDirection: number;
  sweptOrbitAngle: number;
  minClearanceRatio: number;
  skipAnnihilation: boolean;
  usedCometSlingshot: boolean;
}): TrickStyleResult {
  if (options.flightStyle !== 'stylish') {
    return { styleScore: 0, styleTag: 'direct' };
  }
  // never reward trick points on long drift-prone flights or shallow outer-edge grazes
  if (options.flightDuration > 0.55 || options.captureDwellTime < 0.03) {
    return { styleScore: 0, styleTag: 'direct' };
  }

  let styleScore = 0;
  let bestTrickScore = 0;
  let styleTag = 'direct';

  const registerTrick = (points: number, tag: string) => {
    styleScore += points;
    if (points > bestTrickScore) {
      bestTrickScore = points;
      styleTag = tag;
    }
  };

  // orbital wave / inter-orbit swing capped to crisp controlled curves
  const curvatureRatio = options.arcLength / Math.max(1, options.chordLength);
  if (curvatureRatio >= 1.12) {
    const cappedCurvature = Math.min(curvatureRatio - 1.12, 0.33);
    registerTrick(Math.min(1000, cappedCurvature * 1800 + 400), 'orbital_wave');
  }

  // s-curve / figure-8 ribbon alternating clockwise and counter-clockwise slingshots
  if (
    options.previousOrbitDirection !== 0 &&
    options.nextOrbitDirection !== 0 &&
    options.nextOrbitDirection !== options.previousOrbitDirection
  ) {
    registerTrick(700, 's_curve');
  }

  // free slingshot whipping around a planet without annihilating it on short hops
  if (options.skipAnnihilation && options.flightDuration <= 0.45) {
    registerTrick(550, 'free_slingshot');
  }

  // solar boomerang whip dipping inward toward the Sun before arcing outward
  if (options.minSunDistance < options.startSunDistance * 0.88) {
    const dipRatio = Math.max(
      0,
      1 - options.minSunDistance / Math.max(1, options.startSunDistance),
    );
    registerTrick(dipRatio * 2400 + 450, 'solar_whip');
  }

  // hairpin periapsis whip skimming safely near the core for a dramatic tight turn
  if (
    options.sweptOrbitAngle >= Math.PI * 0.65 &&
    options.minClearanceRatio >= 0.14 &&
    options.minClearanceRatio <= 0.35
  ) {
    registerTrick(850, 'hairpin_whip');
  }

  // comet express hitchhike ramping straight toward the target portal
  if (options.usedCometSlingshot) {
    registerTrick(1200, 'comet_express');
  }

  return { styleScore, styleTag };
}

/**
 * Verifies that capturing a target planet does not immediately crash into its core
 *
 * Optionally records sampled flyby states along the predicted Atmosphere transit so the
 * full-level beam search can expand onward hops cleanly without re-simulating the entry.
 * @param timeline - precomputed solar system timeline
 * @param bodyClones - cloned celestial bodies
 * @param capturePhysicsTime - elapsed physics time when capture occurred
 * @param simulationStep - physics step size used during the capture verification rollout
 * @param targetPlanetIndex - index of the captured planet
 * @param totalPlanets - total number of normal planets in the level
 * @param level - active level number
 * @param difficulty - active difficulty parameters
 * @param annihilatedSet - active annihilated set for this rollout
 * @param recordFlybyStates - when true, populates flybyStates for beam-search expansion
 * @param entryPosition - optional entry position override when called from beam search
 * @param entryVelocity - optional entry velocity override when called from beam search
 */
function verifyPlanetCaptureSafety(
  timeline: SolarSystemTimeline,
  bodyClones: CelestialBodyData[],
  capturePhysicsTime: number,
  simulationStep: number,
  targetPlanetIndex: number,
  totalPlanets: number,
  level: number,
  difficulty: DifficultyParameters,
  annihilatedSet: Set<number>,
  recordFlybyStates: boolean = false,
  entryPosition: Vector3 = _workPosition,
  entryVelocity: Vector3 = _workVelocity,
): CaptureVerificationResult {
  _verifyPosition.copy(entryPosition);
  _verifyVelocity.copy(entryVelocity);

  let orbitAngle: number | null = null;
  let orbitDirection = 1;
  let capturedSpeed: number | null = null;
  let currentOrbitRadius: number | null = null;
  let entrySpeed: number | null = null;
  let entryRadius: number | null = null;
  let minClearanceRatio = 1;
  let dwellTime = 0;
  let sweptOrbitAngle = 0;
  let previousLocalAngle: number | null = null;
  let currentPlanetIndex: number | null = targetPlanetIndex;
  let lastSnapshotPortalX = 0;
  let lastSnapshotPortalY = 0;
  let exitedAtmosphereNaturally = false;
  const flybyStates: FlybySampleState[] | null = recordFlybyStates ? [] : null;
  const maxTimelinePhysicsTime = (timeline.stepCount - 1) * DEMO_PLAYER_TIMELINE_STEP;
  // use a longer verify horizon when recording flyby states so beam search sees outer-planet windows
  const verifyDuration = recordFlybyStates
    ? DEMO_PLAYER_BEAM_FLYBY_VERIFY_TIME
    : DEMO_PLAYER_CAPTURE_VERIFY_TIME;
  const verifySteps = Math.max(16, Math.ceil(verifyDuration / simulationStep));

  for (let verifyStep = 1; verifyStep <= verifySteps; verifyStep++) {
    const samplePhysicsTime = capturePhysicsTime + verifyStep * simulationStep;
    if (samplePhysicsTime >= maxTimelinePhysicsTime) {
      break;
    }
    const sampleSnapshot = applyInterpolatedTimelineStep(timeline, bodyClones, samplePhysicsTime);
    lastSnapshotPortalX = sampleSnapshot.portalPositionX;
    lastSnapshotPortalY = sampleSnapshot.portalPositionY;

    const stepResult = calculateNextState({
      currentPos: _verifyPosition,
      currentVel: _verifyVelocity,
      dt: simulationStep,
      planets: bodyClones,
      orbitingPlanetIndex: currentPlanetIndex,
      annihilatedPlanets: annihilatedSet,
      lastAnnihilatedPlanetIndex: null,
      level,
      orbitAngle,
      orbitDirection,
      capturedSpeed,
      currentOrbitRadius,
      steeringPlanetIndex: null,
      entrySpeed,
      entryRadius,
      difficulty,
    });

    if (stepResult.crashedIntoPlanet) {
      return {
        safe: false,
        minClearanceRatio: 0,
        dwellTime,
        arrivalAlignment: -1,
        orbitDirection,
        sweptOrbitAngle,
        exitedAtmosphereNaturally: false,
        flybyStates: null,
      };
    }

    const sunRadius = sampleSnapshot.sunRadius;
    const sunDistanceSquared =
      (_verifyPosition.x - APP_SUN_POS.x) * (_verifyPosition.x - APP_SUN_POS.x) +
      (_verifyPosition.y - APP_SUN_POS.y) * (_verifyPosition.y - APP_SUN_POS.y);
    if (sunDistanceSquared < sunRadius * sunRadius) {
      return {
        safe: false,
        minClearanceRatio: 0,
        dwellTime,
        arrivalAlignment: -1,
        orbitDirection,
        sweptOrbitAngle,
        exitedAtmosphereNaturally: false,
        flybyStates: null,
      };
    }

    const targetBody = bodyClones[targetPlanetIndex];
    const distanceToCenter = Math.hypot(
      _verifyPosition.x - targetBody.position.x,
      _verifyPosition.y - targetBody.position.y,
    );
    const bandThickness = Math.max(1, targetBody.atmosphereRadius - targetBody.crashRadius);
    const clearanceRatio = Math.max(
      0,
      Math.min(1, (distanceToCenter - targetBody.crashRadius) / bandThickness),
    );
    if (clearanceRatio < minClearanceRatio) {
      minClearanceRatio = clearanceRatio;
    }

    if (stepResult.orbitAngle !== null) {
      if (previousLocalAngle !== null) {
        let deltaAngle = stepResult.orbitAngle - previousLocalAngle;
        if (deltaAngle > Math.PI) {
          deltaAngle -= Math.PI * 2;
        } else if (deltaAngle < -Math.PI) {
          deltaAngle += Math.PI * 2;
        }
        sweptOrbitAngle += Math.abs(deltaAngle);
      }
      previousLocalAngle = stepResult.orbitAngle;
    }

    dwellTime += simulationStep;
    orbitAngle = stepResult.orbitAngle;
    orbitDirection = stepResult.orbitDirection;
    capturedSpeed = stepResult.capturedSpeed;
    currentOrbitRadius = stepResult.currentOrbitRadius ?? null;
    entrySpeed = stepResult.entrySpeed ?? null;
    entryRadius = stepResult.entryRadius ?? null;
    currentPlanetIndex = stepResult.orbitingPlanetIndex;

    if (flybyStates) {
      flybyStates.push({
        physicsTime: samplePhysicsTime,
        positionX: _verifyPosition.x,
        positionY: _verifyPosition.y,
        velocityX: _verifyVelocity.x,
        velocityY: _verifyVelocity.y,
        orbitDirection,
      });
    }

    if (currentPlanetIndex === null) {
      exitedAtmosphereNaturally = true;
      break;
    }
  }

  // reject razor-thin dives right next to the planet core
  if (minClearanceRatio < 0.1) {
    return {
      safe: false,
      minClearanceRatio,
      dwellTime,
      arrivalAlignment: -1,
      orbitDirection,
      sweptOrbitAngle,
      exitedAtmosphereNaturally,
      flybyStates: null,
    };
  }

  // measure alignment between post-transit velocity and the onward planet or target portal
  let arrivalAlignment = 0;
  const onwardTargetX =
    targetPlanetIndex < totalPlanets && bodyClones[targetPlanetIndex + 1]
      ? bodyClones[targetPlanetIndex + 1].position.x
      : lastSnapshotPortalX;
  const onwardTargetY =
    targetPlanetIndex < totalPlanets && bodyClones[targetPlanetIndex + 1]
      ? bodyClones[targetPlanetIndex + 1].position.y
      : lastSnapshotPortalY;
  const onwardX = onwardTargetX - _verifyPosition.x;
  const onwardY = onwardTargetY - _verifyPosition.y;
  const onwardLength = Math.hypot(onwardX, onwardY);
  const velocityLength = Math.hypot(_verifyVelocity.x, _verifyVelocity.y);
  if (onwardLength > 0.001 && velocityLength > 0.001) {
    arrivalAlignment =
      (_verifyVelocity.x * onwardX + _verifyVelocity.y * onwardY) / (velocityLength * onwardLength);
  }

  return {
    safe: true,
    minClearanceRatio,
    dwellTime,
    arrivalAlignment,
    orbitDirection,
    sweptOrbitAngle,
    exitedAtmosphereNaturally,
    flybyStates,
  };
}

/**
 * Simulates a single free-flight hop during full-level beam search
 * @param timeline - precomputed solar system timeline
 * @param bodyClones - cloned celestial body array mutated in place
 * @param sampleState - sampled Spaceship state inside the departing planet's Atmosphere
 * @param sourcePlanetIndex - index of the departing planet
 * @param baseAnnihilatedSet - annihilated indices active before this hop departs
 * @param params - original planning parameters
 * @param skipAnnihilation - when true, models a natural hyperbolic exit without annihilation boost
 */
function evaluateBeamHopFlight(
  timeline: SolarSystemTimeline,
  bodyClones: CelestialBodyData[],
  sampleState: FlybySampleState,
  sourcePlanetIndex: number,
  baseAnnihilatedSet: Set<number>,
  params: DemoPlayerPlanParams,
  skipAnnihilation: boolean,
):
  | { outcome: 'miss' }
  | { outcome: 'portal'; styleScore: number; styleTag: string }
  | {
      outcome: 'planet';
      capturedPlanetIndex: number;
      annihilatedSet: Set<number>;
      verification: CaptureVerificationResult;
      styleScore: number;
      styleTag: string;
    } {
  const { totalPlanets, level, difficulty, demoSettings } = params;
  _beamAnnihilatedSet.clear();
  for (const annihilatedIndex of baseAnnihilatedSet) {
    _beamAnnihilatedSet.add(annihilatedIndex);
  }
  if (!skipAnnihilation) {
    _beamAnnihilatedSet.add(sourcePlanetIndex);
  }

  _beamPosition.set(sampleState.positionX, sampleState.positionY, 0);
  _beamVelocity.set(sampleState.velocityX, sampleState.velocityY, 0);

  applyInterpolatedTimelineStep(timeline, bodyClones, sampleState.physicsTime);
  if (!skipAnnihilation) {
    applyAnnihilationBoost(
      _beamPosition,
      _beamVelocity,
      DEMO_PLAYER_BEAM_SIM_STEP,
      difficulty.annihilationBoostMultiplier,
      bodyClones[sourcePlanetIndex]?.velocity,
    );
  }

  const startX = _beamPosition.x;
  const startY = _beamPosition.y;
  const startSunDistance = Math.hypot(startX - APP_SUN_POS.x, startY - APP_SUN_POS.y);
  let minSunDistance = startSunDistance;
  let arcLength = 0;
  let previousX = startX;
  let previousY = startY;

  const maxTimelinePhysicsTime = (timeline.stepCount - 1) * DEMO_PLAYER_TIMELINE_STEP;
  const maxFlightSteps = Math.ceil(DEMO_PLAYER_BEAM_FLIGHT_MAX_TIME / DEMO_PLAYER_BEAM_SIM_STEP);
  // require a stricter portal hit radius in beam search to prevent grazing false positives
  const portalHitRadius = PORTALS_PORTAL_SIZE * DEMO_PLAYER_BEAM_PORTAL_HIT_FACTOR;
  const portalHitRadiusSquared = portalHitRadius * portalHitRadius;

  for (let flightStep = 1; flightStep <= maxFlightSteps; flightStep++) {
    const currentPhysicsTime =
      sampleState.physicsTime +
      DEMO_PLAYER_BEAM_SIM_STEP * (flightStep + (skipAnnihilation ? 0 : 1));
    if (currentPhysicsTime >= maxTimelinePhysicsTime) {
      break;
    }

    const timelineSnapshot = applyInterpolatedTimelineStep(
      timeline,
      bodyClones,
      currentPhysicsTime,
    );

    const stepResult = calculateNextState({
      currentPos: _beamPosition,
      currentVel: _beamVelocity,
      dt: DEMO_PLAYER_BEAM_SIM_STEP,
      planets: bodyClones,
      orbitingPlanetIndex: null,
      annihilatedPlanets: _beamAnnihilatedSet,
      lastAnnihilatedPlanetIndex: null,
      level,
      orbitAngle: null,
      orbitDirection: 1,
      capturedSpeed: null,
      currentOrbitRadius: null,
      steeringPlanetIndex: null,
      entrySpeed: null,
      entryRadius: null,
      difficulty,
    });

    arcLength += Math.hypot(_beamPosition.x - previousX, _beamPosition.y - previousY);
    previousX = _beamPosition.x;
    previousY = _beamPosition.y;

    const sunRadius = timelineSnapshot.sunRadius;
    const sunDeltaX = _beamPosition.x - APP_SUN_POS.x;
    const sunDeltaY = _beamPosition.y - APP_SUN_POS.y;
    const sunDistanceSquared = sunDeltaX * sunDeltaX + sunDeltaY * sunDeltaY;
    const sunDistance = Math.sqrt(sunDistanceSquared);
    if (sunDistance < minSunDistance) {
      minSunDistance = sunDistance;
    }
    if (stepResult.crashedIntoPlanet || sunDistanceSquared < sunRadius * sunRadius) {
      return { outcome: 'miss' };
    }

    const portalDistance = timelineSnapshot.portalDistance;
    if (sunDistanceSquared > portalDistance * portalDistance * 7.84) {
      break;
    }

    // check target portal hit
    const portalDeltaX = _beamPosition.x - timelineSnapshot.portalPositionX;
    const portalDeltaY = _beamPosition.y - timelineSnapshot.portalPositionY;
    if (portalDeltaX * portalDeltaX + portalDeltaY * portalDeltaY < portalHitRadiusSquared) {
      const skippedPlanetCount = Math.max(0, totalPlanets - sourcePlanetIndex);
      const isEarlyPortalSkip = sourcePlanetIndex < totalPlanets;
      const isAllowedBySkipStrategy =
        !isEarlyPortalSkip ||
        (demoSettings.skipStrategy !== 'off' &&
          (demoSettings.skipStrategy !== 'opportunistic' ||
            skippedPlanetCount <= DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS));
      if (!isAllowedBySkipStrategy) {
        return { outcome: 'miss' };
      }
      const chordLength = Math.hypot(_beamPosition.x - startX, _beamPosition.y - startY);
      const trickMetrics = computeTrickStyleMetrics({
        flightStyle: demoSettings.flightStyle,
        flightDuration: flightStep * DEMO_PLAYER_BEAM_SIM_STEP,
        captureDwellTime: DEMO_PLAYER_CAPTURE_VERIFY_TIME,
        arcLength,
        chordLength,
        startSunDistance,
        minSunDistance,
        previousOrbitDirection: sampleState.orbitDirection,
        nextOrbitDirection: sampleState.orbitDirection,
        sweptOrbitAngle: 0,
        minClearanceRatio: 0.5,
        skipAnnihilation,
        usedCometSlingshot: false,
      });
      return {
        outcome: 'portal',
        styleScore: trickMetrics.styleScore,
        styleTag: trickMetrics.styleTag,
      };
    }

    // check planet capture
    const captureIndex = checkOrbitCapture(
      _beamPosition,
      _beamVelocity,
      bodyClones,
      _beamAnnihilatedSet,
    );
    if (captureIndex === null || captureIndex <= sourcePlanetIndex) {
      continue;
    }
    const capturedBody = bodyClones[captureIndex];
    if (!capturedBody.isPlanet) {
      // let comet slingshots be evaluated on the primary rollout rather than inside the beam
      return { outcome: 'miss' };
    }

    const skippedPlanetCount = Math.max(0, captureIndex - sourcePlanetIndex - 1);
    const isAllowedBySkipStrategy =
      skippedPlanetCount === 0 ||
      (demoSettings.skipStrategy !== 'off' &&
        (demoSettings.skipStrategy !== 'opportunistic' ||
          skippedPlanetCount <= DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS));
    if (!isAllowedBySkipStrategy) {
      return { outcome: 'miss' };
    }

    // capturing captureIndex auto-annihilates all earlier planets in the store
    for (let earlierPlanetIndex = 1; earlierPlanetIndex < captureIndex; earlierPlanetIndex++) {
      _beamAnnihilatedSet.add(earlierPlanetIndex);
    }

    // convert incoming world velocity into the captured planet's local orbital frame
    convertVelocityToPlanetFrame(_beamVelocity, capturedBody.velocity);
    const verification = verifyPlanetCaptureSafety(
      timeline,
      bodyClones,
      currentPhysicsTime,
      DEMO_PLAYER_BEAM_ORBIT_STEP,
      captureIndex,
      totalPlanets,
      level,
      difficulty,
      _beamAnnihilatedSet,
      true,
      _beamPosition,
      _beamVelocity,
    );
    if (!verification.safe || !verification.flybyStates || verification.flybyStates.length === 0) {
      return { outcome: 'miss' };
    }

    const nextAnnihilatedSet = new Set<number>(_beamAnnihilatedSet);
    const chordLength = Math.hypot(_beamPosition.x - startX, _beamPosition.y - startY);
    const trickMetrics = computeTrickStyleMetrics({
      flightStyle: demoSettings.flightStyle,
      flightDuration: flightStep * DEMO_PLAYER_BEAM_SIM_STEP,
      captureDwellTime: verification.dwellTime,
      arcLength,
      chordLength,
      startSunDistance,
      minSunDistance,
      previousOrbitDirection: sampleState.orbitDirection,
      nextOrbitDirection: verification.orbitDirection,
      sweptOrbitAngle: verification.sweptOrbitAngle,
      minClearanceRatio: verification.minClearanceRatio,
      skipAnnihilation,
      usedCometSlingshot: false,
    });
    return {
      outcome: 'planet',
      capturedPlanetIndex: captureIndex,
      annihilatedSet: nextAnnihilatedSet,
      verification,
      styleScore: trickMetrics.styleScore,
      styleTag: trickMetrics.styleTag,
    };
  }

  return { outcome: 'miss' };
}

/**
 * Runs a bounded full-level beam search across hops starting from a set of 1-hop root candidates
 *
 * Ranks root candidates lexicographically by portal reachability, chain depth, robustness margin,
 * and (when `flightStyle === 'stylish'`) visually striking physics tricks.
 * @param timeline - precomputed solar system timeline
 * @param bodyClones - cloned celestial body array mutated in place
 * @param roots - initial 1-hop root candidate seeds
 * @param params - original planning parameters
 */
function runFullLevelBeamSearch(
  timeline: SolarSystemTimeline,
  bodyClones: CelestialBodyData[],
  roots: BeamRootSeed[],
  params: DemoPlayerPlanParams,
): { outcomes: BeamRootOutcome[]; bestRootArrayIndex: number } {
  const { totalPlanets, annihilatedPlanets, demoSettings } = params;
  const outcomes: BeamRootOutcome[] = roots.map((root) => {
    const isNarrow = root.rootWindowWidth === 1 ? -10000 : root.rootWindowWidth === 2 ? -2000 : 0;
    const isShallow =
      root.rootEvaluation.captureDwellTime < DEMO_PLAYER_BEAM_MIN_DWELL_TIME ? -5000 : 0;
    // penalize long root flights that amplify variable browser frame-step drift
    const longFlightPenalty =
      root.rootEvaluation.flightDuration > 0.45
        ? (root.rootEvaluation.flightDuration - 0.45) * 8000
        : 0;
    // penalize slow hops because waiting and coasting let the Sun grow for all later hops
    const elapsedTime = root.rootReleaseDelay + root.rootEvaluation.flightDuration;
    const elapsedTimePenalty =
      Math.max(0, elapsedTime - DEMO_PLAYER_ELAPSED_TIME_FREE) *
      DEMO_PLAYER_ELAPSED_TIME_PENALTY_PER_SECOND;
    const reachesPortalDirectly = root.rootEvaluation.targetType === 'portal';
    return {
      chainReachesPortal: reachesPortalDirectly,
      maxChainDepth: 1,
      bestRobustnessScore:
        root.rootBaseScore + isNarrow + isShallow - longFlightPenalty - elapsedTimePenalty,
      bestPortalPenalty: reachesPortalDirectly ? 0 : Infinity,
      bestStyleScore: root.rootEvaluation.styleScore,
      bestStyleTag: root.rootEvaluation.styleTag,
    };
  });

  // seed the initial beam with planet-capturing roots that carry recorded flyby states
  // allow outer-planet curved hops up to DEMO_PLAYER_BEAM_MAX_ROOT_FLIGHT_TIME under fixed-timestep lockstep
  const hasShortRoot = roots.some(
    (root) => root.rootEvaluation.flightDuration <= DEMO_PLAYER_BEAM_MAX_ROOT_FLIGHT_TIME,
  );
  let currentBeam: BeamSearchNode[] = [];
  for (let rootIndex = 0; rootIndex < roots.length; rootIndex++) {
    const root = roots[rootIndex];
    const evaluation = root.rootEvaluation;
    if (hasShortRoot && evaluation.flightDuration > DEMO_PLAYER_BEAM_MAX_ROOT_FLIGHT_TIME) {
      continue;
    }
    if (
      evaluation.targetType !== 'planet' ||
      evaluation.targetPlanetIndex === null ||
      !evaluation.captureFlybyStates ||
      evaluation.captureFlybyStates.length === 0
    ) {
      continue;
    }

    const baseAnnihilated = new Set<number>(annihilatedPlanets);
    // capturing targetPlanetIndex auto-annihilates all earlier planets in the store
    for (
      let earlierPlanetIndex = 1;
      earlierPlanetIndex < evaluation.targetPlanetIndex;
      earlierPlanetIndex++
    ) {
      baseAnnihilated.add(earlierPlanetIndex);
    }
    currentBeam.push({
      rootIndex,
      currentPlanetIndex: evaluation.targetPlanetIndex,
      annihilatedSet: baseAnnihilated,
      orbitDirection: evaluation.captureOrbitDirection,
      flybyStates: evaluation.captureFlybyStates,
      exitedAtmosphereNaturally: evaluation.captureExitedNaturally,
      chainDepth: 1,
      minClearanceRatio: evaluation.entryClearanceRatio,
      minDwellTime: evaluation.captureDwellTime,
      cumulativeStyleScore: evaluation.styleScore,
      bestStyleTag: evaluation.styleTag,
      lastArrivalAlignment: 0,
    });
  }

  let expansionsUsed = 0;
  const maxDepth = Math.max(1, totalPlanets - params.sourcePlanetIndex + 2);

  for (let hopDepth = 2; hopDepth <= maxDepth; hopDepth++) {
    if (currentBeam.length === 0 || expansionsUsed >= DEMO_PLAYER_BEAM_MAX_EXPANSIONS) {
      break;
    }

    const nextFrontier: BeamSearchNode[] = [];
    for (let beamIndex = 0; beamIndex < currentBeam.length; beamIndex++) {
      if (expansionsUsed >= DEMO_PLAYER_BEAM_MAX_EXPANSIONS) {
        break;
      }
      const node = currentBeam[beamIndex];
      const flybyStates = node.flybyStates;
      // exclude the final post-exit state (already in world space) from skipAnnihilation=false branches
      const activeOrbitStateCount =
        node.exitedAtmosphereNaturally && flybyStates.length > 0
          ? flybyStates.length - 1
          : flybyStates.length;
      const branchRequests: Array<{ state: FlybySampleState; skipAnnihilation: boolean }> = [];
      if (activeOrbitStateCount > 0) {
        // skip early flyby states that expire before the async Web Worker can finish planning
        const earliestExecutableTime =
          flybyStates[0].physicsTime + DEMO_PLAYER_BEAM_MIN_RELEASE_LEAD_TIME;
        let firstExecutableIndex = -1;
        for (let stateIndex = 0; stateIndex < activeOrbitStateCount; stateIndex++) {
          if (flybyStates[stateIndex].physicsTime >= earliestExecutableTime) {
            firstExecutableIndex = stateIndex;
            break;
          }
        }
        if (firstExecutableIndex >= 0) {
          const executableStateCount = activeOrbitStateCount - firstExecutableIndex;
          const sampleCount = Math.min(
            DEMO_PLAYER_BEAM_BRANCHES_PER_NODE + 1,
            executableStateCount,
          );
          for (let sampleOffset = 0; sampleOffset < sampleCount; sampleOffset++) {
            const sampleIndex =
              sampleCount === 1
                ? firstExecutableIndex
                : firstExecutableIndex +
                  Math.round((sampleOffset / (sampleCount - 1)) * (executableStateCount - 1));
            branchRequests.push({ state: flybyStates[sampleIndex], skipAnnihilation: false });
          }
        }
      }
      if (node.exitedAtmosphereNaturally && flybyStates.length > 0) {
        branchRequests.push({
          state: flybyStates[flybyStates.length - 1],
          skipAnnihilation: true,
        });
      }

      for (let branchIndex = 0; branchIndex < branchRequests.length; branchIndex++) {
        if (expansionsUsed >= DEMO_PLAYER_BEAM_MAX_EXPANSIONS) {
          break;
        }
        expansionsUsed++;
        const branch = branchRequests[branchIndex];
        const hopResult = evaluateBeamHopFlight(
          timeline,
          bodyClones,
          branch.state,
          node.currentPlanetIndex,
          node.annihilatedSet,
          params,
          branch.skipAnnihilation,
        );

        const rootOutcome = outcomes[node.rootIndex];
        if (hopResult.outcome === 'portal') {
          const totalStyleScore = node.cumulativeStyleScore + hopResult.styleScore;
          const styleTag = hopResult.styleTag !== 'direct' ? hopResult.styleTag : node.bestStyleTag;
          const shallowChainPenalty = node.minDwellTime < 0.03 ? 6000 : 0;
          const hasBetterRobustness = shallowChainPenalty < rootOutcome.bestPortalPenalty;
          const hasEqualRobustnessAndMoreStyle =
            shallowChainPenalty === rootOutcome.bestPortalPenalty &&
            demoSettings.flightStyle === 'stylish' &&
            totalStyleScore > rootOutcome.bestStyleScore;
          if (
            !rootOutcome.chainReachesPortal ||
            hasBetterRobustness ||
            hasEqualRobustnessAndMoreStyle
          ) {
            rootOutcome.chainReachesPortal = true;
            rootOutcome.maxChainDepth = Math.max(rootOutcome.maxChainDepth, hopDepth);
            rootOutcome.bestPortalPenalty = shallowChainPenalty;
            rootOutcome.bestStyleScore = Math.max(rootOutcome.bestStyleScore, totalStyleScore);
            rootOutcome.bestStyleTag = styleTag;
          }
          continue;
        }

        if (hopResult.outcome !== 'planet') {
          continue;
        }

        const verification = hopResult.verification;
        const totalStyleScore = node.cumulativeStyleScore + hopResult.styleScore;
        const styleTag = hopResult.styleTag !== 'direct' ? hopResult.styleTag : node.bestStyleTag;
        if (hopDepth > rootOutcome.maxChainDepth) {
          rootOutcome.maxChainDepth = hopDepth;
          rootOutcome.bestStyleScore = totalStyleScore;
          rootOutcome.bestStyleTag = styleTag;
        } else if (
          hopDepth === rootOutcome.maxChainDepth &&
          totalStyleScore > rootOutcome.bestStyleScore
        ) {
          rootOutcome.bestStyleScore = totalStyleScore;
          rootOutcome.bestStyleTag = styleTag;
        }

        nextFrontier.push({
          rootIndex: node.rootIndex,
          currentPlanetIndex: hopResult.capturedPlanetIndex,
          annihilatedSet: hopResult.annihilatedSet,
          orbitDirection: verification.orbitDirection,
          flybyStates: verification.flybyStates ?? [],
          exitedAtmosphereNaturally: verification.exitedAtmosphereNaturally,
          chainDepth: hopDepth,
          minClearanceRatio: Math.min(node.minClearanceRatio, verification.minClearanceRatio),
          minDwellTime: Math.min(node.minDwellTime, verification.dwellTime),
          cumulativeStyleScore: totalStyleScore,
          bestStyleTag: styleTag,
          lastArrivalAlignment: verification.arrivalAlignment,
        });
      }
    }

    // sort next frontier by progress, robustness, and (in stylish mode) trick score
    const styleWeight = demoSettings.flightStyle === 'stylish' ? 1.0 : 0.0;
    nextFrontier.sort((left, right) => {
      const leftScore =
        left.currentPlanetIndex * 500 +
        Math.min(left.minDwellTime, 0.12) * 8000 +
        left.lastArrivalAlignment * 1500 +
        left.cumulativeStyleScore * styleWeight;
      const rightScore =
        right.currentPlanetIndex * 500 +
        Math.min(right.minDwellTime, 0.12) * 8000 +
        right.lastArrivalAlignment * 1500 +
        right.cumulativeStyleScore * styleWeight;
      return rightScore - leftScore;
    });

    // enforce diversity across distinct roots (max 2 nodes per root when multiple roots survive)
    const prunedBeam: BeamSearchNode[] = [];
    const rootCounts = new Map<number, number>();
    for (
      let index = 0;
      index < nextFrontier.length && prunedBeam.length < DEMO_PLAYER_BEAM_WIDTH;
      index++
    ) {
      const node = nextFrontier[index];
      const count = rootCounts.get(node.rootIndex) ?? 0;
      if (count >= 2) {
        continue;
      }
      rootCounts.set(node.rootIndex, count + 1);
      prunedBeam.push(node);
    }
    currentBeam = prunedBeam;
  }

  // rank root candidates lexicographically: portal reachability > depth > robustness/style
  let bestRootArrayIndex = 0;
  for (let rootIndex = 1; rootIndex < roots.length; rootIndex++) {
    const candidate = outcomes[rootIndex];
    const currentBest = outcomes[bestRootArrayIndex];
    if (candidate.chainReachesPortal !== currentBest.chainReachesPortal) {
      if (candidate.chainReachesPortal) {
        bestRootArrayIndex = rootIndex;
      }
      continue;
    }
    if (candidate.maxChainDepth !== currentBest.maxChainDepth) {
      if (candidate.maxChainDepth > currentBest.maxChainDepth) {
        bestRootArrayIndex = rootIndex;
      }
      continue;
    }
    const candidatePortalPenalty =
      candidate.bestPortalPenalty < Infinity ? candidate.bestPortalPenalty : 0;
    const bestPortalPenalty =
      currentBest.bestPortalPenalty < Infinity ? currentBest.bestPortalPenalty : 0;
    // weight style below robustness so tricks break ties rather than overriding safer routes
    const candidateRank =
      candidate.bestRobustnessScore -
      candidatePortalPenalty +
      (demoSettings.flightStyle === 'stylish'
        ? candidate.bestStyleScore * 0.5
        : candidate.bestStyleScore * 0.05);
    const bestRank =
      currentBest.bestRobustnessScore -
      bestPortalPenalty +
      (demoSettings.flightStyle === 'stylish'
        ? currentBest.bestStyleScore * 0.5
        : currentBest.bestStyleScore * 0.05);
    if (candidateRank > bestRank) {
      bestRootArrayIndex = rootIndex;
    }
  }

  return { outcomes, bestRootArrayIndex };
}

/**
 * Evaluates a single candidate release through free flight and optional Comet slingshot
 * @param candidate - orbit release candidate state
 * @param timeline - precomputed solar system timeline
 * @param bodyClones - cloned celestial body array
 * @param params - original planning parameters
 * @param simulationStep - physics integration step size
 * @param trajectoryOut - optional vertex buffer populated when recording the winning path
 * @param skipAnnihilation - when true, models a natural hyperbolic exit without annihilation boost
 * @param recordFlybyStates - when true, records flyby states inside the captured Atmosphere for beam search
 */
function evaluateReleaseCandidate(
  candidate: OrbitReleaseCandidate,
  timeline: SolarSystemTimeline,
  bodyClones: CelestialBodyData[],
  params: DemoPlayerPlanParams,
  simulationStep: number,
  trajectoryOut?: Float32Array,
  skipAnnihilation: boolean = false,
  recordFlybyStates: boolean = false,
): { evaluation: RolloutEvaluation; trajectoryPointCount: number } {
  const { sourcePlanetIndex, totalPlanets, annihilatedPlanets, level, difficulty, demoSettings } =
    params;

  _rolloutAnnihilatedSet.clear();
  for (const index of annihilatedPlanets) {
    _rolloutAnnihilatedSet.add(index);
  }
  if (!skipAnnihilation) {
    _rolloutAnnihilatedSet.add(sourcePlanetIndex);
  }

  _workPosition.set(candidate.positionX, candidate.positionY, 0);
  _workVelocity.set(candidate.velocityX, candidate.velocityY, 0);

  applyInterpolatedTimelineStep(timeline, bodyClones, candidate.releaseDelay);
  if (!skipAnnihilation) {
    applyAnnihilationBoost(
      _workPosition,
      _workVelocity,
      simulationStep,
      difficulty.annihilationBoostMultiplier,
      bodyClones[sourcePlanetIndex]?.velocity,
    );
  }

  const startX = _workPosition.x;
  const startY = _workPosition.y;
  const startSunDistance = Math.hypot(startX - APP_SUN_POS.x, startY - APP_SUN_POS.y);
  let minSunDistance = startSunDistance;
  let arcLength = 0;
  let previousX = startX;
  let previousY = startY;

  let rawTrajectoryPointCount = 0;
  const maxRawPoints = Math.floor(_rawTrajectoryBuffer.length / 3);
  if (trajectoryOut) {
    _rawTrajectoryBuffer[0] = candidate.positionX;
    _rawTrajectoryBuffer[1] = candidate.positionY;
    _rawTrajectoryBuffer[2] = 0.5;
    rawTrajectoryPointCount = 1;
  }

  let closestApproachDistance = Infinity;
  let lastClosestX = candidate.positionX;
  let lastClosestY = candidate.positionY;
  let crashed = false;
  let orbitingCometIndex: number | null = null;
  let cometOrbitAngle: number | null = null;
  let cometOrbitDirection = 1;
  let cometCapturedSpeed: number | null = null;
  let cometOrbitRadius: number | null = null;
  let cometEntrySpeed: number | null = null;
  let cometEntryRadius: number | null = null;
  let cometTimeSpent = 0;
  let usedCometSlingshot = false;

  const portalHitRadius = PORTALS_PORTAL_SIZE + DEMO_PLAYER_PORTAL_HIT_MARGIN;
  const portalHitRadiusSquared = portalHitRadius * portalHitRadius;
  const nextPlanetIndex = sourcePlanetIndex < totalPlanets ? sourcePlanetIndex + 1 : null;
  const preferredTargetIsPortal = sourcePlanetIndex >= totalPlanets;
  const maxFlightSteps = Math.ceil(DEMO_PLAYER_FLIGHT_MAX_TIME / simulationStep);
  const maxTimelinePhysicsTime = (timeline.stepCount - 1) * DEMO_PLAYER_TIMELINE_STEP;
  const maxCometTime = DEMO_PLAYER_COMET_SLINGSHOT_MAX_STEPS * 0.006;

  for (let flightStep = 1; flightStep <= maxFlightSteps; flightStep++) {
    // offset by +simulationStep because applyAnnihilationBoost already advanced one step
    const currentPhysicsTime =
      candidate.releaseDelay + simulationStep * (flightStep + (skipAnnihilation ? 0 : 1));
    if (currentPhysicsTime >= maxTimelinePhysicsTime) {
      break;
    }

    const timelineSnapshot = applyInterpolatedTimelineStep(
      timeline,
      bodyClones,
      currentPhysicsTime,
    );

    const stepResult = calculateNextState({
      currentPos: _workPosition,
      currentVel: _workVelocity,
      dt: simulationStep,
      planets: bodyClones,
      orbitingPlanetIndex: orbitingCometIndex,
      annihilatedPlanets: _rolloutAnnihilatedSet,
      lastAnnihilatedPlanetIndex: null,
      level,
      orbitAngle: cometOrbitAngle,
      orbitDirection: cometOrbitDirection,
      capturedSpeed: cometCapturedSpeed,
      currentOrbitRadius: cometOrbitRadius,
      steeringPlanetIndex: null,
      entrySpeed: cometEntrySpeed,
      entryRadius: cometEntryRadius,
      difficulty,
    });

    arcLength += Math.hypot(_workPosition.x - previousX, _workPosition.y - previousY);
    previousX = _workPosition.x;
    previousY = _workPosition.y;

    if (trajectoryOut && rawTrajectoryPointCount < maxRawPoints) {
      const writeOffset = rawTrajectoryPointCount * 3;
      _rawTrajectoryBuffer[writeOffset] = _workPosition.x;
      _rawTrajectoryBuffer[writeOffset + 1] = _workPosition.y;
      _rawTrajectoryBuffer[writeOffset + 2] = 0.5;
      rawTrajectoryPointCount++;
    }

    const sunRadius = timelineSnapshot.sunRadius;
    const sunDeltaX = _workPosition.x - APP_SUN_POS.x;
    const sunDeltaY = _workPosition.y - APP_SUN_POS.y;
    const sunDistanceSquared = sunDeltaX * sunDeltaX + sunDeltaY * sunDeltaY;
    const sunDistance = Math.sqrt(sunDistanceSquared);
    if (sunDistance < minSunDistance) {
      minSunDistance = sunDistance;
    }
    if (stepResult.crashedIntoPlanet || sunDistanceSquared < sunRadius * sunRadius) {
      crashed = true;
      break;
    }

    const portalPositionX = timelineSnapshot.portalPositionX;
    const portalPositionY = timelineSnapshot.portalPositionY;
    const portalDistance = timelineSnapshot.portalDistance;
    if (sunDistanceSquared > portalDistance * portalDistance * 7.84) {
      break;
    }

    // track closest approach to the preferred immediate destination for fallback safety
    if (preferredTargetIsPortal || nextPlanetIndex === null) {
      const distanceToPortal = Math.hypot(
        _workPosition.x - portalPositionX,
        _workPosition.y - portalPositionY,
      );
      if (distanceToPortal < closestApproachDistance) {
        closestApproachDistance = distanceToPortal;
        lastClosestX = _workPosition.x;
        lastClosestY = _workPosition.y;
      }
    } else {
      const nextPlanet = bodyClones[nextPlanetIndex];
      const distanceToNext = Math.hypot(
        _workPosition.x - nextPlanet.position.x,
        _workPosition.y - nextPlanet.position.y,
      );
      if (distanceToNext < closestApproachDistance) {
        closestApproachDistance = distanceToNext;
        lastClosestX = _workPosition.x;
        lastClosestY = _workPosition.y;
      }
    }

    // check target portal capture
    const portalDeltaX = _workPosition.x - portalPositionX;
    const portalDeltaY = _workPosition.y - portalPositionY;
    if (portalDeltaX * portalDeltaX + portalDeltaY * portalDeltaY < portalHitRadiusSquared) {
      // on Easy/locked orbits, passing through a Comet's Atmosphere traps the Spaceship before reaching the portal
      const isValidPortalRoute =
        !usedCometSlingshot || (demoSettings.useComets && difficulty.orbitStabilization < 0.8);
      if (!isValidPortalRoute) {
        crashed = true;
        break;
      }
      const skippedPlanetCount = Math.max(0, totalPlanets - sourcePlanetIndex);
      const isEarlyPortalSkip = sourcePlanetIndex < totalPlanets;
      const isPortalVisibleForSkip = params.isPortalVisible ?? true;
      const isAllowedByVisibility = !isEarlyPortalSkip || isPortalVisibleForSkip;
      const isAllowedBySkipStrategy =
        !isEarlyPortalSkip ||
        (demoSettings.skipStrategy !== 'off' &&
          (demoSettings.skipStrategy !== 'opportunistic' ||
            skippedPlanetCount <= DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS));
      const isAllowed = isAllowedByVisibility && isAllowedBySkipStrategy;
      const flightDuration = flightStep * simulationStep;
      const chordLength = Math.hypot(_workPosition.x - startX, _workPosition.y - startY);
      const trickMetrics = computeTrickStyleMetrics({
        flightStyle: demoSettings.flightStyle,
        flightDuration,
        captureDwellTime: DEMO_PLAYER_CAPTURE_VERIFY_TIME,
        arcLength,
        chordLength,
        startSunDistance,
        minSunDistance,
        previousOrbitDirection: 0,
        nextOrbitDirection: 0,
        sweptOrbitAngle: 0,
        minClearanceRatio: 0.5,
        skipAnnihilation,
        usedCometSlingshot,
      });
      const score = computeCandidateScore({
        targetType: 'portal',
        skippedPlanetCount,
        usedCometSlingshot,
        sweptOrbitAngle: candidate.sweptOrbitAngle,
        releaseDelay: candidate.releaseDelay,
        flightDuration,
        entryClearanceRatio: 0.5,
        captureDwellTime: DEMO_PLAYER_CAPTURE_VERIFY_TIME,
        arrivalAlignment: 1,
        orbitStabilization: difficulty.orbitStabilization,
        styleScore: trickMetrics.styleScore,
        demoSettings,
      });
      const trajectoryPointCount = trajectoryOut
        ? downsampleTrajectoryBuffer(_rawTrajectoryBuffer, rawTrajectoryPointCount, trajectoryOut)
        : 0;
      return {
        evaluation: {
          targetType: 'portal',
          targetPlanetIndex: null,
          skippedPlanetCount,
          usedCometSlingshot,
          // allow safe disallowed/off-screen early portal skips only as emergency rescue above fallback
          score: isAllowed ? score : -50000 - skippedPlanetCount * 1000,
          flightSteps: flightStep,
          flightDuration,
          closestApproachDistance: 0,
          entryClearanceRatio: 1,
          releasePositionX: candidate.positionX,
          releasePositionY: candidate.positionY,
          targetPositionX: portalPositionX,
          targetPositionY: portalPositionY,
          crashed: false,
          validRoute: isAllowed,
          isEmergencyRescue: !isAllowed,
          styleScore: trickMetrics.styleScore,
          styleTag: trickMetrics.styleTag,
          captureDwellTime: DEMO_PLAYER_CAPTURE_VERIFY_TIME,
          capturePhysicsTime: currentPhysicsTime,
          captureOrbitDirection: 0,
          captureSweptOrbitAngle: 0,
          captureExitedNaturally: false,
          captureFlybyStates: null,
        },
        trajectoryPointCount,
      };
    }

    // if currently slingshotting through a Comet Atmosphere, enforce exit time limit
    if (orbitingCometIndex !== null) {
      cometTimeSpent += simulationStep;
      cometOrbitAngle = stepResult.orbitAngle;
      cometOrbitDirection = stepResult.orbitDirection;
      cometCapturedSpeed = stepResult.capturedSpeed;
      cometOrbitRadius = stepResult.currentOrbitRadius ?? null;
      cometEntrySpeed = stepResult.entrySpeed ?? null;
      cometEntryRadius = stepResult.entryRadius ?? null;
      orbitingCometIndex = stepResult.orbitingPlanetIndex;
      if (cometTimeSpent > maxCometTime) {
        crashed = true;
        break;
      }
      continue;
    }

    // check Atmosphere capture
    const captureIndex = checkOrbitCapture(
      _workPosition,
      _workVelocity,
      bodyClones,
      _rolloutAnnihilatedSet,
    );
    if (captureIndex === null) {
      continue;
    }

    const capturedBody = bodyClones[captureIndex];
    if (capturedBody.isComet) {
      if (!demoSettings.useComets) {
        crashed = true;
        break;
      }
      // reject Comet slingshots when orbit stabilization locks the Spaceship inside the Atmosphere
      if (difficulty.orbitStabilization >= 0.8) {
        crashed = true;
        break;
      }
      // capturing a Comet auto-annihilates all remaining normal planets in the store
      for (let planetIndex = 1; planetIndex <= totalPlanets; planetIndex++) {
        _rolloutAnnihilatedSet.add(planetIndex);
      }
      // convert incoming world velocity into the Comet's local orbital frame for a kink-free slingshot
      convertVelocityToPlanetFrame(_workVelocity, capturedBody.velocity);
      orbitingCometIndex = captureIndex;
      cometOrbitAngle = null;
      cometOrbitDirection = 1;
      cometCapturedSpeed = null;
      cometOrbitRadius = null;
      cometEntrySpeed = null;
      cometEntryRadius = null;
      cometTimeSpent = 0;
      usedCometSlingshot = true;
      continue;
    }

    // ignore captures of planets behind or equal to source
    if (captureIndex <= sourcePlanetIndex) {
      continue;
    }

    // preserve capture coordinates before verifyPlanetCaptureSafety advances bodyClones
    const capturedPositionX = capturedBody.position.x;
    const capturedPositionY = capturedBody.position.y;
    // capturing captureIndex auto-annihilates all earlier planets in the store
    for (let earlierPlanetIndex = 1; earlierPlanetIndex < captureIndex; earlierPlanetIndex++) {
      _rolloutAnnihilatedSet.add(earlierPlanetIndex);
    }
    // convert incoming world velocity into the captured planet's local orbital frame
    convertVelocityToPlanetFrame(_workVelocity, capturedBody.velocity);
    const safetyCheck = verifyPlanetCaptureSafety(
      timeline,
      bodyClones,
      currentPhysicsTime,
      simulationStep,
      captureIndex,
      totalPlanets,
      level,
      difficulty,
      _rolloutAnnihilatedSet,
      recordFlybyStates,
    );
    if (!safetyCheck.safe) {
      crashed = true;
      break;
    }

    const skippedPlanetCount = Math.max(0, captureIndex - sourcePlanetIndex - 1);
    const isTargetVisible =
      skippedPlanetCount === 0 ||
      params.visiblePlanetIndices === undefined ||
      params.visiblePlanetIndices.has(captureIndex);
    const isAllowedBySkipStrategy =
      skippedPlanetCount === 0 ||
      (demoSettings.skipStrategy !== 'off' &&
        (demoSettings.skipStrategy !== 'opportunistic' ||
          skippedPlanetCount <= DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS));
    const isAllowed = isTargetVisible && isAllowedBySkipStrategy;
    const flightDuration = flightStep * simulationStep;
    const chordLength = Math.hypot(_workPosition.x - startX, _workPosition.y - startY);
    const trickMetrics = computeTrickStyleMetrics({
      flightStyle: demoSettings.flightStyle,
      flightDuration,
      captureDwellTime: safetyCheck.dwellTime,
      arcLength,
      chordLength,
      startSunDistance,
      minSunDistance,
      previousOrbitDirection: params.orbitDirection,
      nextOrbitDirection: safetyCheck.orbitDirection,
      sweptOrbitAngle: safetyCheck.sweptOrbitAngle,
      minClearanceRatio: safetyCheck.minClearanceRatio,
      skipAnnihilation,
      usedCometSlingshot: false,
    });
    const score = computeCandidateScore({
      targetType: 'planet',
      skippedPlanetCount,
      usedCometSlingshot: false,
      sweptOrbitAngle: candidate.sweptOrbitAngle,
      releaseDelay: candidate.releaseDelay,
      flightDuration,
      entryClearanceRatio: safetyCheck.minClearanceRatio,
      captureDwellTime: safetyCheck.dwellTime,
      arrivalAlignment: safetyCheck.arrivalAlignment,
      orbitStabilization: difficulty.orbitStabilization,
      styleScore: trickMetrics.styleScore,
      demoSettings,
    });
    const trajectoryPointCount = trajectoryOut
      ? downsampleTrajectoryBuffer(_rawTrajectoryBuffer, rawTrajectoryPointCount, trajectoryOut)
      : 0;

    return {
      evaluation: {
        targetType: 'planet',
        targetPlanetIndex: captureIndex,
        skippedPlanetCount,
        usedCometSlingshot: false,
        // allow safe disallowed/off-screen skipped planets only as emergency rescue above fallback
        score: isAllowed ? score : -50000 - skippedPlanetCount * 1000,
        flightSteps: flightStep,
        flightDuration,
        closestApproachDistance: 0,
        entryClearanceRatio: safetyCheck.minClearanceRatio,
        releasePositionX: candidate.positionX,
        releasePositionY: candidate.positionY,
        targetPositionX: capturedPositionX,
        targetPositionY: capturedPositionY,
        crashed: false,
        validRoute: isAllowed,
        isEmergencyRescue: !isAllowed,
        styleScore: trickMetrics.styleScore,
        styleTag: trickMetrics.styleTag,
        captureDwellTime: safetyCheck.dwellTime,
        capturePhysicsTime: currentPhysicsTime,
        captureOrbitDirection: safetyCheck.orbitDirection,
        captureSweptOrbitAngle: safetyCheck.sweptOrbitAngle,
        captureExitedNaturally: safetyCheck.exitedAtmosphereNaturally,
        captureFlybyStates: safetyCheck.flybyStates,
      },
      trajectoryPointCount,
    };
  }

  // fallback non-crashing score prioritizes closest approach to the intended target
  const fallbackScore = crashed
    ? -1000000 - closestApproachDistance
    : -100000 - closestApproachDistance * 10 - candidate.releaseDelay * 50;
  const trajectoryPointCount = trajectoryOut
    ? downsampleTrajectoryBuffer(_rawTrajectoryBuffer, rawTrajectoryPointCount, trajectoryOut)
    : 0;

  return {
    evaluation: {
      targetType: 'fallback',
      targetPlanetIndex: null,
      skippedPlanetCount: 0,
      usedCometSlingshot: false,
      score: fallbackScore,
      flightSteps: maxFlightSteps,
      flightDuration: maxFlightSteps * simulationStep,
      closestApproachDistance,
      entryClearanceRatio: 0,
      releasePositionX: candidate.positionX,
      releasePositionY: candidate.positionY,
      targetPositionX: lastClosestX,
      targetPositionY: lastClosestY,
      crashed,
      validRoute: false,
      isEmergencyRescue: false,
      styleScore: 0,
      styleTag: 'direct',
      captureDwellTime: 0,
      capturePhysicsTime: candidate.releaseDelay,
      captureOrbitDirection: 0,
      captureSweptOrbitAngle: 0,
      captureExitedNaturally: false,
      captureFlybyStates: null,
    },
    trajectoryPointCount,
  };
}

/**
 * Scores a valid trajectory candidate according to the active Demo Player options
 */
function computeCandidateScore(options: {
  targetType: 'planet' | 'portal';
  skippedPlanetCount: number;
  usedCometSlingshot: boolean;
  sweptOrbitAngle: number;
  releaseDelay: number;
  flightDuration: number;
  entryClearanceRatio: number;
  captureDwellTime: number;
  arrivalAlignment: number;
  orbitStabilization: number;
  styleScore: number;
  demoSettings: DemoPlayerSettings;
}): number {
  const {
    targetType,
    skippedPlanetCount,
    usedCometSlingshot,
    sweptOrbitAngle,
    releaseDelay,
    flightDuration,
    entryClearanceRatio,
    captureDwellTime,
    arrivalAlignment,
    orbitStabilization,
    styleScore,
    demoSettings,
  } = options;

  let score = 1000;

  if (demoSettings.skipStrategy === 'aggressive') {
    score += skippedPlanetCount * 6000;
    if (targetType === 'portal') {
      score += 8000;
    }
  } else if (demoSettings.skipStrategy === 'opportunistic') {
    score += skippedPlanetCount * 750;
    if (targetType === 'portal') {
      score += 1100;
    }
  } else {
    // skipStrategy === 'off': reward direct portal when at last planet, otherwise next planet
    if (skippedPlanetCount === 0) {
      score += 5000;
    } else {
      score -= 10000 * skippedPlanetCount;
    }
  }

  if (demoSettings.avoidFullOrbits) {
    if (sweptOrbitAngle < Math.PI * 2.05) {
      score += 2500;
    } else {
      score -= 4000;
    }
  }

  if (usedCometSlingshot && demoSettings.useComets) {
    score += 1800;
  }

  // penalize shallow outer-edge grazes on Normal/Hard that leave little steering margin
  if (targetType === 'planet' && orbitStabilization < 0.8) {
    if (captureDwellTime < DEMO_PLAYER_BEAM_MIN_DWELL_TIME) {
      score -= (DEMO_PLAYER_BEAM_MIN_DWELL_TIME - captureDwellTime) * 200000;
    }
    if (entryClearanceRatio > 0.85) {
      score -= (entryClearanceRatio - 0.85) * 20000;
    }
  }

  // reward sweet-spot Atmosphere entries (~50% depth), dwell time, and onward alignment on Normal/Hard
  const sweetSpotScore = Math.max(0, 1 - Math.abs(entryClearanceRatio - 0.5) * 1.6) * 900;
  const dwellBonus = orbitStabilization < 0.8 ? Math.min(captureDwellTime, 0.18) * 3000 : 0;
  const alignmentBonus = orbitStabilization < 0.8 ? arrivalAlignment * 2500 : 0;
  const trickBonus =
    demoSettings.flightStyle === 'stylish' && (targetType === 'planet' || usedCometSlingshot)
      ? Math.min(styleScore * 0.25, 450)
      : 0;
  score += sweetSpotScore + dwellBonus + alignmentBonus + trickBonus;
  score -= releaseDelay * 260;
  score -= flightDuration * 600;

  return score;
}

/**
 * Plans the optimal annihilation release time and target trajectory for the Demo Player
 *
 * Precomputes a solar system timeline once, scans candidate release points along the
 * predicted orbit, refines top peaks at fine resolution, runs a bounded full-level beam
 * search on Normal/Hard to avoid dead-ends and discover physically real visual tricks,
 * and populates outPlan in place without mutating live planet objects.
 * @param params - live spaceship, solar system, difficulty, and demo player parameters
 */
export function planDemoPlayerRelease(params: DemoPlayerPlanParams): DemoPlayerPlan {
  const outPlan = params.outPlan ?? createEmptyDemoPlayerPlan();
  const {
    spaceshipPosition,
    spaceshipVelocity,
    sourcePlanetIndex,
    totalPlanets,
    planets,
    annihilatedPlanets,
    sunRadius,
    sunGrowthRate,
    level,
    difficulty,
    demoSettings,
  } = params;

  const { timeline, bodyClones } = buildSolarSystemTimeline(
    planets,
    annihilatedPlanets,
    sunRadius,
    sunGrowthRate,
    params.sunMass,
  );

  const fineStep = Math.max(
    DEMO_PLAYER_FINE_SIM_STEP_MIN,
    Math.min(DEMO_PLAYER_FINE_SIM_STEP_MAX, params.fineSimulationStep ?? DEMO_PLAYER_FINE_SIM_STEP),
  );
  // simulate orbiting trajectory forward at live fine step
  const initialLookaheadAngle = demoSettings.avoidFullOrbits
    ? DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_SINGLE
    : DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_MULTI;
  const maxTimelinePhysicsTime = (timeline.stepCount - 1) * DEMO_PLAYER_TIMELINE_STEP;
  const maxOrbitTime = Math.min(
    maxTimelinePhysicsTime * 0.65,
    params.maxLookaheadTime ?? maxTimelinePhysicsTime * 0.65,
  );
  // never plan to keep orbiting past a predicted Comet impact on the orbited planet, because the
  // Spaceship would be ejected without a release (this also drops natural-exit hold plans that
  // would only resolve after the impact), so the release has to happen before the deadline
  const sourceImpactTime = timeline.cometImpactTimes[sourcePlanetIndex] ?? Number.POSITIVE_INFINITY;
  const orbitDeadlineTime = Number.isFinite(sourceImpactTime)
    ? Math.max(0, sourceImpactTime - DEMO_PLAYER_COMET_IMPACT_MARGIN)
    : Number.POSITIVE_INFINITY;
  let maxOrbitSteps = Math.max(1, Math.floor(Math.min(maxOrbitTime, orbitDeadlineTime) / fineStep));

  const orbitStates: OrbitReleaseCandidate[] = [];
  _workPosition.copy(spaceshipPosition);
  _workVelocity.copy(spaceshipVelocity);

  let orbitAngle = params.orbitAngle;
  let orbitDirection = params.orbitDirection;
  let capturedSpeed = params.capturedSpeed;
  let currentOrbitRadius = params.currentOrbitRadius;
  let entrySpeed = params.entrySpeed;
  let entryRadius = params.entryRadius;
  let cumulativeAngle = 0;
  let previousLocalAngle =
    orbitAngle ??
    Math.atan2(
      spaceshipPosition.y - planets[sourcePlanetIndex].position.y,
      spaceshipPosition.x - planets[sourcePlanetIndex].position.x,
    );
  let lastScannedStepIndex = 0;
  let orbitSimulationStopped = false;
  let orbitEndedInCrash = false;
  let naturalExitCandidate: OrbitReleaseCandidate | null = null;

  // include immediate release candidate at time 0
  orbitStates.push({
    timelineStep: 0,
    releaseDelay: 0,
    sweptOrbitAngle: 0,
    positionX: _workPosition.x,
    positionY: _workPosition.y,
    velocityX: _workVelocity.x,
    velocityY: _workVelocity.y,
  });

  const advanceOrbitScanToAngle = (targetAngleLimit: number) => {
    while (
      lastScannedStepIndex < maxOrbitSteps &&
      !orbitSimulationStopped &&
      cumulativeAngle < targetAngleLimit
    ) {
      lastScannedStepIndex++;
      const currentPhysicsTime = lastScannedStepIndex * fineStep;
      const timelineSnapshot = applyInterpolatedTimelineStep(
        timeline,
        bodyClones,
        currentPhysicsTime,
      );
      const stepResult = calculateNextState({
        currentPos: _workPosition,
        currentVel: _workVelocity,
        dt: fineStep,
        planets: bodyClones,
        orbitingPlanetIndex: sourcePlanetIndex,
        annihilatedPlanets,
        lastAnnihilatedPlanetIndex: null,
        level,
        orbitAngle,
        orbitDirection,
        capturedSpeed,
        currentOrbitRadius,
        steeringPlanetIndex: null,
        entrySpeed,
        entryRadius,
        difficulty,
      });

      if (stepResult.crashedIntoPlanet) {
        orbitSimulationStopped = true;
        orbitEndedInCrash = true;
        break;
      }

      if (stepResult.orbitingPlanetIndex === null) {
        orbitSimulationStopped = true;
        // record exact post-exit state so holdRelease matches verifyPlanetCaptureSafety
        naturalExitCandidate = {
          timelineStep: lastScannedStepIndex,
          releaseDelay: currentPhysicsTime,
          sweptOrbitAngle: cumulativeAngle,
          positionX: _workPosition.x,
          positionY: _workPosition.y,
          velocityX: _workVelocity.x,
          velocityY: _workVelocity.y,
        };
        break;
      }

      const sunRadiusAtStep = timelineSnapshot.sunRadius;
      const sunDistanceSquared =
        (_workPosition.x - APP_SUN_POS.x) * (_workPosition.x - APP_SUN_POS.x) +
        (_workPosition.y - APP_SUN_POS.y) * (_workPosition.y - APP_SUN_POS.y);
      if (sunDistanceSquared < sunRadiusAtStep * sunRadiusAtStep) {
        orbitSimulationStopped = true;
        orbitEndedInCrash = true;
        break;
      }

      const currentLocalAngle = stepResult.orbitAngle ?? previousLocalAngle;
      let deltaAngle = currentLocalAngle - previousLocalAngle;
      if (deltaAngle > Math.PI) {
        deltaAngle -= Math.PI * 2;
      } else if (deltaAngle < -Math.PI) {
        deltaAngle += Math.PI * 2;
      }
      cumulativeAngle += Math.abs(deltaAngle);
      previousLocalAngle = currentLocalAngle;

      orbitAngle = stepResult.orbitAngle;
      orbitDirection = stepResult.orbitDirection;
      capturedSpeed = stepResult.capturedSpeed;
      currentOrbitRadius = stepResult.currentOrbitRadius ?? null;
      entrySpeed = stepResult.entrySpeed ?? null;
      entryRadius = stepResult.entryRadius ?? null;

      orbitStates.push({
        timelineStep: lastScannedStepIndex,
        releaseDelay: currentPhysicsTime,
        sweptOrbitAngle: cumulativeAngle,
        positionX: _workPosition.x,
        positionY: _workPosition.y,
        velocityX: _workVelocity.x,
        velocityY: _workVelocity.y,
      });
    }
  };

  advanceOrbitScanToAngle(initialLookaheadAngle);

  // trim trailing orbit states when the scan ended in a crash to avoid 1-frame-before-impact releases
  if (orbitEndedInCrash && orbitStates.length > DEMO_PLAYER_ORBIT_CRASH_MARGIN_STEPS + 1) {
    orbitStates.length -= DEMO_PLAYER_ORBIT_CRASH_MARGIN_STEPS;
  }

  const fineEvaluationMap = new Map<number, RolloutEvaluation>();
  // evaluate angle-paced coarse candidates (~2.6 deg spacing) or every state at fine step for short flybys
  const evaluateCoarseRange = (startIndex: number) => {
    const results: Array<{ stateIndex: number; evaluation: RolloutEvaluation }> = [];
    const useDirectFinePass = orbitStates.length <= DEMO_PLAYER_DIRECT_FINE_ORBIT_THRESHOLD;
    if (useDirectFinePass) {
      for (let stateIndex = startIndex; stateIndex < orbitStates.length; stateIndex++) {
        const { evaluation } = evaluateReleaseCandidate(
          orbitStates[stateIndex],
          timeline,
          bodyClones,
          params,
          fineStep,
        );
        fineEvaluationMap.set(stateIndex, evaluation);
        results.push({ stateIndex, evaluation });
      }
      return results;
    }
    let lastSampledAngle = startIndex > 0 ? orbitStates[startIndex - 1].sweptOrbitAngle : -Infinity;
    for (let stateIndex = startIndex; stateIndex < orbitStates.length; stateIndex++) {
      const candidate = orbitStates[stateIndex];
      const isLastState = stateIndex === orbitStates.length - 1;
      if (
        stateIndex === startIndex ||
        isLastState ||
        candidate.sweptOrbitAngle - lastSampledAngle >= DEMO_PLAYER_COARSE_ANGLE_STEP
      ) {
        lastSampledAngle = candidate.sweptOrbitAngle;
        const { evaluation } = evaluateReleaseCandidate(
          candidate,
          timeline,
          bodyClones,
          params,
          DEMO_PLAYER_COARSE_SIM_STEP,
        );
        results.push({ stateIndex, evaluation });
      }
    }
    return results;
  };

  const coarseResults = evaluateCoarseRange(0);
  let hasAnyValidCoarseRoute = coarseResults.some((item) => item.evaluation.validRoute);
  let expandedSecondOrbit = false;

  if (
    !hasAnyValidCoarseRoute &&
    demoSettings.avoidFullOrbits &&
    params.maxLookaheadTime === undefined
  ) {
    const secondOrbitStart = orbitStates.length;
    advanceOrbitScanToAngle(DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_MULTI);
    if (orbitStates.length > secondOrbitStart) {
      expandedSecondOrbit = true;
      const extraResults = evaluateCoarseRange(secondOrbitStart);
      for (const item of extraResults) {
        coarseResults.push(item);
        if (item.evaluation.validRoute) {
          hasAnyValidCoarseRoute = true;
        }
      }
    }
  }

  // if zero valid routes exist before the preferred Comet-impact margin, retry up to a tighter margin
  if (!hasAnyValidCoarseRoute && Number.isFinite(sourceImpactTime) && !orbitSimulationStopped) {
    const emergencyDeadlineTime = Math.max(
      0,
      sourceImpactTime - DEMO_PLAYER_COMET_IMPACT_EMERGENCY_MARGIN,
    );
    const emergencyMaxOrbitSteps = Math.max(
      maxOrbitSteps,
      Math.floor(Math.min(maxOrbitTime, emergencyDeadlineTime) / fineStep),
    );
    if (emergencyMaxOrbitSteps > maxOrbitSteps) {
      maxOrbitSteps = emergencyMaxOrbitSteps;
      const emergencyStart = orbitStates.length;
      advanceOrbitScanToAngle(
        expandedSecondOrbit ? DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_MULTI : initialLookaheadAngle,
      );
      // trim trailing states if the extended scan ended in a crash
      if (
        orbitEndedInCrash &&
        orbitStates.length > Math.max(emergencyStart, DEMO_PLAYER_ORBIT_CRASH_MARGIN_STEPS + 1)
      ) {
        orbitStates.length -= Math.min(
          DEMO_PLAYER_ORBIT_CRASH_MARGIN_STEPS,
          orbitStates.length - emergencyStart,
        );
      }
      if (orbitStates.length > emergencyStart) {
        const emergencyResults = evaluateCoarseRange(emergencyStart);
        for (const item of emergencyResults) {
          coarseResults.push(item);
          if (item.evaluation.validRoute) {
            hasAnyValidCoarseRoute = true;
          }
        }
      }
    }
  }

  const refineCoarsePeaks = (
    resultsToPickFrom: Array<{ stateIndex: number; evaluation: RolloutEvaluation }>,
  ) => {
    // label contiguous valid coarse windows so opposite-side entries (split by a crash/miss gap)
    // are both eligible for fine refinement even when closer than refineHalfWindow
    const windowIdByStateIndex = new Map<number, number>();
    let nextWindowId = 1;
    let inValidWindow = false;
    let previousTargetPlanetIndex: number | null = null;
    for (const item of resultsToPickFrom) {
      if (item.evaluation.validRoute) {
        if (!inValidWindow || item.evaluation.targetPlanetIndex !== previousTargetPlanetIndex) {
          nextWindowId++;
          inValidWindow = true;
          previousTargetPlanetIndex = item.evaluation.targetPlanetIndex;
        }
        windowIdByStateIndex.set(item.stateIndex, nextWindowId);
      } else {
        inValidWindow = false;
        previousTargetPlanetIndex = null;
      }
    }

    const sorted = [...resultsToPickFrom].sort(
      (left, right) => right.evaluation.score - left.evaluation.score,
    );
    const averageSpacing =
      resultsToPickFrom.length > 1
        ? Math.max(1, Math.round(orbitStates.length / resultsToPickFrom.length))
        : 10;
    const refineHalfWindow = Math.min(Math.max(averageSpacing + 2, 10), 20);

    const pickedPeaks: number[] = [];
    const pickedWindowIds = new Set<number>();
    for (const item of sorted) {
      if (pickedPeaks.length >= DEMO_PLAYER_COARSE_PEAK_COUNT) {
        break;
      }
      const itemWindowId = windowIdByStateIndex.get(item.stateIndex);
      const isDistinctValidWindow =
        itemWindowId !== undefined && !pickedWindowIds.has(itemWindowId);
      const isFar = pickedPeaks.every(
        (existingIndex) => Math.abs(existingIndex - item.stateIndex) >= refineHalfWindow,
      );
      if (isDistinctValidWindow || isFar) {
        pickedPeaks.push(item.stateIndex);
        if (itemWindowId !== undefined) {
          pickedWindowIds.add(itemWindowId);
        }
      }
    }
    if (pickedPeaks.length === 0) {
      pickedPeaks.push(0);
    }

    for (const peakIndex of pickedPeaks) {
      const refineStart = Math.max(0, peakIndex - refineHalfWindow);
      const refineEnd = Math.min(orbitStates.length - 1, peakIndex + refineHalfWindow);
      for (let stateIndex = refineStart; stateIndex <= refineEnd; stateIndex++) {
        if (fineEvaluationMap.has(stateIndex)) {
          continue;
        }
        const { evaluation } = evaluateReleaseCandidate(
          orbitStates[stateIndex],
          timeline,
          bodyClones,
          params,
          fineStep,
        );
        fineEvaluationMap.set(stateIndex, evaluation);
      }
    }
    return pickedPeaks;
  };

  let selectedPeakIndices = refineCoarsePeaks(coarseResults);

  // collect distinct valid fine windows and pick the best robust root candidates
  const collectFineWindowsAndRoots = () => {
    const sortedFine = Array.from(fineEvaluationMap.entries())
      .sort((left, right) => left[0] - right[0])
      .map(([stateIndex, evaluation]) => ({ stateIndex, evaluation }));

    let bestCandidateIndex = selectedPeakIndices[0] ?? 0;
    let bestWindowScore = -Infinity;
    let bestWindowWidth = 0;
    let bestRescueIndex = selectedPeakIndices[0] ?? 0;
    let bestRescueScore = -Infinity;
    let bestRescueWindowWidth = 0;
    let bestFallbackIndex = selectedPeakIndices[0] ?? 0;
    let bestFallbackScore = -Infinity;
    const windowSeeds: Array<{
      stateIndex: number;
      windowWidth: number;
      baseScore: number;
      stabilityScore: number;
    }> = [];
    const rescueSeeds: Array<{
      stateIndex: number;
      windowWidth: number;
      baseScore: number;
      stabilityScore: number;
    }> = [];

    let groupStart = 0;
    while (groupStart < sortedFine.length) {
      const firstItem = sortedFine[groupStart];
      if (firstItem.evaluation.score > bestFallbackScore) {
        bestFallbackScore = firstItem.evaluation.score;
        bestFallbackIndex = firstItem.stateIndex;
      }

      if (!firstItem.evaluation.validRoute && !firstItem.evaluation.isEmergencyRescue) {
        groupStart++;
        continue;
      }

      const isRescueGroup = firstItem.evaluation.isEmergencyRescue;
      let groupEnd = groupStart;
      while (groupEnd + 1 < sortedFine.length) {
        const nextItem = sortedFine[groupEnd + 1];
        if (nextItem.evaluation.score > bestFallbackScore) {
          bestFallbackScore = nextItem.evaluation.score;
          bestFallbackIndex = nextItem.stateIndex;
        }
        const matchesGroupKind = isRescueGroup
          ? nextItem.evaluation.isEmergencyRescue
          : nextItem.evaluation.validRoute;
        if (
          nextItem.stateIndex === sortedFine[groupEnd].stateIndex + 1 &&
          matchesGroupKind &&
          nextItem.evaluation.targetType === firstItem.evaluation.targetType &&
          nextItem.evaluation.targetPlanetIndex === firstItem.evaluation.targetPlanetIndex
        ) {
          groupEnd++;
        } else {
          break;
        }
      }

      const groupLength = groupEnd - groupStart + 1;
      if (isRescueGroup) {
        // center inside contiguous emergency rescue windows without enforcing skip width minimums
        const centerIndex = Math.floor((groupStart + groupEnd) / 2);
        const centerItem = sortedFine[centerIndex];
        const rescueStabilityScore = centerItem.evaluation.score + Math.min(groupLength, 20) * 180;
        rescueSeeds.push({
          stateIndex: centerItem.stateIndex,
          windowWidth: groupLength,
          baseScore: centerItem.evaluation.score,
          stabilityScore: rescueStabilityScore,
        });
        if (rescueStabilityScore > bestRescueScore) {
          bestRescueScore = rescueStabilityScore;
          bestRescueIndex = centerItem.stateIndex;
          bestRescueWindowWidth = groupLength;
        }
        groupStart = groupEnd + 1;
        continue;
      }

      const minReleaseDelay = params.minReleaseDelay ?? 0;
      let effectiveGroupStart = groupStart;
      if (minReleaseDelay > 0) {
        let firstExecutableOffset = -1;
        for (let sampleOffset = groupStart; sampleOffset <= groupEnd; sampleOffset++) {
          if (orbitStates[sortedFine[sampleOffset].stateIndex].releaseDelay >= minReleaseDelay) {
            firstExecutableOffset = sampleOffset;
            break;
          }
        }
        if (firstExecutableOffset === -1) {
          // demote windows that expire before async worker latency to rescueSeeds
          const centerIndex = Math.floor((groupStart + groupEnd) / 2);
          const centerItem = sortedFine[centerIndex];
          const earlyRescueStabilityScore =
            centerItem.evaluation.score + Math.min(groupLength, 20) * 180;
          rescueSeeds.push({
            stateIndex: centerItem.stateIndex,
            windowWidth: groupLength,
            baseScore: centerItem.evaluation.score,
            stabilityScore: earlyRescueStabilityScore,
          });
          if (earlyRescueStabilityScore > bestRescueScore) {
            bestRescueScore = earlyRescueStabilityScore;
            bestRescueIndex = centerItem.stateIndex;
            bestRescueWindowWidth = groupLength;
          }
          groupStart = groupEnd + 1;
          continue;
        }
        effectiveGroupStart = firstExecutableOffset;
      }

      const effectiveGroupLength = groupEnd - effectiveGroupStart + 1;
      const isSkipWindow = firstItem.evaluation.skippedPlanetCount > 0;
      const meetsSkipWidth =
        !isSkipWindow || effectiveGroupLength >= DEMO_PLAYER_SKIP_MIN_WINDOW_WIDTH;

      if (meetsSkipWidth) {
        const centerIndex = Math.floor((effectiveGroupStart + groupEnd) / 2);
        const centerItem = sortedFine[centerIndex];
        const narrowWindowPenalty =
          effectiveGroupLength === 1 ? 14000 : effectiveGroupLength === 2 ? 2000 : 0;
        const stabilityScore =
          centerItem.evaluation.score +
          Math.min(effectiveGroupLength, 20) * 180 -
          narrowWindowPenalty;
        windowSeeds.push({
          stateIndex: centerItem.stateIndex,
          windowWidth: effectiveGroupLength,
          baseScore: centerItem.evaluation.score,
          stabilityScore,
        });

        // seed both entry sides (CW vs CCW) on Normal/Hard so beam search explores opposite flyby bends
        if (difficulty.orbitStabilization < 0.8) {
          if (effectiveGroupLength === 2) {
            const startItem = sortedFine[effectiveGroupStart];
            const endItem = sortedFine[groupEnd];
            windowSeeds.push({
              stateIndex: startItem.stateIndex,
              windowWidth: effectiveGroupLength,
              baseScore: startItem.evaluation.score,
              stabilityScore: stabilityScore - 80,
            });
            windowSeeds.push({
              stateIndex: endItem.stateIndex,
              windowWidth: effectiveGroupLength,
              baseScore: endItem.evaluation.score,
              stabilityScore: stabilityScore - 80,
            });
          } else if (effectiveGroupLength >= 3) {
            const startItem = sortedFine[effectiveGroupStart];
            const endItem = sortedFine[groupEnd];
            windowSeeds.push({
              stateIndex: startItem.stateIndex,
              windowWidth: effectiveGroupLength,
              baseScore: startItem.evaluation.score,
              stabilityScore: stabilityScore - 80,
            });
            windowSeeds.push({
              stateIndex: endItem.stateIndex,
              windowWidth: effectiveGroupLength,
              baseScore: endItem.evaluation.score,
              stabilityScore: stabilityScore - 80,
            });
          }
        }

        // add interior left/right samples of wide windows so beam search explores multiple entry angles
        if (effectiveGroupLength >= 5) {
          const leftInterior = sortedFine[Math.floor((effectiveGroupStart + centerIndex) / 2)];
          const rightInterior = sortedFine[Math.floor((centerIndex + groupEnd) / 2)];
          windowSeeds.push({
            stateIndex: leftInterior.stateIndex,
            windowWidth: effectiveGroupLength,
            baseScore: leftInterior.evaluation.score,
            stabilityScore: stabilityScore - 50,
          });
          windowSeeds.push({
            stateIndex: rightInterior.stateIndex,
            windowWidth: effectiveGroupLength,
            baseScore: rightInterior.evaluation.score,
            stabilityScore: stabilityScore - 50,
          });
        }

        if (stabilityScore > bestWindowScore) {
          bestWindowScore = stabilityScore;
          bestCandidateIndex = centerItem.stateIndex;
          bestWindowWidth = effectiveGroupLength;
        }
      } else {
        // keep narrow valid skip windows as rescue candidates so dead-end sequential hops can be rescued
        const centerIndex = Math.floor((effectiveGroupStart + groupEnd) / 2);
        const centerItem = sortedFine[centerIndex];
        const narrowRescueStabilityScore =
          centerItem.evaluation.score + Math.min(effectiveGroupLength, 20) * 180;
        rescueSeeds.push({
          stateIndex: centerItem.stateIndex,
          windowWidth: effectiveGroupLength,
          baseScore: centerItem.evaluation.score,
          stabilityScore: narrowRescueStabilityScore,
        });
        if (narrowRescueStabilityScore > bestRescueScore) {
          bestRescueScore = narrowRescueStabilityScore;
          bestRescueIndex = centerItem.stateIndex;
          bestRescueWindowWidth = effectiveGroupLength;
        }
      }

      groupStart = groupEnd + 1;
    }

    if (bestWindowScore === -Infinity) {
      if (bestRescueScore > -Infinity) {
        // promote emergency rescue candidates only when zero normal allowed routes exist
        bestCandidateIndex = bestRescueIndex;
        bestWindowWidth = bestRescueWindowWidth;
        windowSeeds.push(...rescueSeeds);
      } else {
        bestCandidateIndex = bestFallbackIndex;
      }
    }

    windowSeeds.sort((left, right) => right.stabilityScore - left.stabilityScore);
    rescueSeeds.sort((left, right) => right.stabilityScore - left.stabilityScore);
    return {
      sortedFine,
      bestCandidateIndex,
      bestWindowWidth,
      hasValidWindow: bestWindowScore > -Infinity,
      windowSeeds,
      rescueSeeds,
    };
  };

  let fineSummary = collectFineWindowsAndRoots();
  let winningCandidateIndex = fineSummary.bestCandidateIndex;
  let winningWindowWidth = fineSummary.bestWindowWidth;
  let winningHoldRelease = false;
  let chainReachesPortal = false;
  let chainDepth = fineSummary.hasValidWindow ? 1 : 0;
  let winningStyleTag = 'direct';

  const shouldRunBeamSearch =
    difficulty.orbitStabilization < 0.8 && sourcePlanetIndex < totalPlanets;
  if (
    shouldRunBeamSearch &&
    (fineSummary.windowSeeds.length > 0 || naturalExitCandidate !== null)
  ) {
    const buildBeamRoots = (
      seeds: Array<{ stateIndex: number; windowWidth: number; baseScore: number }>,
    ): BeamRootSeed[] => {
      const roots: BeamRootSeed[] = [];
      const seenStateIndices = new Set<number>();
      for (const seed of seeds) {
        if (roots.length >= DEMO_PLAYER_BEAM_WIDTH) {
          break;
        }
        if (seenStateIndices.has(seed.stateIndex)) {
          continue;
        }
        seenStateIndices.add(seed.stateIndex);
        const { evaluation } = evaluateReleaseCandidate(
          orbitStates[seed.stateIndex],
          timeline,
          bodyClones,
          params,
          fineStep,
          undefined,
          false,
          true,
        );
        if (!evaluation.validRoute && !evaluation.isEmergencyRescue) {
          continue;
        }
        roots.push({
          rootStateIndex: seed.stateIndex,
          rootHoldRelease: false,
          rootReleaseDelay: orbitStates[seed.stateIndex].releaseDelay,
          rootWindowWidth: seed.windowWidth,
          rootBaseScore: seed.baseScore,
          rootEvaluation: evaluation,
        });
      }

      // also allow natural hyperbolic exit without annihilation as a beam root
      if (naturalExitCandidate) {
        const exitIndex = orbitStates.length - 1;
        const { evaluation: exitEvaluation } = evaluateReleaseCandidate(
          naturalExitCandidate,
          timeline,
          bodyClones,
          params,
          fineStep,
          undefined,
          true,
          true,
        );
        // long natural-exit coasts are only acceptable when no other root exists
        const exceedsHoldFlightCap =
          exitEvaluation.flightDuration > DEMO_PLAYER_HOLD_MAX_FLIGHT_TIME;
        if (
          (exitEvaluation.validRoute || exitEvaluation.isEmergencyRescue) &&
          !(exceedsHoldFlightCap && roots.length > 0)
        ) {
          roots.push({
            rootStateIndex: exitIndex,
            rootHoldRelease: true,
            rootReleaseDelay: naturalExitCandidate.releaseDelay,
            // conservative width because natural exits cannot be pre-release timing-refined
            rootWindowWidth: 2,
            rootBaseScore: exitEvaluation.score,
            rootEvaluation: exitEvaluation,
          });
        }
      }
      return roots;
    };

    let beamRoots = buildBeamRoots(fineSummary.windowSeeds);
    let beamResult =
      beamRoots.length > 0 ? runFullLevelBeamSearch(timeline, bodyClones, beamRoots, params) : null;

    // if Orbit 1 beam search found no complete portal chain, expand to Orbit 2 and re-solve
    if (
      !beamResult?.outcomes[beamResult.bestRootArrayIndex].chainReachesPortal &&
      !expandedSecondOrbit &&
      demoSettings.avoidFullOrbits &&
      params.maxLookaheadTime === undefined
    ) {
      const secondOrbitStart = orbitStates.length;
      advanceOrbitScanToAngle(DEMO_PLAYER_ORBIT_MAX_LOOKAHEAD_MULTI);
      if (orbitStates.length > secondOrbitStart) {
        expandedSecondOrbit = true;
        const extraCoarse = evaluateCoarseRange(secondOrbitStart);
        for (const item of extraCoarse) {
          coarseResults.push(item);
        }
        selectedPeakIndices = refineCoarsePeaks(extraCoarse);
        fineSummary = collectFineWindowsAndRoots();
        beamRoots = buildBeamRoots(fineSummary.windowSeeds);
        if (beamRoots.length > 0) {
          beamResult = runFullLevelBeamSearch(timeline, bodyClones, beamRoots, params);
        }
      }
    }

    if (beamResult && beamRoots.length > 0) {
      const winningRoot = beamRoots[beamResult.bestRootArrayIndex];
      const winningOutcome = beamResult.outcomes[beamResult.bestRootArrayIndex];
      winningCandidateIndex = winningRoot.rootStateIndex;
      winningWindowWidth = winningRoot.rootWindowWidth;
      winningHoldRelease = winningRoot.rootHoldRelease;
      chainReachesPortal = winningOutcome.chainReachesPortal;
      chainDepth = winningOutcome.maxChainDepth;
      winningStyleTag = winningOutcome.bestStyleTag;
    }

    // allow strategy-compliant rescues over non-portal depth-2+ chains only if they reach the portal
    const hasViableNormalContinuation = fineSummary.hasValidWindow && chainDepth >= 2;
    if (
      !chainReachesPortal &&
      fineSummary.rescueSeeds.length > 0 &&
      (demoSettings.skipStrategy !== 'off' || !fineSummary.hasValidWindow)
    ) {
      // when a valid normal route exists, only allow executable strategy-compliant rescues
      const minReleaseDelay = params.minReleaseDelay ?? 0;
      const eligibleRescueSeeds = fineSummary.hasValidWindow
        ? fineSummary.rescueSeeds.filter((seed) => {
            const candidateDelay = orbitStates[seed.stateIndex]?.releaseDelay ?? 0;
            if (minReleaseDelay > 0 && candidateDelay < minReleaseDelay) {
              return false;
            }
            if (demoSettings.skipStrategy === 'opportunistic') {
              const seedEvaluation = fineEvaluationMap.get(seed.stateIndex);
              return (
                seedEvaluation !== undefined &&
                seedEvaluation.skippedPlanetCount <= DEMO_PLAYER_OPPORTUNISTIC_MAX_SKIPS
              );
            }
            return true;
          })
        : fineSummary.rescueSeeds;
      const rescueRoots = buildBeamRoots(eligibleRescueSeeds);
      if (rescueRoots.length > 0) {
        const rescueBeamResult = runFullLevelBeamSearch(timeline, bodyClones, rescueRoots, params);
        const rescueOutcome = rescueBeamResult.outcomes[rescueBeamResult.bestRootArrayIndex];
        // never override a viable depth-2+ normal chain with a non-portal rescue
        const shouldAdoptRescue = hasViableNormalContinuation
          ? rescueOutcome.chainReachesPortal
          : rescueOutcome.chainReachesPortal || rescueOutcome.maxChainDepth > chainDepth;
        if (shouldAdoptRescue) {
          const winningRescueRoot = rescueRoots[rescueBeamResult.bestRootArrayIndex];
          winningCandidateIndex = winningRescueRoot.rootStateIndex;
          winningWindowWidth = winningRescueRoot.rootWindowWidth;
          winningHoldRelease = winningRescueRoot.rootHoldRelease;
          chainReachesPortal = rescueOutcome.chainReachesPortal;
          chainDepth = rescueOutcome.maxChainDepth;
          winningStyleTag = rescueOutcome.bestStyleTag;
        }
      }
    }
  }

  // re-evaluate the winning candidate at fine step to record its complete downsampled trajectory
  const winningCandidate =
    winningHoldRelease && naturalExitCandidate
      ? naturalExitCandidate
      : (orbitStates[winningCandidateIndex] ?? orbitStates[0]);
  let { evaluation: finalEvaluation, trajectoryPointCount } = evaluateReleaseCandidate(
    winningCandidate,
    timeline,
    bodyClones,
    params,
    fineStep,
    outPlan.trajectoryPoints,
    winningHoldRelease,
  );

  // only check 1-hop natural exit here when beam search did not run or found no valid route
  if (
    !winningHoldRelease &&
    (!shouldRunBeamSearch || !finalEvaluation.validRoute) &&
    difficulty.orbitStabilization < 0.8 &&
    naturalExitCandidate
  ) {
    const slingshotResult = evaluateReleaseCandidate(
      naturalExitCandidate,
      timeline,
      bodyClones,
      params,
      fineStep,
      undefined,
      true,
    );
    const shouldHoldSlingshot =
      (slingshotResult.evaluation.validRoute &&
        (!finalEvaluation.validRoute ||
          (slingshotResult.evaluation.flightDuration <= 0.55 &&
            slingshotResult.evaluation.score > finalEvaluation.score))) ||
      (slingshotResult.evaluation.isEmergencyRescue &&
        !finalEvaluation.validRoute &&
        (!finalEvaluation.isEmergencyRescue ||
          slingshotResult.evaluation.score > finalEvaluation.score));
    if (shouldHoldSlingshot) {
      const recordedSlingshot = evaluateReleaseCandidate(
        naturalExitCandidate,
        timeline,
        bodyClones,
        params,
        fineStep,
        outPlan.trajectoryPoints,
        true,
      );
      finalEvaluation = recordedSlingshot.evaluation;
      trajectoryPointCount = recordedSlingshot.trajectoryPointCount;
      winningHoldRelease = true;
      winningStyleTag = recordedSlingshot.evaluation.styleTag;
    }
  }

  if (finalEvaluation.targetType === 'portal' && finalEvaluation.validRoute) {
    chainReachesPortal = true;
    chainDepth = Math.max(chainDepth, 1);
  }
  if (winningStyleTag === 'direct' && finalEvaluation.styleTag !== 'direct') {
    winningStyleTag = finalEvaluation.styleTag;
  }

  outPlan.active = true;
  outPlan.hasReleased = false;
  outPlan.hasRefined = false;
  outPlan.holdRelease = winningHoldRelease;
  outPlan.sourcePlanetIndex = sourcePlanetIndex;
  outPlan.releaseDelay = winningHoldRelease ? Infinity : winningCandidate.releaseDelay;
  outPlan.releaseTickOffset = winningHoldRelease ? Infinity : winningCandidateIndex;
  outPlan.elapsedPhysicsTime = 0;
  outPlan.targetType = finalEvaluation.targetType;
  outPlan.targetPlanetIndex = finalEvaluation.targetPlanetIndex;
  outPlan.skippedPlanetCount = finalEvaluation.skippedPlanetCount;
  outPlan.usedCometSlingshot = finalEvaluation.usedCometSlingshot;
  outPlan.chainReachesPortal = chainReachesPortal;
  outPlan.chainDepth = chainDepth;
  outPlan.styleTag = winningStyleTag;
  outPlan.releasePositionX = finalEvaluation.releasePositionX;
  outPlan.releasePositionY = finalEvaluation.releasePositionY;
  outPlan.releaseVelocityX = winningCandidate.velocityX;
  outPlan.releaseVelocityY = winningCandidate.velocityY;
  outPlan.targetPositionX = finalEvaluation.targetPositionX;
  outPlan.targetPositionY = finalEvaluation.targetPositionY;
  outPlan.trajectoryPointCount = trajectoryPointCount;

  if (params.collectDiagnostics) {
    let coarseValidCount = 0;
    for (const item of coarseResults) {
      if (item.evaluation.validRoute) {
        coarseValidCount++;
      }
    }
    const sortedCoarseResults = [...coarseResults].sort(
      (left, right) => right.evaluation.score - left.evaluation.score,
    );
    const topCoarseCandidates = sortedCoarseResults.slice(0, 3).map((item) => {
      const candidate = orbitStates[item.stateIndex];
      return {
        targetType: item.evaluation.targetType,
        targetPlanetIndex: item.evaluation.targetPlanetIndex,
        skippedPlanetCount: item.evaluation.skippedPlanetCount,
        releaseDelay: Number(candidate.releaseDelay.toFixed(4)),
        sweptOrbitAngleDeg: Number(((candidate.sweptOrbitAngle * 180) / Math.PI).toFixed(1)),
        score: Number(item.evaluation.score.toFixed(1)),
        validRoute: item.evaluation.validRoute,
        crashed: item.evaluation.crashed,
        closestApproachDistance: Number(item.evaluation.closestApproachDistance.toFixed(2)),
      };
    });
    outPlan.lastDiagnostics = {
      coarseSampleCount: coarseResults.length,
      coarseValidCount,
      expandedSecondOrbit,
      orbitStateCount: orbitStates.length,
      fineEvaluatedCount: fineSummary.sortedFine.length,
      winningWindowWidth,
      fineSimulationStep: fineStep,
      topCoarseCandidates,
    };
  } else {
    outPlan.lastDiagnostics = undefined;
  }

  return outPlan;
}
