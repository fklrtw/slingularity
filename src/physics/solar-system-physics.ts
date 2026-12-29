/**
 * Solar system orbital mechanics and collision physics.
 * Made with the help of Gemini.
 */
import { Vector3 } from 'three';
import type { CelestialBodyData } from '../entities/planet';
import {
  SOLAR_SYSTEM_COMET_MIN_PERIAPSIS,
  SOLAR_SYSTEM_COMET_PLANET_GRAVITY_FACTOR,
  SOLAR_SYSTEM_COMET_SUN_GRAVITY_FACTOR,
  SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT,
  SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_MULTIPLIER,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_PADDING,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MAX,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MIN,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MAX,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MIN,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_PERIAPSIS_MAX_FACTOR,
  SOLAR_SYSTEM_PLANET_OMEGA,
  SOLAR_SYSTEM_VELOCITY_MAX,
} from '../entities/solar-system.config';
import { PHYSICS_SUN_MASS } from '../entities/sun.config';
import { seededRandom } from '../utils/random';

// module-scoped scratchpads hoisted out of hot loops to avoid allocations
const _cometAcceleration = new Vector3();
const _predictAcceleration = new Vector3();
const _predictPlanetPosition = new Vector3();
const _predictPlanetVelocity = new Vector3();

/**
 * Result of an Annihilation check between celestial bodies
 */
export interface AnnihilationResult {
  annihilatedPlanets: number[];
  annihilatedRings: number[];
}

/**
 * Calculates the position and velocity of a celestial body at a specific orbital angle
 *
 * Position is calculated using an elliptical path centered on the sun with a focal offset
 * and rotated in the XY plane by the argument of periapsis.
 * Performance: Mutates outPosition and outVelocity to avoid allocations in useFrame.
 * @param angle - Current orbital parameter angle in radians
 * @param semiMajorAxis - Semi-major axis length of the orbital ellipse
 * @param semiMinorAxis - Semi-minor axis length of the orbital ellipse
 * @param focusOffset - Distance from ellipse center to the sun focus
 * @param sunPos - World position of the sun
 * @param outPosition - Output vector populated with world position
 * @param outVelocity - Output vector populated with analytical velocity
 * @param omega - Signed angular velocity in radians per second
 * @param orbitRotation - Argument of periapsis in radians around the sun
 */
export function getPlanetOrbitState(
  angle: number,
  semiMajorAxis: number,
  semiMinorAxis: number,
  focusOffset: number,
  sunPos: Vector3,
  outPosition: Vector3,
  outVelocity: Vector3,
  omega: number = SOLAR_SYSTEM_PLANET_OMEGA,
  orbitRotation: number = 0,
) {
  const cosAngle = Math.cos(angle);
  const sinAngle = Math.sin(angle);
  const cosRotation = Math.cos(orbitRotation);
  const sinRotation = Math.sin(orbitRotation);

  // position relative to sun before rotation: center is at -focusOffset on X axis
  const localX = cosAngle * semiMajorAxis - focusOffset;
  const localY = sinAngle * semiMinorAxis;

  // rotate relative position around the sun in the XY plane
  const rotatedX = localX * cosRotation - localY * sinRotation;
  const rotatedY = localX * sinRotation + localY * cosRotation;
  outPosition.set(rotatedX, rotatedY, 0).add(sunPos);

  // analytical velocity before rotation: v = d/dt (pos)
  const localVelocityX = -semiMajorAxis * sinAngle * omega;
  const localVelocityY = semiMinorAxis * cosAngle * omega;

  // rotate analytical velocity by the same argument of periapsis
  const rotatedVelocityX = localVelocityX * cosRotation - localVelocityY * sinRotation;
  const rotatedVelocityY = localVelocityX * sinRotation + localVelocityY * cosRotation;
  outVelocity.set(rotatedVelocityX, rotatedVelocityY, 0);
}

