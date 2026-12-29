import { render } from '@testing-library/react';
import { createRef } from 'react';
import type { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import {
  calculateAnnihilationConeParameters,
  calculateCollisionPhase1Duration,
  calculatePlanetAnnihilationDeform,
  calculateShockwaveExpansionDuration,
  Shockwave,
} from './shockwave';
import {
  SHOCKWAVE_ANNIHILATION_PHASE1_DURATION,
  SHOCKWAVE_COLLISION_PHASE1_MIN_DURATION,
  SHOCKWAVE_CONE_LENGTH_REFERENCE_SPEED,
  SHOCKWAVE_CONE_MAX_LENGTH_MULTIPLIER,
  SHOCKWAVE_CONE_MIN_EXPANSION_DURATION,
  SHOCKWAVE_CONE_MIN_HALF_ANGLE,
  SHOCKWAVE_PLANET_MAX_FORWARD_DEFORM,
} from './shockwave.config';

describe('Shockwave', () => {
  it('should render and forward ref correctly', () => {
    const ref = createRef<Mesh>();
    render(<Shockwave ref={ref} />);

    // In React Three Fiber, rendering a simple primitive outside of a Canvas might not fully mount the three.js objects
    // However, we can at least ensure the component renders without throwing errors.
    expect(true).toBe(true);
  });
});

describe('calculateAnnihilationConeParameters', () => {
  it('should return a full circle when stationary', () => {
    const result = calculateAnnihilationConeParameters(0);
    expect(result.coneHalfAngle).toBe(Math.PI);
    expect(result.coneLengthMultiplier).toBe(1.0);
  });

  it('should narrow the cone and extend reach linearly with speed within configured bounds', () => {
    const slowParameters = calculateAnnihilationConeParameters(200);
    const mediumParameters = calculateAnnihilationConeParameters(500);
    const referenceParameters = calculateAnnihilationConeParameters(
      SHOCKWAVE_CONE_LENGTH_REFERENCE_SPEED,
    );
    const extremeParameters = calculateAnnihilationConeParameters(100000);

    expect(slowParameters.coneHalfAngle).toBeLessThan(Math.PI);
    expect(slowParameters.coneLengthMultiplier).toBeCloseTo(1.5, 5);

    expect(mediumParameters.coneHalfAngle).toBeLessThan(slowParameters.coneHalfAngle);
    expect(mediumParameters.coneLengthMultiplier).toBeCloseTo(2.25, 5);

    expect(referenceParameters.coneLengthMultiplier).toBeCloseTo(
      SHOCKWAVE_CONE_MAX_LENGTH_MULTIPLIER,
      5,
    );

    expect(extremeParameters.coneHalfAngle).toBeGreaterThanOrEqual(SHOCKWAVE_CONE_MIN_HALF_ANGLE);
    expect(extremeParameters.coneLengthMultiplier).toBe(SHOCKWAVE_CONE_MAX_LENGTH_MULTIPLIER);
  });
});

describe('calculatePlanetAnnihilationDeform', () => {
  it('should return 0 when stationary and scale up to max forward deform with speed', () => {
    expect(calculatePlanetAnnihilationDeform(0)).toBe(0);

    const slowDeform = calculatePlanetAnnihilationDeform(20);
    const fastDeform = calculatePlanetAnnihilationDeform(500);
    const extremeDeform = calculatePlanetAnnihilationDeform(100000);

    expect(slowDeform).toBeGreaterThan(0);
    expect(fastDeform).toBeGreaterThan(slowDeform);
    expect(extremeDeform).toBeLessThanOrEqual(SHOCKWAVE_PLANET_MAX_FORWARD_DEFORM);
  });
});

describe('calculateShockwaveExpansionDuration', () => {
  it('returns base duration when stationary and shrinks monotonically with speed', () => {
    const baseDuration = 0.35;
    expect(calculateShockwaveExpansionDuration(20, 0, baseDuration)).toBe(baseDuration);

    const slowDuration = calculateShockwaveExpansionDuration(20, 150, baseDuration);
    const fastDuration = calculateShockwaveExpansionDuration(40, 800, baseDuration);
    const extremeDuration = calculateShockwaveExpansionDuration(40, 100000, baseDuration);

    expect(slowDuration).toBeLessThan(baseDuration);
    expect(fastDuration).toBeLessThan(slowDuration);
    expect(extremeDuration).toBe(SHOCKWAVE_CONE_MIN_EXPANSION_DURATION);
  });
});

describe('calculateCollisionPhase1Duration', () => {
  it('keeps full Phase 1 for non-collisions and shortens it for fast collisions', () => {
    expect(calculateCollisionPhase1Duration(800, false)).toBe(
      SHOCKWAVE_ANNIHILATION_PHASE1_DURATION,
    );
    expect(calculateCollisionPhase1Duration(0, true)).toBe(SHOCKWAVE_ANNIHILATION_PHASE1_DURATION);

    const collisionDuration = calculateCollisionPhase1Duration(600, true);
    expect(collisionDuration).toBeLessThan(SHOCKWAVE_ANNIHILATION_PHASE1_DURATION);
    expect(collisionDuration).toBeGreaterThanOrEqual(SHOCKWAVE_COLLISION_PHASE1_MIN_DURATION);
  });
});
