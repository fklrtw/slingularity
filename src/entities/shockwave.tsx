import { forwardRef, useEffect, useMemo } from 'react';
import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  type Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
} from 'three';
import { useThemeColors } from '../hooks/use-theme-colors';
import { useGameStore } from '../store';
import { paintFragmentShader, planeVertexShader } from './planet';
import {
  SHOCKWAVE_ANNIHILATION_PHASE1_DURATION,
  SHOCKWAVE_COLLISION_PHASE1_MIN_DURATION,
  SHOCKWAVE_CONE_EDGE_SOFTNESS,
  SHOCKWAVE_CONE_EXPANSION_SPEED_MULTIPLIER,
  SHOCKWAVE_CONE_FALLBACK_HALF_ANGLE,
  SHOCKWAVE_CONE_HALF_SPEED,
  SHOCKWAVE_CONE_LENGTH_REFERENCE_SPEED,
  SHOCKWAVE_CONE_MAX_LENGTH_MULTIPLIER,
  SHOCKWAVE_CONE_MIN_EXPANSION_DURATION,
  SHOCKWAVE_CONE_MIN_HALF_ANGLE,
  SHOCKWAVE_PLANET_DEFORM_HALF_SPEED,
  SHOCKWAVE_PLANET_MAX_FORWARD_DEFORM,
  SHOCKWAVE_SEGMENTS,
} from './shockwave.config';
import { SPACESHIP_SPEED_MULTIPLIER } from './spaceship.config';

/**
 * Computed cone geometry parameters for an Annihilation shockwave
 */
export interface AnnihilationConeParameters {
  /** Half-angle of the forward plasma cone in radians (Math.PI for stationary circles) */
  coneHalfAngle: number;
  /** Forward reach multiplier relative to the base radius */
  coneLengthMultiplier: number;
}

/**
 * Computes speed-scaled cone opening angle and forward reach for an Annihilation shockwave
 *
 * Stationary objects remain circular (half-angle Math.PI, length multiplier 1.0).
 * Faster objects form narrower, longer forward cones bounded by shockwave configuration.
 * @param speed - Linear speed magnitude at the moment of Annihilation
 */
export function calculateAnnihilationConeParameters(speed: number): AnnihilationConeParameters {
  if (speed <= 1e-4) {
    return {
      coneHalfAngle: Math.PI,
      coneLengthMultiplier: 1.0,
    };
  }

  // asymptotic curve narrows cone angle smoothly across Comet/Spaceship velocities
  const normalizedAngleSpeed = speed / (speed + SHOCKWAVE_CONE_HALF_SPEED);
  const angleSpeedFactor = Math.min(1.0, Math.max(0.0, Math.sqrt(normalizedAngleSpeed)));
  const coneHalfAngle = Math.PI - angleSpeedFactor * (Math.PI - SHOCKWAVE_CONE_MIN_HALF_ANGLE);

  // linear scaling gives clearly distinct cone lengths from slow to max speed
  const lengthSpeedFactor = Math.min(
    1.0,
    Math.max(0.0, speed / SHOCKWAVE_CONE_LENGTH_REFERENCE_SPEED),
  );
  const coneLengthMultiplier =
    1.0 + lengthSpeedFactor * (SHOCKWAVE_CONE_MAX_LENGTH_MULTIPLIER - 1.0);

  return {
    coneHalfAngle,
    coneLengthMultiplier,
  };
}

/**
 * Computes the forward bulge factor for a moving Planet's circular Annihilation wave
 *
 * Stationary Planets stay perfectly circular (0). Faster Planets deform smoothly forward
 * into an egg shape up to SHOCKWAVE_PLANET_MAX_FORWARD_DEFORM.
 * @param speed - Linear speed magnitude at the moment of Annihilation
 */
export function calculatePlanetAnnihilationDeform(speed: number): number {
  if (speed <= 1e-4) {
    return 0;
  }

  // dedicated half-speed curve keeps slow planet deformation unchanged
  const normalizedSpeed = speed / (speed + SHOCKWAVE_PLANET_DEFORM_HALF_SPEED);
  const speedFactor = Math.min(1.0, Math.max(0.0, Math.sqrt(normalizedSpeed)));
  return speedFactor * SHOCKWAVE_PLANET_MAX_FORWARD_DEFORM;
}

