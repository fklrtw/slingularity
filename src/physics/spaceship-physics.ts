/**
 * Spaceship movement integration and unified continuous orbital capture logic.
 * Made with the help of Gemini.
 */
import { Vector3 } from 'three';
import { APP_SUN_POS } from '../app.config';
import { DIFFICULTY_PRESETS, type DifficultyParameters } from '../difficulty.config';
import type { CelestialBodyData } from '../entities/planet';
import {
  PLANETS_ATMOSPHERIC_DRAG_FACTOR,
  PLANETS_ATMOSPHERIC_DRAG_REFERENCE_DEPTH,
} from '../entities/planet.config';
import { PORTALS_PORTAL_DIST_OFFSET, PORTALS_PORTAL_SIZE } from '../entities/portal.config';
import {
  SOLAR_SYSTEM_ANNIHILATION_BOOST_MULTIPLIER,
  SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT,
  SOLAR_SYSTEM_GRAVITY_FALLOFF_EXPONENT,
  SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR,
  SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR,
  SOLAR_SYSTEM_PLANET_OMEGA,
  SOLAR_SYSTEM_SUN_GRAVITY_FACTOR,
  SOLAR_SYSTEM_VELOCITY_MAX,
} from '../entities/solar-system.config';
import {
  SPACESHIP_ATMOSPHERE_EXIT_MARGIN,
  SPACESHIP_CORE_AVOIDANCE_DEAD_ZONE,
  SPACESHIP_CORE_AVOIDANCE_FACTOR,
  SPACESHIP_ORBIT_LOCK_STABILIZATION_THRESHOLD,
  SPACESHIP_ORBIT_OVERSPEED_FULL_RATIO,
  SPACESHIP_ORBIT_OVERSPEED_START_RATIO,
  SPACESHIP_OUTER_FUNNEL_RECEDING_WEIGHT,
  SPACESHIP_OUTER_FUNNEL_SCALE,
  SPACESHIP_PARALLEL_GRAVITY_DAMPING,
  SPACESHIP_RADIAL_DAMPING_RATE,
  SPACESHIP_RADIUS_SPRING_RATE,
  SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR,
  SPACESHIP_RELEASE_HINT_MARGIN_MULTIPLIER,
  SPACESHIP_RELEASE_HINT_MAX_STEPS,
  SPACESHIP_RELEASE_HINT_MIN_MARGIN,
  SPACESHIP_RELEASE_HINT_STEP_DT,
  SPACESHIP_SECONDARY_GRAVITY_MAX_RATIO,
} from '../entities/spaceship.config';
import { getPlanetOrbitState } from './solar-system-physics';

/**
 * Result of Spaceship movement functions.
 * Position and Velocity are mutated in place.
 */
export interface SpaceshipMovementResult {
  orbitAngle: number | null;
  orbitDirection: number;
  capturedSpeed: number | null;
  currentOrbitRadius: number | null;
  steeringPlanetIndex: number | null;
  orbitingPlanetIndex: number | null;
  crashedIntoPlanet: boolean;
  /** index of the planet or Comet hit during this tick, or null if no non-Sun crash occurred */
  crashedPlanetIndex: number | null;
  entryPhase?: 'shallow' | 'steep' | 'orbiting' | null;
  entrySpeed?: number | null;
  entryRadius?: number | null;
  /** normalized warning factor (0 to 1) when orbiting speed exceeds what gravity can hold */
  orbitOverspeedFactor?: number;
}

/**
 * Parameters for Spaceship movement functions
 */
export interface SpaceshipPhysicsParams {
  currentPos: Vector3;
  currentVel: Vector3;
  dt: number;
  planets: CelestialBodyData[];
  orbitingPlanetIndex: number | null;
  annihilatedPlanets?: Set<number>;
  lastAnnihilatedPlanetIndex?: number | null;
  level: number;
  orbitAngle: number | null;
  orbitDirection: number;
  capturedSpeed: number | null;
  currentOrbitRadius?: number | null;
  steeringPlanetIndex: number | null;
  entryPhase?: 'shallow' | 'steep' | 'orbiting' | null;
  entrySpeed?: number | null;
  entryRadius?: number | null;
  /** active difficulty parameters controlling physics assist and multipliers */
  difficulty?: DifficultyParameters;
}

// scratchpad vectors hoisted out of hot loops to minimize GC allocations
const _relativeVector = new Vector3();
const _directionVector = new Vector3();
const _secondaryRelativeVector = new Vector3();
const _planetToOtherVector = new Vector3();
const _secondaryTotalAcceleration = new Vector3();
const _totalAcceleration = new Vector3();
const _releaseHintPosition = new Vector3();
const _releaseHintPreviousPosition = new Vector3();
const _releaseHintVelocity = new Vector3();
const _releaseHintAcceleration = new Vector3();
const _releaseHintTargetPosition = new Vector3();
const _releaseHintTargetVelocity = new Vector3();
const _releaseHintAnchorPosition = new Vector3();
const _releaseHintAnchorVelocity = new Vector3();
const _releaseHintRelative = new Vector3();
const _releaseHintDirection = new Vector3();

/**
 * Computes softened Newtonian gravitational acceleration magnitude for a celestial body
 *
 * Uses a softening term proportional to the body radius to avoid extreme spikes near
 * planetary cores while preserving noticeable reach outside the Atmosphere.
 * @param body - celestial body exerting gravity
 * @param distanceSquared - squared distance from the Spaceship to the body center
 * @param difficulty - active difficulty parameter set
 */
export function computeSoftenedGravity(
  body: CelestialBodyData,
  distanceSquared: number,
  difficulty: DifficultyParameters,
): number {
  const softeningRadius = body.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
  const softenedDistanceSquared = Math.max(
    distanceSquared + softeningRadius * softeningRadius,
    0.5,
  );
  const denominator =
    SOLAR_SYSTEM_GRAVITY_FALLOFF_EXPONENT === 2
      ? softenedDistanceSquared
      : Math.sqrt(softenedDistanceSquared) ** SOLAR_SYSTEM_GRAVITY_FALLOFF_EXPONENT;
  const bodyGravityFactor = body.isSun
    ? SOLAR_SYSTEM_SUN_GRAVITY_FACTOR * difficulty.sunGravityMultiplier
    : SOLAR_SYSTEM_PLANET_GRAVITY_BASE_FACTOR * difficulty.planetGravityMultiplier;

  return (SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT * body.mass * bodyGravityFactor) / denominator;
}

