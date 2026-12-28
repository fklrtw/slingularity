/**
 * Solar system orbital mechanics and collision physics.
 * Made with the help of Gemini.
 */
import type { Vector3 } from 'three';
import type { CelestialBodyData } from '../entities/planet';
import {
  SOLAR_SYSTEM_COMET_MIN_PERIAPSIS,
  SOLAR_SYSTEM_COMET_OMEGA,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_MULTIPLIER,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_BOUNDARY_PADDING,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MAX,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_COOLDOWN_MIN,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MAX,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_ECCENTRICITY_MIN,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_PERIAPSIS_MAX_FACTOR,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MAX,
  SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN,
  SOLAR_SYSTEM_PLANET_OMEGA,
} from '../entities/solar-system.config';
import { seededRandom } from '../utils/random';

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
 * Configures a fresh deterministic hyperbolic flyby pass for an interstellar Comet
 *
 * Mutates the celestial body in place with zero heap allocations for geometry vectors,
 * increments orbitVersion so orbit lines refresh their slice lazily at ~15 Hz, and places
 * the Comet at its incoming entry boundary.
 * @param planet - Interstellar Comet celestial body to mutate in place
 * @param sunPos - World position of the Sun
 * @param passIndex - Zero-based pass index used to derive the deterministic pass seed
 */
export function configureInterstellarCometPass(
  planet: CelestialBodyData,
  sunPos: Vector3,
  passIndex: number,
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
  const interstellarSpeed =
    SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN +
    passRandom() *
      (SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MAX - SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN);
  const entryAnomaly = -orbitDirection * hyperbolicBound;
  const asymptoticOmega = (interstellarSpeed / semiMajorAxis) * orbitDirection;

  planet.semiMajorAxis = semiMajorAxis;
  planet.semiMinorAxis = semiMinorAxis;
  planet.focusOffset = focusOffset;
  planet.orbitRotation = orbitRotation;
  planet.orbitDirection = orbitDirection;
  planet.hyperbolicBound = hyperbolicBound;
  planet.interstellarSpeed = interstellarSpeed;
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
 * updates planet position and velocity using analytical elliptical formulas.
 * Performance: Mutates outPosition and outVelocity to avoid allocations.
 */
export function calculatePlanetNextState(
  planet: CelestialBodyData,
  sunPos: Vector3,
  dt: number,
  isAnnihilated: boolean = false,
) {
  if (isAnnihilated) {
    return planet.currentAngle || 0;
  }

  // advance interstellar Comets along open hyperbolic trajectories with periodic flybys
  if (planet.isInterstellar) {
    if (planet.isDormant) {
      const remainingCooldown = (planet.interstellarCooldownRemaining ?? 0) - dt;
      planet.interstellarCooldownRemaining = remainingCooldown;
      if (remainingCooldown <= 0) {
        configureInterstellarCometPass(planet, sunPos, (planet.interstellarPassIndex ?? 0) + 1);
      }
      return planet.currentAngle ?? 0;
    }

    const semiMajorAxis = planet.semiMajorAxis || 1;
    const semiMinorAxis = planet.semiMinorAxis || 1;
    const focusOffset = planet.focusOffset || 1.5;
    const eccentricity = focusOffset / semiMajorAxis;
    const orbitDirection = planet.orbitDirection ?? 1;
    const interstellarSpeed = planet.interstellarSpeed ?? SOLAR_SYSTEM_INTERSTELLAR_COMET_SPEED_MIN;
    const asymptoticOmega = (interstellarSpeed / semiMajorAxis) * orbitDirection;
    const currentAnomaly = planet.currentAngle || 0;
    const keplerDenominator = Math.max(0.05, eccentricity * Math.cosh(currentAnomaly) - 1);
    const nextAnomaly = currentAnomaly + (dt * asymptoticOmega) / keplerDenominator;
    const hyperbolicBound = planet.hyperbolicBound ?? 2.0;

    // transition to dormant cooldown once the Comet exits past the outer boundary
    if (nextAnomaly * orbitDirection > hyperbolicBound) {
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
      return nextAnomaly;
    }

    getHyperbolicOrbitState(
      nextAnomaly,
      semiMajorAxis,
      semiMinorAxis,
      focusOffset,
      sunPos,
      planet.position,
      planet.velocity,
      asymptoticOmega,
      planet.orbitRotation ?? 0,
    );

    return nextAnomaly;
  }

  const baseOmega = planet.isComet ? SOLAR_SYSTEM_COMET_OMEGA : SOLAR_SYSTEM_PLANET_OMEGA;
  const orbitDirection = planet.orbitDirection ?? 1;
  const signedOmega = baseOmega * orbitDirection;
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