/**
 * Calculates the position and velocity of an interstellar Comet along a hyperbolic trajectory
 *
 * Uses hyperbolic anomaly H around the Sun focus with a Keplerian rate factor so the Comet
 * enters at a steady asymptotic cruise speed, accelerates through periapsis, and exits cleanly.
 * Performance: Mutates outPosition and outVelocity to avoid allocations in useFrame.
 * @param hyperbolicAnomaly - Current hyperbolic anomaly parameter H
 * @param semiMajorAxis - Positive hyperbolic semi-major axis length a
 * @param semiMinorAxis - Hyperbolic semi-minor axis length b = a * sqrt(e^2 - 1)
 * @param focusOffset - Focal distance c = a * e from hyperbola center to the Sun
 * @param sunPos - World position of the Sun
 * @param outPosition - Output vector populated with world position
 * @param outVelocity - Output vector populated with analytical velocity
 * @param asymptoticOmega - Signed asymptotic mean motion (speed / semiMajorAxis) * direction
 * @param orbitRotation - Argument of periapsis in radians around the Sun
 */
export function getHyperbolicOrbitState(
  hyperbolicAnomaly: number,
  semiMajorAxis: number,
  semiMinorAxis: number,
  focusOffset: number,
  sunPos: Vector3,
  outPosition: Vector3,
  outVelocity: Vector3,
  asymptoticOmega: number,
  orbitRotation: number = 0,
): void {
  const coshAnomaly = Math.cosh(hyperbolicAnomaly);
  const sinhAnomaly = Math.sinh(hyperbolicAnomaly);
  const cosRotation = Math.cos(orbitRotation);
  const sinRotation = Math.sin(orbitRotation);
  const eccentricity = semiMajorAxis > 0 ? focusOffset / semiMajorAxis : 1.5;
  const keplerDenominator = Math.max(0.05, eccentricity * coshAnomaly - 1);
  // signed dH/dt follows Kepler's hyperbolic equation so speed peaks at periapsis (H = 0)
  const instantaneousRate = asymptoticOmega / keplerDenominator;

  // unrotated position relative to Sun: periapsis lies at +(focusOffset - semiMajorAxis) on X
  const localX = focusOffset - coshAnomaly * semiMajorAxis;
  const localY = sinhAnomaly * semiMinorAxis;

  // rotate relative position around the Sun in the XY plane
  const rotatedX = localX * cosRotation - localY * sinRotation;
  const rotatedY = localX * sinRotation + localY * cosRotation;
  outPosition.set(rotatedX, rotatedY, 0).add(sunPos);

  // analytical velocity before rotation: v = d/dH(pos) * dH/dt
  const localVelocityX = -semiMajorAxis * sinhAnomaly * instantaneousRate;
  const localVelocityY = semiMinorAxis * coshAnomaly * instantaneousRate;

  // rotate analytical velocity by the same argument of periapsis
  const rotatedVelocityX = localVelocityX * cosRotation - localVelocityY * sinRotation;
  const rotatedVelocityY = localVelocityX * sinRotation + localVelocityY * cosRotation;
  outVelocity.set(rotatedVelocityX, rotatedVelocityY, 0);
}

/**
 * Returns the Sun's standard gravitational parameter (mu = G * M * factor) acting on Comets
 * @param sunMass - Current mass of the central Sun
 */
export function getCometSunGravitationalParameter(sunMass: number): number {
  return (
    SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
    Math.max(0, sunMass) *
    SOLAR_SYSTEM_COMET_SUN_GRAVITY_FACTOR
  );
}

/**
 * Calculates the initial position and exact Keplerian vis-viva velocity for a bound Comet
 *
 * Derives the instantaneous eccentric anomaly rate dE/dt from the Sun's gravitational parameter
 * so the Comet starts on the intended elliptical orbit before Newtonian integration takes over.
 * Performance: Mutates outPosition and outVelocity to avoid allocations.
 * @param eccentricAnomaly - Initial eccentric anomaly angle in radians
 * @param semiMajorAxis - Semi-major axis length of the orbital ellipse
 * @param semiMinorAxis - Semi-minor axis length of the orbital ellipse
 * @param focusOffset - Distance from ellipse center to the Sun focus
 * @param sunPosition - World position of the Sun
 * @param outPosition - Output vector populated with world position
 * @param outVelocity - Output vector populated with vis-viva tangent velocity
 * @param orbitDirection - Orbital travel direction (1 counter-clockwise, -1 clockwise)
 * @param orbitRotation - Argument of periapsis in radians around the Sun
 * @param sunMass - Current mass of the central Sun
 */