/**
 * Computes how far an orbiting Spaceship exceeds the planet's fixed bound orbit speed
 *
 * Evaluated strictly at the planet's fixed atmosphereRadius so radial wobbles never cause
 * the warning to flicker on and off. Returns 0 when orbit stabilization locks the Spaceship
 * inside the Atmosphere or when speed stays within SPACESHIP_ORBIT_OVERSPEED_START_RATIO of
 * the bound speed, ramping linearly to 1 at SPACESHIP_ORBIT_OVERSPEED_FULL_RATIO.
 * @param activePlanet - planet currently being orbited
 * @param spaceshipSpeed - current speed of the Spaceship relative to the planet
 * @param difficulty - active difficulty parameter set
 */
export function computeOrbitOverspeedFactor(
  activePlanet: CelestialBodyData,
  spaceshipSpeed: number,
  difficulty: DifficultyParameters,
): number {
  const stabilization = Math.max(0, Math.min(1, difficulty.orbitStabilization));
  // locked orbits cannot spiral out of the Atmosphere regardless of speed
  if (stabilization >= SPACESHIP_ORBIT_LOCK_STABILIZATION_THRESHOLD) {
    return 0;
  }

  const atmosphereRadius = Math.max(activePlanet.atmosphereRadius, 0.1);
  const atmosphereGravityAcceleration = computeSoftenedGravity(
    activePlanet,
    atmosphereRadius * atmosphereRadius,
    difficulty,
  );

  // avoid division by zero when planet gravity is effectively absent
  if (atmosphereGravityAcceleration <= 0.0001) {
    return 1;
  }

  const maxBoundSpeed = Math.sqrt(atmosphereGravityAcceleration * atmosphereRadius);
  const warningStartSpeed = maxBoundSpeed * SPACESHIP_ORBIT_OVERSPEED_START_RATIO;
  if (spaceshipSpeed <= warningStartSpeed) {
    return 0;
  }

  const warningFullSpeed = maxBoundSpeed * SPACESHIP_ORBIT_OVERSPEED_FULL_RATIO;
  const speedSpan = Math.max(warningFullSpeed - warningStartSpeed, 0.001);
  return Math.min(1, (spaceshipSpeed - warningStartSpeed) / speedSpan);
}

/**
 * Adds planet gravitational acceleration while attenuating its along-velocity speed-up component
 *
 * Preserves 100% of the perpendicular curving force so planets always bend trajectories
 * smoothly, while scaling down the parallel component according to orbitStabilization to
 * prevent unnatural dive speed boosts in Easy and Normal modes. Hard mode (0) stays pure Newtonian.
 * @param outAcceleration - target acceleration accumulator mutated in place
 * @param directionX - normalized X direction pointing toward the planet
 * @param directionY - normalized Y direction pointing toward the planet
 * @param magnitude - gravitational acceleration magnitude
 * @param velocity - current Spaceship velocity vector
 * @param stabilization - active orbit stabilization factor (0 to 1)
 */
function addAttenuatedPlanetGravity(
  outAcceleration: Vector3,
  directionX: number,
  directionY: number,
  magnitude: number,
  velocity: Vector3,
  stabilization: number,
): void {
  const clampedStabilization = Math.max(0, Math.min(1, stabilization));
  const parallelScale = 1 - clampedStabilization * SPACESHIP_PARALLEL_GRAVITY_DAMPING;
  const speedSquared = velocity.x * velocity.x + velocity.y * velocity.y;

  const gravityX = directionX * magnitude;
  const gravityY = directionY * magnitude;

  if (parallelScale >= 0.999 || speedSquared <= 0.0001) {
    outAcceleration.x += gravityX;
    outAcceleration.y += gravityY;
    return;
  }

  // project gravity onto velocity direction to separate parallel (speed) and perpendicular (curve)
  const speed = Math.sqrt(speedSquared);
  const velocityUnitX = velocity.x / speed;
  const velocityUnitY = velocity.y / speed;
  const parallelDot = gravityX * velocityUnitX + gravityY * velocityUnitY;
  const parallelX = velocityUnitX * parallelDot;
  const parallelY = velocityUnitY * parallelDot;
  const perpendicularX = gravityX - parallelX;
  const perpendicularY = gravityY - parallelY;

  outAcceleration.x += perpendicularX + parallelX * parallelScale;
  outAcceleration.y += perpendicularY + parallelY * parallelScale;
}

/**
 * Converts world-space Spaceship velocity into a captured planet's local orbital frame
 *
 * Subtracting the planet's velocity ensures that subsequent orbital integration
 * (`currentVel + activePlanet.velocity`) preserves the exact incoming world velocity
 * with zero directional kink upon Atmosphere entry.
 * @param velocity - Spaceship velocity vector mutated in place
 * @param planetVelocity - captured planet's instantaneous world velocity
 */
export function convertVelocityToPlanetFrame(velocity: Vector3, planetVelocity: Vector3): void {
  velocity.sub(planetVelocity);
}

/**
 * Converts planet-relative orbital velocity back to world velocity and applies an annihilation boost
 *
 * Adding `planetVelocity` when provided eliminates the frame-handoff kink on planet
 * Annihilation by preserving the Spaceship's exact world-space heading before scaling speed.
 * Mutates position and velocity in place.
 * @param position - Spaceship world position vector
 * @param velocity - Spaceship velocity vector (planet-relative if planetVelocity is provided)
 * @param deltaTime - scaled simulation time step
 * @param boostMultiplier - scalar boost factor applied to current speed
 * @param planetVelocity - optional velocity of the annihilated planet for frame handoff
 */
