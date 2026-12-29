import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';
import {
  AdditiveBlending,
  DoubleSide,
  type Mesh,
  MeshBasicMaterial,
  type Object3D,
  Quaternion,
  RingGeometry,
  Vector3,
} from 'three';
import { useGameStore } from '../store';
import { SOLAR_SYSTEM_DT_MAX } from './solar-system.config';
import {
  SPACESHIP_BOOST_RING_COLOR,
  SPACESHIP_BOOST_RING_COUNT,
  SPACESHIP_BOOST_RING_DURATION,
  SPACESHIP_BOOST_RING_END_RADIUS,
  SPACESHIP_BOOST_RING_STAGGER_SECONDS,
  SPACESHIP_BOOST_RING_START_RADIUS,
  SPACESHIP_BOOST_RING_TILT_RADIANS,
} from './spaceship.config';

/**
 * Properties for the SpaceshipBoostRings component
 */
export interface SpaceshipBoostRingsProps {
  /** Reference to the Spaceship transform used when anchoring newly spawned rings */
  spaceshipRef: React.RefObject<Object3D | null>;
  /** Monotonic counter incremented each time an Annihilation boost fires */
  boostEventCounterRef: React.RefObject<number>;
  /** Level reset counter used to clear active rings on level transition */
  resetCounter: number;
}

/** ring state code: completely hidden and ready for reuse */
const RING_STATE_IDLE = 0;
/** ring state code: waiting for its stagger delay before spawning at the Spaceship */
const RING_STATE_PENDING = 1;
/** ring state code: anchored in world space, expanding and fading out */
const RING_STATE_ACTIVE = 2;
/** peak additive opacity when a slipstream ring first appears */
const RING_PEAK_OPACITY = 0.9;
/** exponent controlling how quickly the ring fades out as it expands */
const RING_FADE_EXPONENT = 1.6;

/** hoisted shared unit ring geometry reused by every slipstream ring instance */
const SHARED_BOOST_RING_GEOMETRY = new RingGeometry(0.82, 1.0, 32);
/** static scratchpad quaternion for orienting rings perpendicular to the heading */
const scratchRingQuaternion = new Quaternion();
/** static local-X tilt so each ring reads as a 3D hoop from the top-down +Z camera */
const scratchTiltQuaternion = new Quaternion().setFromAxisAngle(
  new Vector3(1, 0, 0),
  SPACESHIP_BOOST_RING_TILT_RADIANS,
);

/**
 * Renders staggered, anchored world-space slipstream rings for the Annihilation boost
 *
 * All ring meshes stay mounted (`visible={false}` when idle) so ShaderWarmup compiles
 * their shaders upfront, and all per-frame updates run imperatively with zero allocations.
 * @param props - Spaceship reference, boost trigger counter ref, and level reset counter
 */