export function getCometEllipticalInitialState(
  eccentricAnomaly: number,
  semiMajorAxis: number,
  semiMinorAxis: number,
  focusOffset: number,
  sunPosition: Vector3,
  outPosition: Vector3,
  outVelocity: Vector3,
  orbitDirection: 1 | -1 = 1,
  orbitRotation: number = 0,
  sunMass: number = PHYSICS_SUN_MASS,
): void {
  const safeSemiMajorAxis = Math.max(semiMajorAxis, 1e-3);
  const eccentricity = Math.min(0.9999, Math.max(0, focusOffset / safeSemiMajorAxis));
  const gravitationalParameter = getCometSunGravitationalParameter(sunMass);
  const meanMotion = Math.sqrt(
    gravitationalParameter / (safeSemiMajorAxis * safeSemiMajorAxis * safeSemiMajorAxis),
  );
  // convert mean motion n to instantaneous eccentric anomaly rate dE/dt = n / (1 - e cos E)
  const keplerDenominator = Math.max(0.05, 1 - eccentricity * Math.cos(eccentricAnomaly));
  const instantaneousRate = (meanMotion * orbitDirection) / keplerDenominator;

  getPlanetOrbitState(
    eccentricAnomaly,
    safeSemiMajorAxis,
    semiMinorAxis,
    focusOffset,
    sunPosition,
    outPosition,
    outVelocity,
    instantaneousRate,
    orbitRotation,
  );
}

/**
 * Configures a fresh deterministic hyperbolic flyby pass for an interstellar Comet
 *
 * Mutates the celestial body in place with zero heap allocations for geometry vectors,
 * increments orbitVersion so orbit lines refresh their slice lazily at ~15 Hz, and places
 * the Comet at its incoming entry boundary with exact Newtonian vis-viva velocity.
 * @param planet - Interstellar Comet celestial body to mutate in place
 * @param sunPos - World position of the Sun
 * @param passIndex - Zero-based pass index used to derive the deterministic pass seed
 * @param sunMass - Current mass of the central Sun
 */