export function applyAnnihilationBoost(
  position: Vector3,
  velocity: Vector3,
  deltaTime: number,
  boostMultiplier: number = SOLAR_SYSTEM_ANNIHILATION_BOOST_MULTIPLIER,
  planetVelocity?: Vector3,
): SpaceshipMovementResult {
  // convert from planet-relative orbital velocity back to world space to prevent exit kinks
  if (planetVelocity) {
    velocity.add(planetVelocity);
  }

  // preserve current world heading and scale absolute speed
  const speed = velocity.length();
  if (speed > 0.0001) {
    _relativeVector.copy(velocity).normalize();
    const boostedSpeed = Math.min(speed * boostMultiplier, SOLAR_SYSTEM_VELOCITY_MAX);
    velocity.copy(_relativeVector).multiplyScalar(boostedSpeed);
  }

  position.addScaledVector(velocity, deltaTime);

  return {
    orbitAngle: null,
    orbitDirection: 1,
    capturedSpeed: null,
    currentOrbitRadius: null,
    steeringPlanetIndex: null,
    crashedIntoPlanet: false,
    crashedPlanetIndex: null,
    orbitingPlanetIndex: null,
    entryPhase: null,
    entrySpeed: null,
    entryRadius: null,
    orbitOverspeedFactor: 0,
  };
}

/**
 * Integrates free-flight motion using softened multi-body gravity and a smooth outer gravity funnel
 *
 * Mutates currentPos and currentVel in place. The outer gravity funnel only applies an
 * inward pull (never outward), widening the playable aim band without jarring snapping.
 * @param params - simulation state parameters for the current frame
 */
export function calculateNewtonianNextState(
  params: SpaceshipPhysicsParams,
): SpaceshipMovementResult {
  const {
    currentPos,
    currentVel,
    dt,
    planets,
    annihilatedPlanets = new Set(),
    lastAnnihilatedPlanetIndex,
    difficulty = DIFFICULTY_PRESETS.normal,
  } = params;

  let crashedIntoPlanet = false;
  let crashedPlanetIndex: number | null = null;

  // priority one-time annihilation boost while inside the just-annihilated planet Atmosphere
  if (lastAnnihilatedPlanetIndex !== null && lastAnnihilatedPlanetIndex !== undefined) {
    const annihilatedPlanet = planets[lastAnnihilatedPlanetIndex];
    if (annihilatedPlanet && !annihilatedPlanet.isSun) {
      const distanceSquared = annihilatedPlanet.position.distanceToSquared(currentPos);
      const atmosphereRadius = annihilatedPlanet.atmosphereRadius;
      if (distanceSquared <= atmosphereRadius * atmosphereRadius) {
        return applyAnnihilationBoost(
          currentPos,
          currentVel,
          dt,
          difficulty.annihilationBoostMultiplier,
        );
      }
    }
  }

  // accumulate softened multi-body gravity and optional smooth outer gravity funnel
  _totalAcceleration.set(0, 0, 0);
  const currentSpeed = currentVel.length();

  for (let index = 0; index < planets.length; index++) {
    const body = planets[index];
    if (annihilatedPlanets.has(index) || body.isDormant) {
      continue;
    }

    _relativeVector.subVectors(body.position, currentPos);
    const distanceSquared = _relativeVector.lengthSq();
    const distance = Math.sqrt(distanceSquared);
    const inverseDistance = 1 / (distance || 1);
    _directionVector.copy(_relativeVector).multiplyScalar(inverseDistance);

    // softened Newtonian gravity pull toward every active body (attenuate dive boost on planets)
    const gravityAcceleration = computeSoftenedGravity(body, distanceSquared, difficulty);
    if (body.isSun) {
      _totalAcceleration.addScaledVector(_directionVector, gravityAcceleration);
    } else {
      addAttenuatedPlanetGravity(
        _totalAcceleration,
        _directionVector.x,
        _directionVector.y,
        gravityAcceleration,
        currentVel,
        difficulty.orbitStabilization,
      );
    }

    if (!body.isSun) {
      if (distanceSquared < body.crashRadius * body.crashRadius) {
        crashedIntoPlanet = true;
        if (crashedPlanetIndex === null) {
          crashedPlanetIndex = index;
        }
      }

      // smoothstep outer gravity funnel strictly outside the Atmosphere boundary
      const atmosphereRadius = body.atmosphereRadius;
      const funnelOuterRadius = atmosphereRadius * difficulty.outerFunnelRange;
      if (
        difficulty.outerFunnelStrength > 0 &&
        difficulty.outerFunnelRange > 1.0 &&
        distance > atmosphereRadius &&
        distance < funnelOuterRadius &&
        currentSpeed > 0.001
      ) {
        const normalizedProximity =
          1 - (distance - atmosphereRadius) / (funnelOuterRadius - atmosphereRadius);
        const smoothWeight =
          normalizedProximity * normalizedProximity * (3 - 2 * normalizedProximity);

        // dot product between outward vector and velocity: <= 0 means approaching the planet
        const radialDot =
          (currentPos.x - body.position.x) * currentVel.x +
          (currentPos.y - body.position.y) * currentVel.y;
        const approachWeight = radialDot <= 0 ? 1.0 : SPACESHIP_OUTER_FUNNEL_RECEDING_WEIGHT;

        const centripetalScale = (currentSpeed * currentSpeed) / Math.max(distance, 0.1);
        const funnelAcceleration =
          centripetalScale *
          smoothWeight *
          difficulty.outerFunnelStrength *
          SPACESHIP_OUTER_FUNNEL_SCALE *
          approachWeight;

        // apply outer funnel purely perpendicular to velocity so it curves trajectories without boosting speed
        let normalX = -currentVel.y / currentSpeed;
        let normalY = currentVel.x / currentSpeed;
        if (normalX * _directionVector.x + normalY * _directionVector.y < 0) {
          normalX = -normalX;
          normalY = -normalY;
        }
        _totalAcceleration.x += normalX * funnelAcceleration;
        _totalAcceleration.y += normalY * funnelAcceleration;
      }
    }
  }

  currentVel.addScaledVector(_totalAcceleration, dt);

  // enforce global velocity cap
  if (currentVel.length() > SOLAR_SYSTEM_VELOCITY_MAX) {
    currentVel.normalize().multiplyScalar(SOLAR_SYSTEM_VELOCITY_MAX);
  }

  currentPos.addScaledVector(currentVel, dt);

  // check post-integration position as well so high-speed grazing hits are never missed
  if (!crashedIntoPlanet) {
    for (let index = 0; index < planets.length; index++) {
      const body = planets[index];
      if (body.isSun || body.isDormant || annihilatedPlanets.has(index)) {
        continue;
      }
      const postDistanceSquared = currentPos.distanceToSquared(body.position);
      if (postDistanceSquared < body.crashRadius * body.crashRadius) {
        crashedIntoPlanet = true;
        crashedPlanetIndex = index;
        break;
      }
    }
  }

  return {
    orbitAngle: null,
    orbitDirection: 1,
    capturedSpeed: null,
    currentOrbitRadius: null,
    steeringPlanetIndex: null,
    orbitingPlanetIndex: null,
    crashedIntoPlanet,
    crashedPlanetIndex,
    entryPhase: null,
    entrySpeed: null,
    entryRadius: null,
    orbitOverspeedFactor: 0,
  };
}