/**
 * Computes velocity-scaled expansion duration so fast crash cones rush outward ahead of impact
 *
 * Adds the object's scaled world speed onto the baseline wavefront speed and clamps the
 * resulting duration so ultra-fast collisions remain readable.
 * @param coneReach - forward reach of the cone in world units
 * @param effectiveSpeed - effective pre-collision and impact speed in simulation units per second
 * @param baseDuration - baseline expansion duration in seconds for stationary bursts
 */
export function calculateShockwaveExpansionDuration(
  coneReach: number,
  effectiveSpeed: number,
  baseDuration: number,
): number {
  if (effectiveSpeed <= 1e-4 || coneReach <= 0) {
    return baseDuration;
  }

  const baseWavefrontSpeed = coneReach / Math.max(baseDuration, 0.01);
  const velocityWavefrontSpeed =
    effectiveSpeed * SPACESHIP_SPEED_MULTIPLIER * SHOCKWAVE_CONE_EXPANSION_SPEED_MULTIPLIER;
  const wavefrontSpeed = baseWavefrontSpeed + velocityWavefrontSpeed;
  return Math.max(
    SHOCKWAVE_CONE_MIN_EXPANSION_DURATION,
    Math.min(baseDuration, coneReach / wavefrontSpeed),
  );
}

/**
 * Computes Phase 1 collapse duration, shortening it for high-speed celestial collisions
 * @param effectiveSpeed - effective pre-collision and impact speed in simulation units per second
 * @param isCollision - true when the body was Annihilated by a physical collision
 */
export function calculateCollisionPhase1Duration(
  effectiveSpeed: number,
  isCollision: boolean,
): number {
  if (!isCollision || effectiveSpeed <= 1e-4) {
    return SHOCKWAVE_ANNIHILATION_PHASE1_DURATION;
  }

  const speedFactor = effectiveSpeed / (effectiveSpeed + SHOCKWAVE_CONE_HALF_SPEED);
  return (
    SHOCKWAVE_ANNIHILATION_PHASE1_DURATION -
    speedFactor * (SHOCKWAVE_ANNIHILATION_PHASE1_DURATION - SHOCKWAVE_COLLISION_PHASE1_MIN_DURATION)
  );
}

// hoist static shockwave geometries to module scope to avoid reallocating GPU buffers on remount
const sharedShockwaveCircleGeometry = new CircleGeometry(1, SHOCKWAVE_SEGMENTS);
const sharedShockwaveWedgeGeometry = new CircleGeometry(
  1,
  SHOCKWAVE_SEGMENTS,
  -SHOCKWAVE_CONE_FALLBACK_HALF_ANGLE,
  SHOCKWAVE_CONE_FALLBACK_HALF_ANGLE * 2,
);

/**
 * Planar Annihilation shockwave mesh for the Spaceship
 *
 * Uses the shared soft-edged forward plasma cone shader in advanced shader mode
 * and falls back to a flat forward wedge geometry with additive basic material otherwise.
 */
export const Shockwave = forwardRef<Mesh>((_props, ref) => {
  const { themePrimary } = useThemeColors();
  const shaderQuality = useGameStore((state) => state.settings.shaders);
  const useAdvancedShaders = shaderQuality === 'advanced';
  const geometry = useAdvancedShaders
    ? sharedShockwaveCircleGeometry
    : sharedShockwaveWedgeGeometry;

  const material = useMemo(() => {
    if (useAdvancedShaders) {
      return new ShaderMaterial({
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uColor: { value: new Color(themePrimary) },
          uProgress: { value: 0 },
          uInnerProgress: { value: 0.0 },
          uOpacity: { value: 1.0 },
          uConeHalfAngle: { value: Math.PI },
          uConeSoftness: { value: SHOCKWAVE_CONE_EDGE_SOFTNESS },
          uForwardDeform: { value: 0.0 },
          uSeed: { value: 0.0 },
        },
        vertexShader: planeVertexShader,
        fragmentShader: paintFragmentShader,
      });
    }
    return new MeshBasicMaterial({
      color: themePrimary,
      transparent: true,
      opacity: 1.0,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
  }, [themePrimary, useAdvancedShaders]);

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  return <mesh ref={ref} geometry={geometry} material={material} visible={false} renderOrder={1} />;
});
Shockwave.displayName = 'Shockwave';