export function configureInterstellarCometPass(
  planet: CelestialBodyData,
  sunPos: Vector3,
  passIndex: number,
  sunMass: number = PHYSICS_SUN_MASS,
): void {
  const passRandom = seededRandom((planet.interstellarSeed ?? 1) + passIndex * 7919);
  const systemOuterRadius = Math.max(
    planet.interstellarSystemRadius ?? 200,
    SOLAR_SYSTEM_COMET_MIN_PERIAPSIS + 40,
  );
  const maxPeriapsis = Math.max(
    SOLAR_SYSTEM_COMET_MIN_PERIAPSIS + 10,
    systemOuterRadius * SOLAR_SYSTEM_INTERSTELLAR_COMET_PERIAPSIS_MAX_FACTOR,
  );
  const periapsis =
    SOLAR_SYSTEM_COMET_MIN_PERIAPSIS +
    passRandom() * (maxPeriapsis - SOLAR_SYSTEM_COMET_MIN_PERIAPSIS);
  const eccentricity =
    SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MIN +
    passRandom() *
      (SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MAX -
        SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MIN);

  // compute hyperbolic semi-axes from periapsis r_p = a * (e - 1)
  const semiMajorAxis = periapsis / (eccentricity - 1);
  const semiMinorAxis = semiMajorAxis * Math.sqrt(eccentricity * eccentricity - 1);
  const focusOffset = semiMajorAxis * eccentricity;

  // derive symmetric anomaly limit H_max where radius equals the entry/exit boundary
  const boundaryRadius = Math.max(
    periapsis + 60,
    systemOuterRadius * SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_MULTIPLIER +
      SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_PADDING,
  );
  const coshBoundary = Math.max(1.01, (boundaryRadius / semiMajorAxis + 1) / eccentricity);
  const hyperbolicBound = Math.acosh(coshBoundary);

  const orbitRotation = passRandom() * Math.PI * 2;
  const orbitDirection: 1 | -1 = passRandom() < 0.5 ? -1 : 1;
  // derive hyperbolic asymptotic speed v_inf = sqrt(mu / a) to match Newtonian vis-viva physics
  const gravitationalParameter = getCometSunGravitationalParameter(sunMass);
  const interstellarSpeed = Math.sqrt(gravitationalParameter / Math.max(semiMajorAxis, 1e-3));
  const entryAnomaly = -orbitDirection * hyperbolicBound;
  const asymptoticOmega = (interstellarSpeed / semiMajorAxis) * orbitDirection;

  planet.semiMajorAxis = semiMajorAxis;
  planet.semiMinorAxis = semiMinorAxis;
  planet.focusOffset = focusOffset;
  planet.orbitRotation = orbitRotation;
  planet.orbitDirection = orbitDirection;
  planet.hyperbolicBound = hyperbolicBound;
  planet.interstellarSpeed = interstellarSpeed;
  planet.interstellarBoundaryRadius = boundaryRadius;
  planet.interstellarPassIndex = passIndex;
  planet.isDormant = false;
  planet.interstellarCooldownRemaining = 0;
  planet.currentAngle = entryAnomaly;
  planet.orbitVersion = (planet.orbitVersion ?? 0) + 1;

  getHyperbolicOrbitState(
    entryAnomaly,
    semiMajorAxis,
    semiMinorAxis,
    focusOffset,
    sunPos,
    planet.position,
    planet.velocity,
    asymptoticOmega,
    orbitRotation,
  );
}

/**
 * Computes total Newtonian XY gravitational acceleration acting on a Comet from the Sun and active planets
 *
 * Uses exact inverse-square gravity for the Sun so unperturbed two-body orbits do not precess,
 * and softened inverse-square gravity for active planets to avoid singularities during close flybys.
 * Performance: Mutates outAcceleration in place with zero heap allocations.
 * @param cometPositionX - Current world X coordinate of the Comet
 * @param cometPositionY - Current world Y coordinate of the Comet
 * @param sunPosition - World position of the Sun
 * @param sunMass - Current mass of the Sun
 * @param allBodies - Optional array of celestial bodies containing active planets
 * @param annihilatedPlanets - Optional set of annihilated planet indices excluded from gravity
 * @param outAcceleration - Output vector populated with XY acceleration
 */
export function computeCometGravityAcceleration(
  cometPositionX: number,
  cometPositionY: number,
  sunPosition: Vector3,
  sunMass: number,
  allBodies: CelestialBodyData[] | undefined,
  annihilatedPlanets: Set<number> | undefined,
  outAcceleration: Vector3,
): void {
  // start with exact inverse-square gravity from the central Sun
  const sunDeltaX = sunPosition.x - cometPositionX;
  const sunDeltaY = sunPosition.y - cometPositionY;
  const sunDistanceSquared = Math.max(sunDeltaX * sunDeltaX + sunDeltaY * sunDeltaY, 1.0);
  const sunDistance = Math.sqrt(sunDistanceSquared);
  const sunAccelerationMagnitude = getCometSunGravitationalParameter(sunMass) / sunDistanceSquared;
  let accelerationX = (sunDeltaX / sunDistance) * sunAccelerationMagnitude;
  let accelerationY = (sunDeltaY / sunDistance) * sunAccelerationMagnitude;

  // add softened Newtonian pull from every active non-dormant planet
  if (allBodies && SOLAR_SYSTEM_COMET_PLANET_GRAVITY_FACTOR > 0) {
    for (let bodyIndex = 0; bodyIndex < allBodies.length; bodyIndex++) {
      const body = allBodies[bodyIndex];
      if (!body.isPlanet || body.isDormant || annihilatedPlanets?.has(bodyIndex)) {
        continue;
      }
      const deltaX = body.position.x - cometPositionX;
      const deltaY = body.position.y - cometPositionY;
      const distanceSquared = deltaX * deltaX + deltaY * deltaY;
      if (distanceSquared < 1e-6) {
        continue;
      }
      const softeningRadius = body.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
      const softenedDistanceSquared = Math.max(
        distanceSquared + softeningRadius * softeningRadius,
        0.5,
      );
      const distance = Math.sqrt(distanceSquared);
      const accelerationMagnitude =
        (SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
          body.mass *
          SOLAR_SYSTEM_COMET_PLANET_GRAVITY_FACTOR) /
        softenedDistanceSquared;
      accelerationX += (deltaX / distance) * accelerationMagnitude;
      accelerationY += (deltaY / distance) * accelerationMagnitude;
    }
  }

  outAcceleration.set(accelerationX, accelerationY, 0);
}