/**
 * Integrates continuous motion inside a planet's Atmosphere with tunable assist levels
 *
 * Unifies Arcade (high stabilization & core avoidance), Hybrid (moderate assist), and
 * Pure Newtonian (zero assist, natural elliptical/hyperbolic slingshots) in a single
 * continuous integrator without sharp steep/shallow mode switches.
 * Mutates currentPos and currentVel in place.
 * @param params - simulation state parameters for the current frame
 */
export function calculateSimplifiedNextState(
  params: SpaceshipPhysicsParams,
): SpaceshipMovementResult {
  const {
    currentPos,
    currentVel,
    dt,
    planets,
    orbitingPlanetIndex,
    annihilatedPlanets = new Set(),
    difficulty = DIFFICULTY_PRESETS.normal,
  } = params;
  let { orbitAngle, orbitDirection, capturedSpeed, currentOrbitRadius, entrySpeed, entryRadius } =
    params;

  const activePlanet = orbitingPlanetIndex !== null ? planets[orbitingPlanetIndex] : undefined;
  if (!activePlanet || annihilatedPlanets.has(orbitingPlanetIndex!)) {
    return applyAnnihilationBoost(
      currentPos,
      currentVel,
      dt,
      difficulty.annihilationBoostMultiplier,
      activePlanet?.velocity,
    );
  }

  const atmosphereRadius = activePlanet.atmosphereRadius;
  const crashRadius = activePlanet.crashRadius;

  // initialize capture reference values on first frame without snapping position or velocity
  _relativeVector.subVectors(currentPos, activePlanet.position);
  const initialDistance = Math.max(_relativeVector.length(), 0.001);

  if (capturedSpeed === null || entrySpeed === null || entrySpeed === undefined) {
    capturedSpeed = currentVel.length();
    entrySpeed = capturedSpeed;
    entryRadius = Math.min(initialDistance, atmosphereRadius);
    orbitDirection =
      _relativeVector.x * currentVel.y - _relativeVector.y * currentVel.x >= 0 ? 1 : -1;
    orbitAngle = Math.atan2(_relativeVector.y, _relativeVector.x);
    currentOrbitRadius = initialDistance;
  }

  const stabilization = Math.max(0, Math.min(1, difficulty.orbitStabilization));
  const coreAvoidance = Math.max(0, Math.min(1, difficulty.coreAvoidance));

  // compute local polar basis vectors (outward radial and orbit-aligned tangent)
  const radialUnitX = _relativeVector.x / initialDistance;
  const radialUnitY = _relativeVector.y / initialDistance;
  const tangentUnitX = -radialUnitY * orbitDirection;
  const tangentUnitY = radialUnitX * orbitDirection;

  // decompose current velocity into radial and tangential components
  let radialVelocity = currentVel.x * radialUnitX + currentVel.y * radialUnitY;
  let tangentialVelocity = currentVel.x * tangentUnitX + currentVel.y * tangentUnitY;

  // blended inward acceleration: attenuated softened gravity at stabilization=0..1, centripetal at 1
  const distanceSquared = initialDistance * initialDistance;
  const planetGravity = computeSoftenedGravity(activePlanet, distanceSquared, difficulty);
  const centripetalAcceleration =
    (tangentialVelocity * tangentialVelocity) / Math.max(initialDistance, 0.1);
  const blendedInwardAcceleration =
    planetGravity * (1 - stabilization) + centripetalAcceleration * stabilization;

  _totalAcceleration.set(0, 0, 0);
  addAttenuatedPlanetGravity(
    _totalAcceleration,
    -radialUnitX,
    -radialUnitY,
    blendedInwardAcceleration,
    currentVel,
    stabilization,
  );

  // include tidal secondary-body gravity (ship pull minus planet pull) so analytical planet motion stays frame-consistent
  if (stabilization < 1) {
    const secondaryWeight = 1 - stabilization;
    _secondaryTotalAcceleration.set(0, 0, 0);
    for (let index = 0; index < planets.length; index++) {
      if (index === orbitingPlanetIndex || annihilatedPlanets.has(index)) {
        continue;
      }
      const otherBody = planets[index];
      if (otherBody.isDormant) {
        continue;
      }
      _secondaryRelativeVector.subVectors(otherBody.position, currentPos);
      const otherDistanceSquared = _secondaryRelativeVector.lengthSq();
      const otherDistance = Math.sqrt(otherDistanceSquared);
      if (otherDistance > 0.001) {
        const otherGravityOnShip = computeSoftenedGravity(
          otherBody,
          otherDistanceSquared,
          difficulty,
        );
        _secondaryTotalAcceleration.addScaledVector(
          _secondaryRelativeVector,
          (otherGravityOnShip * secondaryWeight) / otherDistance,
        );
      }

      // subtract pull on the active planet center to yield true tidal acceleration in the planet frame
      _planetToOtherVector.subVectors(otherBody.position, activePlanet.position);
      const planetToOtherDistanceSquared = _planetToOtherVector.lengthSq();
      const planetToOtherDistance = Math.sqrt(planetToOtherDistanceSquared);
      if (planetToOtherDistance > 0.001) {
        const otherGravityOnPlanet = computeSoftenedGravity(
          otherBody,
          planetToOtherDistanceSquared,
          difficulty,
        );
        _secondaryTotalAcceleration.addScaledVector(
          _planetToOtherVector,
          -(otherGravityOnPlanet * secondaryWeight) / planetToOtherDistance,
        );
      }
    }
    const maxSecondaryAcceleration = planetGravity * SPACESHIP_SECONDARY_GRAVITY_MAX_RATIO;
    const secondaryMagnitude = _secondaryTotalAcceleration.length();
    if (secondaryMagnitude > maxSecondaryAcceleration && secondaryMagnitude > 0.001) {
      _secondaryTotalAcceleration.multiplyScalar(maxSecondaryAcceleration / secondaryMagnitude);
    }
    _totalAcceleration.add(_secondaryTotalAcceleration);
  }

  // integrate gravitational / centripetal acceleration
  const speedBeforeGravity = currentVel.length();
  currentVel.addScaledVector(_totalAcceleration, dt);

  // apply smooth radial damping and speed-coupled radius spring when stabilization is active
  if (stabilization > 0) {
    radialVelocity = currentVel.x * radialUnitX + currentVel.y * radialUnitY;
    tangentialVelocity = currentVel.x * tangentUnitX + currentVel.y * tangentUnitY;

    const currentSpeedAfterGravity = currentVel.length();
    const tangentialFraction =
      currentSpeedAfterGravity > 0.001
        ? Math.abs(tangentialVelocity) / currentSpeedAfterGravity
        : 1.0;
    // fade out radial damping for near-dead-center inward dives so direct core hits still crash
    const deadCenterFade =
      radialVelocity < 0
        ? Math.min(1, Math.max(0, tangentialFraction / (SPACESHIP_CORE_AVOIDANCE_DEAD_ZONE * 1.5)))
        : 1.0;
    const effectiveStabilization = stabilization * deadCenterFade;

    const effectiveEntrySpeed = Math.max(entrySpeed, 0.001);
    const effectiveEntryRadius = entryRadius ?? atmosphereRadius;
    const speedRatio = Math.max(0, Math.min(1.0, currentSpeedAfterGravity / effectiveEntrySpeed));
    const targetRadius = Math.max(crashRadius * 0.5, speedRatio * effectiveEntryRadius);

    // unconditionally stable exponential damping removes radial bounce smoothly
    const dampingFactor = Math.exp(-SPACESHIP_RADIAL_DAMPING_RATE * effectiveStabilization * dt);
    let nextRadialVelocity = radialVelocity * dampingFactor;

    // gentle spring pulls the Spaceship smoothly onto its speed-coupled orbital radius
    const radiusError = targetRadius - initialDistance;
    const springStrength =
      1 - Math.exp(-SPACESHIP_RADIUS_SPRING_RATE * effectiveStabilization * dt);
    nextRadialVelocity += radiusError * springStrength * SPACESHIP_RADIUS_SPRING_RATE * 0.12;

    // prevent pushing outward past the Atmosphere edge during stabilized orbits
    if (
      effectiveStabilization > 0.3 &&
      initialDistance >= atmosphereRadius &&
      nextRadialVelocity > 0
    ) {
      nextRadialVelocity *= 1 - effectiveStabilization;
    }

    // redirect damped radial momentum into tangential speed while cancelling Euler energy growth
    let nextTangentialVelocity = tangentialVelocity;
    const preservedSpeed =
      currentSpeedAfterGravity * (1 - effectiveStabilization) +
      speedBeforeGravity * effectiveStabilization;
    if (effectiveStabilization > 0 && preservedSpeed > 0.001) {
      nextRadialVelocity = Math.max(-preservedSpeed, Math.min(preservedSpeed, nextRadialVelocity));
      const nextTangentialSpeed = Math.sqrt(
        Math.max(0, preservedSpeed * preservedSpeed - nextRadialVelocity * nextRadialVelocity),
      );
      const tangentialSign = tangentialVelocity >= 0 ? 1 : -1;
      nextTangentialVelocity = nextTangentialSpeed * tangentialSign;
    }

    currentVel.set(
      radialUnitX * nextRadialVelocity + tangentUnitX * nextTangentialVelocity,
      radialUnitY * nextRadialVelocity + tangentUnitY * nextTangentialVelocity,
      0,
    );
  }

  // apply steep-entry core avoidance deflection during descent (leaves near-dead-center hits fatal)
  const speedBeforeAvoidance = currentVel.length();
  radialVelocity = currentVel.x * radialUnitX + currentVel.y * radialUnitY;
  tangentialVelocity = currentVel.x * tangentUnitX + currentVel.y * tangentUnitY;

  if (
    coreAvoidance > 0 &&
    radialVelocity < 0 &&
    speedBeforeAvoidance > 0.001 &&
    Math.abs(tangentialVelocity) / speedBeforeAvoidance > SPACESHIP_CORE_AVOIDANCE_DEAD_ZONE
  ) {
    const bandThickness = Math.max(1.0, atmosphereRadius - crashRadius);
    const coreProximity = Math.max(
      0,
      Math.min(1, (atmosphereRadius - initialDistance) / bandThickness),
    );
    const currentFlightAngle = Math.atan2(
      -radialVelocity,
      Math.max(0.001, Math.abs(tangentialVelocity)),
    );
    const clearance = Math.max(initialDistance - crashRadius * 0.7, 1.0);
    const maxRotation =
      (speedBeforeAvoidance / clearance) *
      coreProximity *
      coreProximity *
      coreAvoidance *
      SPACESHIP_CORE_AVOIDANCE_FACTOR *
      dt;
    const rotationAngle = Math.min(currentFlightAngle, maxRotation);
    const nextFlightAngle = Math.max(0, currentFlightAngle - rotationAngle);
    const tangentSign = tangentialVelocity >= 0 ? 1 : -1;

    const deflectedRadial = -speedBeforeAvoidance * Math.sin(nextFlightAngle);
    const deflectedTangential = speedBeforeAvoidance * Math.cos(nextFlightAngle) * tangentSign;

    currentVel.set(
      radialUnitX * deflectedRadial + tangentUnitX * deflectedTangential,
      radialUnitY * deflectedRadial + tangentUnitY * deflectedTangential,
      0,
    );
  }

  // apply normalized atmospheric drag so wide and narrow Atmospheres decay at a consistent pace
  const speedBeforeDrag = currentVel.length();
  if (speedBeforeDrag > 0) {
    const bandThickness = Math.max(1.0, atmosphereRadius - crashRadius);
    const normalizedDepth = Math.max(
      0,
      Math.min(1, (atmosphereRadius - initialDistance) / bandThickness),
    );
    const scaledDepth = normalizedDepth * PLANETS_ATMOSPHERIC_DRAG_REFERENCE_DEPTH;
    const dragDrop =
      (scaledDepth * scaledDepth + PLANETS_ATMOSPHERIC_DRAG_FACTOR) *
      difficulty.atmosphericDragMultiplier *
      dt;
    const speedAfterDrag = Math.max(0, speedBeforeDrag - dragDrop);
    currentVel.multiplyScalar(speedAfterDrag / speedBeforeDrag);
  }

  // enforce global velocity cap
  if (currentVel.length() > SOLAR_SYSTEM_VELOCITY_MAX) {
    currentVel.normalize().multiplyScalar(SOLAR_SYSTEM_VELOCITY_MAX);
  }

  // advance position with both Spaceship velocity and planet velocity so orbit stays centered
  currentPos.addScaledVector(currentVel, dt);
  currentPos.addScaledVector(activePlanet.velocity, dt);

  _relativeVector.subVectors(currentPos, activePlanet.position);
  let nextDistance = _relativeVector.length();

  // prevent Euler chord drift from pushing strongly stabilized orbits outside the Atmosphere
  if (
    stabilization >= SPACESHIP_ORBIT_LOCK_STABILIZATION_THRESHOLD &&
    nextDistance > atmosphereRadius
  ) {
    _relativeVector.multiplyScalar(atmosphereRadius / nextDistance);
    currentPos.copy(activePlanet.position).add(_relativeVector);
    nextDistance = atmosphereRadius;
  }

  orbitAngle = Math.atan2(_relativeVector.y, _relativeVector.x);
  currentOrbitRadius = nextDistance;
  capturedSpeed = currentVel.length();

  // check collisions against every active non-Sun planet or Comet
  let crashedIntoPlanet = false;
  let crashedPlanetIndex: number | null = null;
  for (let index = 0; index < planets.length; index++) {
    if (annihilatedPlanets.has(index)) {
      continue;
    }
    const planet = planets[index];
    if (planet.isSun || planet.isDormant) {
      continue;
    }
    const distanceSquaredToPlanet = currentPos.distanceToSquared(planet.position);
    if (distanceSquaredToPlanet < planet.crashRadius * planet.crashRadius) {
      crashedIntoPlanet = true;
      crashedPlanetIndex = index;
      break;
    }
  }

  // allow fast hyperbolic/un-stabilized trajectories to exit the Atmosphere naturally
  const nextRadialDot = _relativeVector.x * currentVel.x + _relativeVector.y * currentVel.y;
  const exitedAtmosphere =
    !crashedIntoPlanet &&
    stabilization < SPACESHIP_ORBIT_LOCK_STABILIZATION_THRESHOLD &&
    nextDistance > atmosphereRadius * SPACESHIP_ATMOSPHERE_EXIT_MARGIN &&
    nextRadialDot > 0;

  if (exitedAtmosphere) {
    // convert planet-relative orbital velocity back to world space for a kink-free exit
    currentVel.add(activePlanet.velocity);
    return {
      orbitAngle: null,
      orbitDirection,
      capturedSpeed: null,
      currentOrbitRadius: null,
      steeringPlanetIndex: null,
      orbitingPlanetIndex: null,
      crashedIntoPlanet: false,
      crashedPlanetIndex: null,
      entryPhase: null,
      entrySpeed: null,
      entryRadius: null,
      orbitOverspeedFactor: 0,
    };
  }

  return {
    orbitAngle,
    orbitDirection,
    capturedSpeed,
    currentOrbitRadius,
    steeringPlanetIndex: null,
    orbitingPlanetIndex: crashedIntoPlanet ? null : orbitingPlanetIndex,
    crashedIntoPlanet,
    crashedPlanetIndex,
    entryPhase: 'orbiting',
    entrySpeed,
    entryRadius,
    orbitOverspeedFactor: crashedIntoPlanet
      ? 0
      : computeOrbitOverspeedFactor(activePlanet, capturedSpeed, difficulty),
  };
}