export function SpaceshipBoostRings({
  spaceshipRef,
  boostEventCounterRef,
  resetCounter,
}: SpaceshipBoostRingsProps) {
  const ringMeshRefs = useRef<(Mesh | null)[]>([]);
  const ringAgesRef = useRef<Float32Array>(new Float32Array(SPACESHIP_BOOST_RING_COUNT));
  const ringDelaysRef = useRef<Float32Array>(new Float32Array(SPACESHIP_BOOST_RING_COUNT));
  const ringStatesRef = useRef<Uint8Array>(new Uint8Array(SPACESHIP_BOOST_RING_COUNT));
  const hasActiveRingsRef = useRef(false);
  const lastBoostEventCounterRef = useRef(boostEventCounterRef.current);
  const lastResetCounterRef = useRef(resetCounter);

  // allocate one lightweight additive material per ring so each fades independently
  const ringMaterials = useMemo(() => {
    const materials: MeshBasicMaterial[] = [];
    for (let ringIndex = 0; ringIndex < SPACESHIP_BOOST_RING_COUNT; ringIndex++) {
      materials.push(
        new MeshBasicMaterial({
          color: SPACESHIP_BOOST_RING_COLOR,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          side: DoubleSide,
          blending: AdditiveBlending,
          toneMapped: false,
        }),
      );
    }
    return materials;
  }, []);

  // dispose per-component materials on unmount; never dispose the hoisted shared geometry
  useEffect(() => {
    return () => {
      for (let ringIndex = 0; ringIndex < ringMaterials.length; ringIndex++) {
        ringMaterials[ringIndex].dispose();
      }
    };
  }, [ringMaterials]);

  useFrame((_, delta) => {
    const gameStoreState = useGameStore.getState();
    if (
      gameStoreState.isLoadingLevel ||
      gameStoreState.settingsMenuOpen ||
      gameStoreState.privacyMenuOpen ||
      gameStoreState.creditsMenuOpen
    ) {
      return;
    }

    const ringAges = ringAgesRef.current;
    const ringDelays = ringDelaysRef.current;
    const ringStates = ringStatesRef.current;
    const ringMeshes = ringMeshRefs.current;

    // clear active rings immediately on level reset or when the run ends
    if (
      lastResetCounterRef.current !== resetCounter ||
      gameStoreState.isSpaceshipAnnihilated ||
      gameStoreState.isDying ||
      gameStoreState.levelFinished ||
      gameStoreState.isFinishing
    ) {
      lastResetCounterRef.current = resetCounter;
      lastBoostEventCounterRef.current = boostEventCounterRef.current;
      if (hasActiveRingsRef.current) {
        for (let ringIndex = 0; ringIndex < SPACESHIP_BOOST_RING_COUNT; ringIndex++) {
          ringStates[ringIndex] = RING_STATE_IDLE;
          ringAges[ringIndex] = 0;
          ringDelays[ringIndex] = 0;
          const ringMesh = ringMeshes[ringIndex];
          if (ringMesh) {
            ringMesh.visible = false;
          }
          ringMaterials[ringIndex].opacity = 0;
        }
        hasActiveRingsRef.current = false;
      }
      return;
    }

    // schedule staggered slipstream rings when a new boost event fires
    const currentBoostCounter = boostEventCounterRef.current;
    if (currentBoostCounter !== lastBoostEventCounterRef.current) {
      lastBoostEventCounterRef.current = currentBoostCounter;
      const spaceship = spaceshipRef.current;

      for (let ringIndex = 0; ringIndex < SPACESHIP_BOOST_RING_COUNT; ringIndex++) {
        const staggerDelay = ringIndex * SPACESHIP_BOOST_RING_STAGGER_SECONDS;
        ringAges[ringIndex] = 0;
        ringDelays[ringIndex] = staggerDelay;

        if (staggerDelay <= 0 && spaceship && spaceship.visible) {
          const ringMesh = ringMeshes[ringIndex];
          if (ringMesh) {
            ringMesh.position.copy(spaceship.position);
            scratchRingQuaternion.copy(spaceship.quaternion).multiply(scratchTiltQuaternion);
            ringMesh.quaternion.copy(scratchRingQuaternion);
            ringMesh.scale.set(
              SPACESHIP_BOOST_RING_START_RADIUS,
              SPACESHIP_BOOST_RING_START_RADIUS,
              1,
            );
            ringMesh.visible = true;
          }
          ringMaterials[ringIndex].opacity = RING_PEAK_OPACITY;
          ringStates[ringIndex] = RING_STATE_ACTIVE;
        } else {
          const ringMesh = ringMeshes[ringIndex];
          if (ringMesh) {
            ringMesh.visible = false;
          }
          ringMaterials[ringIndex].opacity = 0;
          ringStates[ringIndex] = RING_STATE_PENDING;
        }
      }
      hasActiveRingsRef.current = true;
    }

    // idle early-out: skip all per-frame matrix and material work when no rings are alive
    if (!hasActiveRingsRef.current) {
      return;
    }

    const clampedDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
    const radiusDelta = SPACESHIP_BOOST_RING_END_RADIUS - SPACESHIP_BOOST_RING_START_RADIUS;
    let anyRingAlive = false;

    for (let ringIndex = 0; ringIndex < SPACESHIP_BOOST_RING_COUNT; ringIndex++) {
      const ringState = ringStates[ringIndex];
      if (ringState === RING_STATE_IDLE) {
        continue;
      }

      const ringMesh = ringMeshes[ringIndex];
      const ringMaterial = ringMaterials[ringIndex];

      if (ringState === RING_STATE_PENDING) {
        ringDelays[ringIndex] -= clampedDelta;
        if (ringDelays[ringIndex] <= 0) {
          const spaceship = spaceshipRef.current;
          if (spaceship?.visible) {
            if (ringMesh) {
              ringMesh.position.copy(spaceship.position);
              scratchRingQuaternion.copy(spaceship.quaternion).multiply(scratchTiltQuaternion);
              ringMesh.quaternion.copy(scratchRingQuaternion);
              ringMesh.scale.set(
                SPACESHIP_BOOST_RING_START_RADIUS,
                SPACESHIP_BOOST_RING_START_RADIUS,
                1,
              );
              ringMesh.visible = true;
            }
            ringMaterial.opacity = RING_PEAK_OPACITY;
            ringAges[ringIndex] = 0;
            ringStates[ringIndex] = RING_STATE_ACTIVE;
            anyRingAlive = true;
          } else {
            ringStates[ringIndex] = RING_STATE_IDLE;
            if (ringMesh) {
              ringMesh.visible = false;
            }
            ringMaterial.opacity = 0;
          }
        } else {
          anyRingAlive = true;
        }
        continue;
      }

      // advance active ring expansion and ease-out fade
      const nextAge = ringAges[ringIndex] + clampedDelta;
      ringAges[ringIndex] = nextAge;
      if (nextAge >= SPACESHIP_BOOST_RING_DURATION) {
        ringStates[ringIndex] = RING_STATE_IDLE;
        if (ringMesh) {
          ringMesh.visible = false;
        }
        ringMaterial.opacity = 0;
        continue;
      }

      const normalizedAge = nextAge / SPACESHIP_BOOST_RING_DURATION;
      const inverseAge = 1.0 - normalizedAge;
      const easedExpansion = 1.0 - inverseAge * inverseAge;
      const ringRadius = SPACESHIP_BOOST_RING_START_RADIUS + radiusDelta * easedExpansion;

      if (ringMesh) {
        ringMesh.scale.set(ringRadius, ringRadius, 1);
      }
      ringMaterial.opacity = RING_PEAK_OPACITY * inverseAge ** RING_FADE_EXPONENT;
      anyRingAlive = true;
    }

    hasActiveRingsRef.current = anyRingAlive;
  }, -2);

  return (
    <group name="spaceship-boost-rings">
      {ringMaterials.map((material, ringIndex) => (
        <mesh
          key={ringIndex}
          ref={(element) => {
            ringMeshRefs.current[ringIndex] = element;
          }}
          geometry={SHARED_BOOST_RING_GEOMETRY}
          material={material}
          visible={false}
          castShadow={false}
          receiveShadow={false}
        />
      ))}
    </group>
  );
}