/**
 * Predicts a Comet's short forward trajectory relative to the Sun under Sun and planet gravity
 *
 * Evaluates active planets analytically at each future timestamp without mutating live bodies,
 * stopping early if the predicted path enters the Sun or an active planet core.
 * Performance: Writes into pre-allocated outPointsXY with zero heap allocations.
 * @param comet - Comet celestial body to predict from
 * @param allBodies - Full celestial body array containing the Sun and planets
 * @param annihilatedPlanets - Set of annihilated planet indices excluded from gravity and impacts
 * @param segmentCount - Maximum number of forward segments to integrate
 * @param durationSeconds - Total physics lookahead duration in seconds
 * @param outPointsXY - Pre-allocated Float32Array of length >= (segmentCount + 1) * 2
 */
export function predictCometTrajectory(
  comet: CelestialBodyData,
  allBodies: CelestialBodyData[],
  annihilatedPlanets: Set<number> | undefined,
  segmentCount: number,
  durationSeconds: number,
  outPointsXY: Float32Array,
): number {
  const sunBody = allBodies[0];
  if (!sunBody || segmentCount <= 0 || durationSeconds <= 0) {
    return 0;
  }

  const sunPosition = sunBody.position;
  const sunMass = sunBody.isSun ? sunBody.mass : PHYSICS_SUN_MASS;
  const sunGravityParameter = getCometSunGravitationalParameter(sunMass);
  const sunCollisionRadius = sunBody.radius + comet.radius;
  const sunCollisionRadiusSquared = sunCollisionRadius * sunCollisionRadius;

  let currentX = comet.position.x;
  let currentY = comet.position.y;
  let velocityX = comet.velocity.x;
  let velocityY = comet.velocity.y;

  // store initial point relative to the Sun
  outPointsXY[0] = currentX - sunPosition.x;
  outPointsXY[1] = currentY - sunPosition.y;

  const segmentDeltaTime = durationSeconds / segmentCount;
  const substepsPerSegment = segmentDeltaTime > 0.005 ? 2 : 1;
  const substepDeltaTime = segmentDeltaTime / substepsPerSegment;
  let elapsedTime = 0;
  let validSegments = 0;

  for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex++) {
    let impacted = false;

    for (let substepIndex = 0; substepIndex < substepsPerSegment; substepIndex++) {
      const sampleTime = elapsedTime + substepDeltaTime;

      // start with exact Sun gravity
      const sunDeltaX = sunPosition.x - currentX;
      const sunDeltaY = sunPosition.y - currentY;
      const sunDistanceSquared = Math.max(sunDeltaX * sunDeltaX + sunDeltaY * sunDeltaY, 1.0);
      const sunDistance = Math.sqrt(sunDistanceSquared);
      const sunAccelerationMagnitude = sunGravityParameter / sunDistanceSquared;
      let accelerationX = (sunDeltaX / sunDistance) * sunAccelerationMagnitude;
      let accelerationY = (sunDeltaY / sunDistance) * sunAccelerationMagnitude;

      // add gravity from each active planet evaluated analytically at sampleTime
      if (SOLAR_SYSTEM_COMET_PLANET_GRAVITY_FACTOR > 0) {
        for (let bodyIndex = 1; bodyIndex < allBodies.length; bodyIndex++) {
          const body = allBodies[bodyIndex];
          if (!body.isPlanet || body.isDormant || annihilatedPlanets?.has(bodyIndex)) {
            continue;
          }
          const signedOmega = SOLAR_SYSTEM_PLANET_OMEGA * (body.orbitDirection ?? 1);
          const futureAngle = (body.currentAngle || 0) + sampleTime * signedOmega;
          getPlanetOrbitState(
            futureAngle,
            body.semiMajorAxis || 0,
            body.semiMinorAxis || 0,
            body.focusOffset || 0,
            sunPosition,
            _predictPlanetPosition,
            _predictPlanetVelocity,
            signedOmega,
            body.orbitRotation ?? 0,
          );

          const deltaX = _predictPlanetPosition.x - currentX;
          const deltaY = _predictPlanetPosition.y - currentY;
          const distanceSquared = deltaX * deltaX + deltaY * deltaY;
          if (distanceSquared < 1e-6) {
            continue;
          }
          const softeningRadius = body.radius * SOLAR_SYSTEM_GRAVITY_SOFTENING_FACTOR;
          const softenedDistanceSquared = Math.max(
            distanceSquared + softeningRadius * softeningRadius,
            0.5,
          );
          const distance = Math.sqrt(distanceSquared);
          const accelerationMagnitude =
            (SOLAR_SYSTEM_GRAVITATIONAL_CONSTANT *
              body.mass *
              SOLAR_SYSTEM_COMET_PLANET_GRAVITY_FACTOR) /
            softenedDistanceSquared;
          accelerationX += (deltaX / distance) * accelerationMagnitude;
          accelerationY += (deltaY / distance) * accelerationMagnitude;
        }
      }

      _predictAcceleration.set(accelerationX, accelerationY, 0);
      velocityX += _predictAcceleration.x * substepDeltaTime;
      velocityY += _predictAcceleration.y * substepDeltaTime;

      // clamp predicted speed to the global simulation cap
      const speedSquared = velocityX * velocityX + velocityY * velocityY;
      const maxSpeedSquared = SOLAR_SYSTEM_VELOCITY_MAX * SOLAR_SYSTEM_VELOCITY_MAX;
      if (speedSquared > maxSpeedSquared) {
        const speedScale = SOLAR_SYSTEM_VELOCITY_MAX / Math.sqrt(speedSquared);
        velocityX *= speedScale;
        velocityY *= speedScale;
      }

      currentX += velocityX * substepDeltaTime;
      currentY += velocityY * substepDeltaTime;
      elapsedTime = sampleTime;

      // stop early if predicted path collides with the Sun
      const relativeSunX = currentX - sunPosition.x;
      const relativeSunY = currentY - sunPosition.y;
      if (relativeSunX * relativeSunX + relativeSunY * relativeSunY <= sunCollisionRadiusSquared) {
        impacted = true;
        break;
      }

      // stop early if predicted path collides with an active planet core
      for (let bodyIndex = 1; bodyIndex < allBodies.length; bodyIndex++) {
        const body = allBodies[bodyIndex];
        if (!body.isPlanet || body.isDormant || annihilatedPlanets?.has(bodyIndex)) {
          continue;
        }
        const signedOmega = SOLAR_SYSTEM_PLANET_OMEGA * (body.orbitDirection ?? 1);
        const futureAngle = (body.currentAngle || 0) + elapsedTime * signedOmega;
        getPlanetOrbitState(
          futureAngle,
          body.semiMajorAxis || 0,
          body.semiMinorAxis || 0,
          body.focusOffset || 0,
          sunPosition,
          _predictPlanetPosition,
          _predictPlanetVelocity,
          signedOmega,
          body.orbitRotation ?? 0,
        );
        const planetDeltaX = currentX - _predictPlanetPosition.x;
        const planetDeltaY = currentY - _predictPlanetPosition.y;
        const collisionRadius = body.radius + comet.radius;
        if (
          planetDeltaX * planetDeltaX + planetDeltaY * planetDeltaY <=
          collisionRadius * collisionRadius
        ) {
          impacted = true;
          break;
        }
      }

      if (impacted) {
        break;
      }
    }

    const writeOffset = (segmentIndex + 1) * 2;
    outPointsXY[writeOffset] = currentX - sunPosition.x;
    outPointsXY[writeOffset + 1] = currentY - sunPosition.y;
    validSegments = segmentIndex + 1;

    if (impacted) {
      break;
    }
  }

  return validSegments;
}