/**
 * Main orchestrator for Spaceship movement
 *
 * Mutates currentPos and currentVel in place.
 * @param params - simulation state parameters for the current frame
 */
export function calculateNextState(params: SpaceshipPhysicsParams): SpaceshipMovementResult {
  if (params.orbitingPlanetIndex !== null) {
    return calculateSimplifiedNextState(params);
  }
  return calculateNewtonianNextState(params);
}

/**
 * Checks if the Spaceship has collided with the sun
 * @param shipPos - Spaceship world position
 * @param sunPos - sun world position
 * @param sunRadius - current sun collision radius
 */
export function checkSunCollision(shipPos: Vector3, sunPos: Vector3, sunRadius: number): boolean {
  return shipPos.distanceToSquared(sunPos) < sunRadius * sunRadius;
}

/**
 * Checks if the Spaceship should enter orbit around a nearby planet
 * @param shipPos - Spaceship world position
 * @param _shipVel - Spaceship world velocity (unused, kept for signature consistency)
 * @param planets - array of celestial bodies in the system
 * @param annihilatedPlanets - set of planet indices already Annihilated
 */
export function checkOrbitCapture(
  shipPos: Vector3,
  _shipVel: Vector3,
  planets: CelestialBodyData[],
  annihilatedPlanets: Set<number>,
): number | null {
  for (let index = 0; index < planets.length; index++) {
    const body = planets[index];
    if (body.isSun || annihilatedPlanets.has(index) || body.isDormant) {
      continue;
    }

    const distanceSquared = body.position.distanceToSquared(shipPos);
    const atmosphereRadius = body.atmosphereRadius;

    if (distanceSquared <= atmosphereRadius * atmosphereRadius) {
      return index;
    }
  }
  return null;
}