/**
 * detects collisions between celestial bodies.
 */
export function checkAnnihilationCollisions(
  planets: CelestialBodyData[],
  annihilatedPlanets: Set<number>,
  annihilatedRings: Set<number>,
  outResult: AnnihilationResult,
): void {
  outResult.annihilatedPlanets.length = 0;
  outResult.annihilatedRings.length = 0;

  for (let i = 0; i < planets.length; i++) {
    for (let j = i + 1; j < planets.length; j++) {
      const p1 = planets[i];
      const p2 = planets[j];
      const distSq = p1.position.distanceToSquared(p2.position);

      const p1Active =
        !p1.isDormant && !annihilatedPlanets.has(i) && !outResult.annihilatedPlanets.includes(i);
      const p2Active =
        !p2.isDormant && !annihilatedPlanets.has(j) && !outResult.annihilatedPlanets.includes(j);
      const p1RingActive =
        p1.hasRings && !annihilatedRings.has(i) && !outResult.annihilatedRings.includes(i);
      const p2RingActive =
        p2.hasRings && !annihilatedRings.has(j) && !outResult.annihilatedRings.includes(j);

      const p1Radius = p1.radius;
      const p2Radius = p2.radius;

      if (p1Active && p2Active && distSq < (p1Radius + p2Radius) * (p1Radius + p2Radius)) {
        if (!p1.isSun && !outResult.annihilatedPlanets.includes(i)) {
          outResult.annihilatedPlanets.push(i);
        }
        if (!p2.isSun && !outResult.annihilatedPlanets.includes(j)) {
          outResult.annihilatedPlanets.push(j);
        }
      }

      if (
        p1Active &&
        p2RingActive &&
        distSq < (p1Radius + (p2.ringOuterRadius || 0)) * (p1Radius + (p2.ringOuterRadius || 0))
      ) {
        if (!outResult.annihilatedRings.includes(j)) {
          outResult.annihilatedRings.push(j);
        }
        if (!p1.isSun && !outResult.annihilatedPlanets.includes(i)) {
          outResult.annihilatedPlanets.push(i);
        }
      }
      if (
        p2Active &&
        p1RingActive &&
        distSq < (p2Radius + (p1.ringOuterRadius || 0)) * (p2Radius + (p1.ringOuterRadius || 0))
      ) {
        if (!outResult.annihilatedRings.includes(i)) {
          outResult.annihilatedRings.push(i);
        }
        if (!p2.isSun && !outResult.annihilatedPlanets.includes(j)) {
          outResult.annihilatedPlanets.push(j);
        }
      }

      if (
        p1RingActive &&
        p2RingActive &&
        distSq <
          ((p1.ringOuterRadius || 0) + (p2.ringOuterRadius || 0)) *
            ((p1.ringOuterRadius || 0) + (p2.ringOuterRadius || 0))
      ) {
        if (!outResult.annihilatedRings.includes(i)) {
          outResult.annihilatedRings.push(i);
        }
        if (!outResult.annihilatedRings.includes(j)) {
          outResult.annihilatedRings.push(j);
        }
      }
    }
  }
}