/**
 * Parameters for computing the Easy-mode green release-timing Atmosphere hint
 */
export interface OrbitReleaseHintParams {
  /** live world position of the Spaceship */
  spaceshipPosition: Vector3;
  /** live planet-relative orbital velocity of the Spaceship */
  spaceshipVelocity: Vector3;
  /** celestial bodies in the current solar system */
  planets: CelestialBodyData[];
  /** index of the planet currently being orbited */
  orbitingPlanetIndex: number;
  /** total number of regular planets (indices 1..totalPlanets) */
  totalPlanets: number;
  /** set of already Annihilated body indices */
  annihilatedPlanets: Set<number>;
  /** live world position of the target portal */
  portalPosition: Vector3;
  /** current physical radius of the expanding sun */
  sunRadius: number;
  /** active difficulty parameter profile */
  difficulty: DifficultyParameters;
}

/**
 * Computes how close the current orbital release trajectory is to hitting the next target
 *
 * Performs a lightweight, zero-allocation forward rollout simulating an immediate Annihilation
 * boost against the predicted orbital position of the next active planet or Target Portal.
 * Returns a normalized intensity in [0, 1] that ramps progressively into the optimal release window.
 * @param params - live Spaceship, solar system, target portal, and difficulty parameters
 */
export function computeOrbitReleaseHintFactor(params: OrbitReleaseHintParams): number {
  const {
    spaceshipPosition,
    spaceshipVelocity,
    planets,
    orbitingPlanetIndex,
    totalPlanets,
    annihilatedPlanets,
    portalPosition,
    sunRadius,
    difficulty,
  } = params;

  const activePlanet = planets[orbitingPlanetIndex];
  if (
    orbitingPlanetIndex < 1 ||
    orbitingPlanetIndex > totalPlanets ||
    annihilatedPlanets.has(orbitingPlanetIndex) ||
    !activePlanet?.isPlanet
  ) {
    return 0;
  }

  // locate the next unannihilated planet in sequence, or fall back to the Target Portal
  let targetPlanet: CelestialBodyData | null = null;
  const maxPlanetIndex = Math.min(totalPlanets, planets.length - 1);
  for (let planetIndex = orbitingPlanetIndex + 1; planetIndex <= maxPlanetIndex; planetIndex++) {
    const candidatePlanet = planets[planetIndex];
    if (!annihilatedPlanets.has(planetIndex) && candidatePlanet?.isPlanet) {
      targetPlanet = candidatePlanet;
      break;
    }
  }

  if (!targetPlanet && portalPosition.lengthSq() <= 0) {
    return 0;
  }

  const targetCaptureRadius = targetPlanet
    ? targetPlanet.atmosphereRadius
    : PORTALS_PORTAL_SIZE + 2;

  // derive initial world-space release state without mutating live vectors
  _releaseHintPosition.copy(spaceshipPosition);
  _releaseHintVelocity.copy(spaceshipVelocity).add(activePlanet.velocity);

  const baseReleaseSpeed = _releaseHintVelocity.length();
  if (baseReleaseSpeed <= 0.001) {
    return 0;
  }

  const boostedSpeed = Math.min(
    baseReleaseSpeed * difficulty.annihilationBoostMultiplier,
    SOLAR_SYSTEM_VELOCITY_MAX,
  );
  _releaseHintVelocity.multiplyScalar(boostedSpeed / baseReleaseSpeed);

  const initialTargetPosition = targetPlanet ? targetPlanet.position : portalPosition;
  const initialDistanceToTarget = spaceshipPosition.distanceTo(initialTargetPosition);
  const sunBody = planets[0]?.isSun ? planets[0] : null;
  const outermostPlanet = planets[totalPlanets];

  let minimumDistance = Number.POSITIVE_INFINITY;
  let approachedTarget = false;

  for (let stepIndex = 0; stepIndex < SPACESHIP_RELEASE_HINT_MAX_STEPS; stepIndex++) {
    const elapsedTime = (stepIndex + 1) * SPACESHIP_RELEASE_HINT_STEP_DT;
    _releaseHintPreviousPosition.copy(_releaseHintPosition);

    // predict target world position at the current rollout step
    if (targetPlanet) {
      if (
        targetPlanet.semiMajorAxis !== undefined &&
        targetPlanet.semiMinorAxis !== undefined &&
        targetPlanet.focusOffset !== undefined &&
        targetPlanet.currentAngle !== undefined
      ) {
        const signedAngularVelocity =
          (targetPlanet.orbitDirection ?? 1) * SOLAR_SYSTEM_PLANET_OMEGA;
        getPlanetOrbitState(
          targetPlanet.currentAngle + signedAngularVelocity * elapsedTime,
          targetPlanet.semiMajorAxis,
          targetPlanet.semiMinorAxis,
          targetPlanet.focusOffset,
          APP_SUN_POS,
          _releaseHintTargetPosition,
          _releaseHintTargetVelocity,
          signedAngularVelocity,
          targetPlanet.orbitRotation ?? 0,
        );
      } else {
        _releaseHintTargetPosition
          .copy(targetPlanet.position)
          .addScaledVector(targetPlanet.velocity, elapsedTime);
      }
    } else if (
      outermostPlanet &&
      outermostPlanet.semiMajorAxis !== undefined &&
      outermostPlanet.semiMinorAxis !== undefined &&
      outermostPlanet.focusOffset !== undefined &&
      outermostPlanet.currentAngle !== undefined
    ) {
      const signedAngularVelocity =
        (outermostPlanet.orbitDirection ?? 1) * SOLAR_SYSTEM_PLANET_OMEGA;
      getPlanetOrbitState(
        outermostPlanet.currentAngle + signedAngularVelocity * elapsedTime,
        outermostPlanet.semiMajorAxis,
        outermostPlanet.semiMinorAxis,
        outermostPlanet.focusOffset,
        APP_SUN_POS,
        _releaseHintAnchorPosition,
        _releaseHintAnchorVelocity,
        signedAngularVelocity,
        outermostPlanet.orbitRotation ?? 0,
      );
      _releaseHintDirection.subVectors(_releaseHintAnchorPosition, APP_SUN_POS);
      if (_releaseHintDirection.lengthSq() > 0.0001) {
        _releaseHintDirection.normalize();
      } else {
        _releaseHintDirection.set(0, 1, 0);
      }
      _releaseHintTargetPosition
        .copy(_releaseHintAnchorPosition)
        .addScaledVector(
          _releaseHintDirection,
          outermostPlanet.atmosphereRadius + PORTALS_PORTAL_DIST_OFFSET,
        );
    } else {
      _releaseHintTargetPosition.copy(portalPosition);
    }

    // accumulate softened gravity from the sun and target planet (with outer funnel assist)
    _releaseHintAcceleration.set(0, 0, 0);
    const currentSpeed = _releaseHintVelocity.length();

    if (sunBody) {
      _releaseHintRelative.subVectors(APP_SUN_POS, _releaseHintPosition);
      const sunDistanceSquared = _releaseHintRelative.lengthSq();
      const sunDistance = Math.sqrt(sunDistanceSquared);
      if (sunDistance > 0.001) {
        const sunGravity = computeSoftenedGravity(sunBody, sunDistanceSquared, difficulty);
        _releaseHintDirection.copy(_releaseHintRelative).multiplyScalar(1 / sunDistance);
        _releaseHintAcceleration.addScaledVector(_releaseHintDirection, sunGravity);
      }
    }

    if (targetPlanet) {
      _releaseHintRelative.subVectors(_releaseHintTargetPosition, _releaseHintPosition);
      const targetDistanceSquared = _releaseHintRelative.lengthSq();
      const targetDistance = Math.sqrt(targetDistanceSquared);
      if (targetDistance > 0.001) {
        const targetGravity = computeSoftenedGravity(
          targetPlanet,
          targetDistanceSquared,
          difficulty,
        );
        _releaseHintDirection.copy(_releaseHintRelative).multiplyScalar(1 / targetDistance);
        addAttenuatedPlanetGravity(
          _releaseHintAcceleration,
          _releaseHintDirection.x,
          _releaseHintDirection.y,
          targetGravity,
          _releaseHintVelocity,
          difficulty.orbitStabilization,
        );

        // include smoothstep perpendicular outer gravity funnel matching free-flight physics
        const atmosphereRadius = targetPlanet.atmosphereRadius;
        const funnelOuterRadius = atmosphereRadius * difficulty.outerFunnelRange;
        if (
          difficulty.outerFunnelStrength > 0 &&
          difficulty.outerFunnelRange > 1.0 &&
          targetDistance > atmosphereRadius &&
          targetDistance < funnelOuterRadius &&
          currentSpeed > 0.001
        ) {
          const normalizedProximity =
            1 - (targetDistance - atmosphereRadius) / (funnelOuterRadius - atmosphereRadius);
          const smoothWeight =
            normalizedProximity * normalizedProximity * (3 - 2 * normalizedProximity);
          const radialDot =
            (_releaseHintPosition.x - _releaseHintTargetPosition.x) * _releaseHintVelocity.x +
            (_releaseHintPosition.y - _releaseHintTargetPosition.y) * _releaseHintVelocity.y;
          const approachWeight = radialDot <= 0 ? 1.0 : SPACESHIP_OUTER_FUNNEL_RECEDING_WEIGHT;
          const centripetalScale = (currentSpeed * currentSpeed) / Math.max(targetDistance, 0.1);
          const funnelAcceleration =
            centripetalScale *
            smoothWeight *
            difficulty.outerFunnelStrength *
            SPACESHIP_OUTER_FUNNEL_SCALE *
            approachWeight;

          let normalX = -_releaseHintVelocity.y / currentSpeed;
          let normalY = _releaseHintVelocity.x / currentSpeed;
          if (normalX * _releaseHintDirection.x + normalY * _releaseHintDirection.y < 0) {
            normalX = -normalX;
            normalY = -normalY;
          }
          _releaseHintAcceleration.x += normalX * funnelAcceleration;
          _releaseHintAcceleration.y += normalY * funnelAcceleration;
        }
      }
    }

    // advance rollout velocity and position
    _releaseHintVelocity.addScaledVector(_releaseHintAcceleration, SPACESHIP_RELEASE_HINT_STEP_DT);
    if (_releaseHintVelocity.length() > SOLAR_SYSTEM_VELOCITY_MAX) {
      _releaseHintVelocity.normalize().multiplyScalar(SOLAR_SYSTEM_VELOCITY_MAX);
    }
    _releaseHintPosition.addScaledVector(_releaseHintVelocity, SPACESHIP_RELEASE_HINT_STEP_DT);

    // compute closest distance from the step segment to the predicted target center
    const segmentDeltaX = _releaseHintPosition.x - _releaseHintPreviousPosition.x;
    const segmentDeltaY = _releaseHintPosition.y - _releaseHintPreviousPosition.y;
    const segmentLengthSquared = segmentDeltaX * segmentDeltaX + segmentDeltaY * segmentDeltaY;
    let projectionFraction = 0;
    if (segmentLengthSquared > 0.00001) {
      projectionFraction =
        ((_releaseHintTargetPosition.x - _releaseHintPreviousPosition.x) * segmentDeltaX +
          (_releaseHintTargetPosition.y - _releaseHintPreviousPosition.y) * segmentDeltaY) /
        segmentLengthSquared;
      projectionFraction = Math.max(0, Math.min(1, projectionFraction));
    }
    const closestX = _releaseHintPreviousPosition.x + segmentDeltaX * projectionFraction;
    const closestY = _releaseHintPreviousPosition.y + segmentDeltaY * projectionFraction;
    const segmentDistance = Math.hypot(
      closestX - _releaseHintTargetPosition.x,
      closestY - _releaseHintTargetPosition.y,
    );

    if (segmentDistance < initialDistanceToTarget - 1.0) {
      approachedTarget = true;
    }
    if (segmentDistance < minimumDistance) {
      minimumDistance = segmentDistance;
    }

    // abort on sun collision so crashing trajectories never glow green before reaching the target
    if (_releaseHintPosition.distanceToSquared(APP_SUN_POS) < sunRadius * sunRadius) {
      if (minimumDistance > targetCaptureRadius) {
        return 0;
      }
      break;
    }

    // stop early once the trajectory has clearly passed its closest approach
    if (stepIndex > 4 && segmentDistance > minimumDistance + targetCaptureRadius * 2) {
      break;
    }
  }

  if (!approachedTarget) {
    return 0;
  }

  const outerHintRadius =
    targetCaptureRadius +
    Math.max(
      targetCaptureRadius * SPACESHIP_RELEASE_HINT_MARGIN_MULTIPLIER,
      SPACESHIP_RELEASE_HINT_MIN_MARGIN,
    );

  if (minimumDistance >= outerHintRadius) {
    return 0;
  }

  // ramp smoothly through the outer lead-in margin and peak at dead center
  if (minimumDistance <= targetCaptureRadius) {
    const insideProgress = 1 - minimumDistance / Math.max(targetCaptureRadius, 0.1);
    const smoothInside = insideProgress * insideProgress * (3 - 2 * insideProgress);
    return (
      SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR +
      (1 - SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR) * smoothInside
    );
  }

  const approachProgress =
    1 -
    (minimumDistance - targetCaptureRadius) / Math.max(outerHintRadius - targetCaptureRadius, 0.1);
  const smoothApproach = approachProgress * approachProgress * (3 - 2 * approachProgress);
  return SPACESHIP_RELEASE_HINT_CAPTURE_FLOOR * smoothApproach;
}