/**
 * Updates planet and Comet position and velocity for a simulation step
 *
 * Planets advance along analytical elliptical orbits while both regular and interstellar
 * Comets integrate freely under Newtonian gravity from the Sun and active planets.
 * Performance: Mutates planet.position and planet.velocity in place to avoid allocations.
 * @param planet - Celestial body to advance
 * @param sunPos - World position of the Sun
 * @param dt - Simulation time step in physics seconds
 * @param isAnnihilated - Whether this body has been Annihilated and should remain frozen
 * @param allBodies - Optional full celestial body array used for Comet gravity
 * @param annihilatedPlanets - Optional set of annihilated planet indices excluded from gravity
 */
export function calculatePlanetNextState(
  planet: CelestialBodyData,
  sunPos: Vector3,
  dt: number,
  isAnnihilated: boolean = false,
  allBodies?: CelestialBodyData[],
  annihilatedPlanets?: Set<number>,
) {
  if (isAnnihilated) {
    return planet.currentAngle || 0;
  }

  // integrate regular and interstellar Comets under Newtonian Sun and active planet gravity
  if (planet.isComet) {
    const sunMass = allBodies?.[0]?.isSun ? allBodies[0].mass : PHYSICS_SUN_MASS;

    if (planet.isInterstellar && planet.isDormant) {
      const remainingCooldown = (planet.interstellarCooldownRemaining ?? 0) - dt;
      planet.interstellarCooldownRemaining = remainingCooldown;
      if (remainingCooldown <= 0) {
        configureInterstellarCometPass(
          planet,
          sunPos,
          (planet.interstellarPassIndex ?? 0) + 1,
          sunMass,
        );
      }
      return planet.currentAngle || 0;
    }

    if (dt > 0) {
      computeCometGravityAcceleration(
        planet.position.x,
        planet.position.y,
        sunPos,
        sunMass,
        allBodies,
        annihilatedPlanets,
        _cometAcceleration,
      );

      // symplectic Euler step preserves orbital energy far better than explicit Euler
      planet.velocity.x += _cometAcceleration.x * dt;
      planet.velocity.y += _cometAcceleration.y * dt;
      planet.velocity.z = 0;

      const speedSquared =
        planet.velocity.x * planet.velocity.x + planet.velocity.y * planet.velocity.y;
      const maxSpeedSquared = SOLAR_SYSTEM_VELOCITY_MAX * SOLAR_SYSTEM_VELOCITY_MAX;
      if (speedSquared > maxSpeedSquared) {
        const speedScale = SOLAR_SYSTEM_VELOCITY_MAX / Math.sqrt(speedSquared);
        planet.velocity.x *= speedScale;
        planet.velocity.y *= speedScale;
      }

      planet.position.x += planet.velocity.x * dt;
      planet.position.y += planet.velocity.y * dt;
      planet.position.z = 0;

      // transition outbound interstellar Comets to dormant cooldown past their outer boundary
      if (planet.isInterstellar) {
        const relativeX = planet.position.x - sunPos.x;
        const relativeY = planet.position.y - sunPos.y;
        const distanceSquared = relativeX * relativeX + relativeY * relativeY;
        const radialDot = relativeX * planet.velocity.x + relativeY * planet.velocity.y;
        const boundaryRadius =
          planet.interstellarBoundaryRadius ??
          Math.max(
            (planet.interstellarSystemRadius ?? 200) *
              SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_MULTIPLIER +
              SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_PADDING,
            SOLAR_SYSTEM_COMET_MIN_PERIAPSIS + 60,
          );
        if (distanceSquared > boundaryRadius * boundaryRadius && radialDot > 0) {
          const cooldownRandom = seededRandom(
            (planet.interstellarSeed ?? 1) + (planet.interstellarPassIndex ?? 0) * 104729 + 17,
          );
          planet.isDormant = true;
          planet.interstellarCooldownRemaining =
            SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MIN +
            cooldownRandom() *
              (SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MAX -
                SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MIN);
          planet.velocity.set(0, 0, 0);
        }
      }
    }

    return planet.currentAngle || 0;
  }

  const orbitDirection = planet.orbitDirection ?? 1;
  const signedOmega = SOLAR_SYSTEM_PLANET_OMEGA * orbitDirection;
  const nextAngle = (planet.currentAngle || 0) + dt * signedOmega;

  getPlanetOrbitState(
    nextAngle,
    planet.semiMajorAxis || 0,
    planet.semiMinorAxis || 0,
    planet.focusOffset || 0,
    sunPos,
    planet.position,
    planet.velocity,
    signedOmega,
    planet.orbitRotation ?? 0,
  );

  return nextAngle;
}
