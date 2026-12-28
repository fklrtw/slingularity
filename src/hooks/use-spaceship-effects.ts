import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  type Group,
  type Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import { APP_SUN_POS } from '../app.config';
import { GAME_OVER_SCREEN_TRANSITION_DIE_DELAY } from '../components/ui/game-over-screen.config';
import { calculateAnnihilationConeParameters } from '../entities/shockwave';
import {
  SHOCKWAVE_CONE_EDGE_SOFTNESS,
  SHOCKWAVE_EXPANSION_SPEED,
  SHOCKWAVE_MAX_SCALE,
  SHOCKWAVE_SPACESHIP_EXPANSION_DURATION,
} from '../entities/shockwave.config';
import type { SystemRefData } from '../entities/solar-system';
import { SOLAR_SYSTEM_DT_MAX } from '../entities/solar-system.config';
import {
  SPACESHIP_BOOST_EFFECT_DURATION,
  SPACESHIP_BOOST_EMISSIVE_MULT,
  SPACESHIP_BOOST_SCALE_MULT,
  SPACESHIP_EMISSIVE_INTENSITY,
  SPACESHIP_ORIENTATION_THRESHOLD,
  SPACESHIP_SPEED_MULTIPLIER,
  SPACESHIP_STEER_ROTATION_RATE,
} from '../entities/spaceship.config';
import { useGameStore } from '../store';

/**
 * Properties for the useSpaceshipEffects hook.
 */
export interface UseSpaceshipEffectsProps {
  posRef: React.RefObject<Vector3>;
  prevPosRef?: React.RefObject<Vector3>;
  velRef: React.RefObject<Vector3>;
  systemRef: React.RefObject<SystemRefData>;
  spaceshipRef: React.RefObject<Mesh | null>;
  currentOrbitRadiusRef: React.RefObject<number | null>;
  triggerBoostRef: React.RefObject<boolean>;
  resetCounter: number;
}

interface CachedMaterialItem {
  material: ShaderMaterial | MeshStandardMaterial;
  isShader: boolean;
}

// --- Scratchpad Vectors (to avoid GC allocations in hot paths) ---
const _v1 = new Vector3();
const _vDir = new Vector3();
const tempQuat = new Quaternion();
const upVec = new Vector3(0, 1, 0);

/**
 * Manages the transient visual indicators and presentation logic for the spaceship
 *
 * This includes managing annihilation beams, death shockwaves, trail layers,
 * and dynamic transform (position/rotation/scale) updates for the spaceship model.
 * @param props - hook properties including physical refs and store selectors
 */
export function useSpaceshipEffects({
  posRef,
  prevPosRef,
  velRef,
  systemRef,
  spaceshipRef,
  currentOrbitRadiusRef,
  triggerBoostRef,
  resetCounter,
}: UseSpaceshipEffectsProps) {
  const shockwaveRef = useRef<Mesh>(null);
  const shockwaveElapsedRef = useRef(0);
  const shockwaveInitializedRef = useRef(false);
  const spaceshipMeshRef = useRef<Mesh | null>(null);
  const trailRef = useRef<Group>(null);
  const boostTimerRef = useRef(0);

  const cachedMaterialsRef = useRef<CachedMaterialItem[]>([]);
  const lastProcessedMeshRef = useRef<Mesh | null>(null);

  const [laserPoints, setLaserPoints] = useState<[Vector3, Vector3] | null>(null);

  const gameStarted = useGameStore((s) => s.gameStarted);
  const isDying = useGameStore((s) => s.isDying);
  const isSpaceshipAnnihilated = useGameStore((s) => s.isSpaceshipAnnihilated);
  const isFinishing = useGameStore((s) => s.isFinishing);
  const levelFinished = useGameStore((s) => s.levelFinished);
  const laserEvent = useGameStore((s) => s.laserEvent);

  const lastLaserEventRef = useRef(laserEvent);
  const prevGameStartedRef = useRef(gameStarted);

  // trigger boost visual on mission start
  useEffect(() => {
    if (gameStarted && !prevGameStartedRef.current && !isDying && !isFinishing) {
      boostTimerRef.current = SPACESHIP_BOOST_EFFECT_DURATION;
    }
    prevGameStartedRef.current = gameStarted;
  }, [gameStarted, isDying, isFinishing]);

  // manage laser beam visualization
  useEffect(() => {
    if (laserEvent && laserEvent !== lastLaserEventRef.current) {
      lastLaserEventRef.current = laserEvent;
      const targetPlanet = systemRef.current.planets[laserEvent.targetIndex];
      if (targetPlanet && spaceshipRef.current) {
        setLaserPoints([spaceshipRef.current.position.clone(), targetPlanet.position.clone()]);
        const timer = setTimeout(() => setLaserPoints(null), 150);
        return () => clearTimeout(timer);
      }
    }
  }, [laserEvent, systemRef, spaceshipRef]);

  // ensure trail is on the correct layer for rendering
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally re-apply layer on level reset
  useEffect(() => {
    if (trailRef.current) {
      trailRef.current.traverse((obj: Object3D) => {
        if (obj.layers) {
          obj.layers.set(1);
        }
      });
    }
  }, [resetCounter]);

  // reset shockwave visuals
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally reset shockwave when level finishes
  useEffect(() => {
    if (!isSpaceshipAnnihilated && !isDying && shockwaveRef.current) {
      shockwaveElapsedRef.current = 0;
      shockwaveInitializedRef.current = false;
      const shockwaveMesh = shockwaveRef.current;
      shockwaveMesh.visible = false;
      if (shockwaveMesh.material instanceof ShaderMaterial) {
        shockwaveMesh.material.uniforms.uProgress.value = 0;
        if (shockwaveMesh.material.uniforms.uInnerProgress) {
          shockwaveMesh.material.uniforms.uInnerProgress.value = 0;
        }
        shockwaveMesh.material.uniforms.uOpacity.value = 1.0;
        if (shockwaveMesh.material.uniforms.uConeHalfAngle) {
          shockwaveMesh.material.uniforms.uConeHalfAngle.value = Math.PI;
        }
      } else {
        const material = shockwaveMesh.material as MeshStandardMaterial;
        if (material && material.opacity !== undefined) {
          material.opacity = 1.0;
        }
      }
      shockwaveMesh.scale.set(1, 1, 1);
      if (shockwaveMesh.rotation) {
        shockwaveMesh.rotation.z = 0;
      }
    }
  }, [isSpaceshipAnnihilated, levelFinished, isDying]);

  useFrame((state, delta) => {
    if (!systemRef.current || systemRef.current.counter !== resetCounter) {
      return;
    }

    // pause visual effects if menu is open
    const gameStoreState = useGameStore.getState();
    if (
      gameStoreState.settingsMenuOpen ||
      gameStoreState.privacyMenuOpen ||
      gameStoreState.creditsMenuOpen
    ) {
      return;
    }

    const { isStarting, orbitingPlanetIndex, sunRadius } = gameStoreState;

    const currentPos = posRef.current;
    const currentVel = velRef.current;
    const planets = systemRef.current.planets;

    // handle death sequence visuals only when the Spaceship itself is dying or Annihilated
    if ((isDying || isSpaceshipAnnihilated) && shockwaveRef.current) {
      const actualDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
      const shockwaveMesh = shockwaveRef.current;

      const justInitialized = !shockwaveInitializedRef.current;
      if (justInitialized) {
        shockwaveInitializedRef.current = true;
        shockwaveElapsedRef.current = 0;
        shockwaveMesh.position.copy(currentPos);
        shockwaveMesh.visible = true;

        const spaceshipSpeed = currentVel.length();
        const headingAngle = spaceshipSpeed > 1e-4 ? Math.atan2(currentVel.y, currentVel.x) : 0;
        const coneParameters = calculateAnnihilationConeParameters(spaceshipSpeed);
        const coneReach = SHOCKWAVE_MAX_SCALE * coneParameters.coneLengthMultiplier;

        if (shockwaveMesh.rotation) {
          shockwaveMesh.rotation.z = headingAngle;
        }

        if (shockwaveMesh.material instanceof ShaderMaterial) {
          const seed =
            (currentPos.x * 0.13 + currentPos.y * 0.29 + performance.now() * 0.001) % 1000;
          shockwaveMesh.scale.set(coneReach, coneReach, 1);
          shockwaveMesh.material.uniforms.uProgress.value = 0;
          if (shockwaveMesh.material.uniforms.uInnerProgress) {
            shockwaveMesh.material.uniforms.uInnerProgress.value = 0;
          }
          shockwaveMesh.material.uniforms.uOpacity.value = 0.0;
          if (shockwaveMesh.material.uniforms.uConeHalfAngle) {
            shockwaveMesh.material.uniforms.uConeHalfAngle.value = coneParameters.coneHalfAngle;
          }
          if (shockwaveMesh.material.uniforms.uConeSoftness) {
            shockwaveMesh.material.uniforms.uConeSoftness.value = SHOCKWAVE_CONE_EDGE_SOFTNESS;
          }
          if (shockwaveMesh.material.uniforms.uSeed) {
            shockwaveMesh.material.uniforms.uSeed.value = seed;
          }
        }

        // emit forward-spraying hull chunks and thruster sparks into shared debris pools
        systemRef.current.emitAnnihilationDebris?.(
          currentPos.x,
          currentPos.y,
          currentPos.z,
          currentVel.x,
          currentVel.y,
          SHOCKWAVE_MAX_SCALE * 0.5,
          coneParameters.coneHalfAngle,
          '#ff4444',
          '#00ffff',
          'spaceship',
        );
      }

      if (shockwaveMesh.material instanceof ShaderMaterial) {
        // skip updates once the anchored cone shockwave has fully faded out
        if (shockwaveMesh.visible) {
          shockwaveElapsedRef.current += actualDelta;
          const expansionProgress = Math.min(
            1.0,
            shockwaveElapsedRef.current / SHOCKWAVE_SPACESHIP_EXPANSION_DURATION,
          );
          const fadeOutStart = SHOCKWAVE_SPACESHIP_EXPANSION_DURATION * 0.5;
          const fadeOutDuration = Math.max(
            0.05,
            GAME_OVER_SCREEN_TRANSITION_DIE_DELAY - fadeOutStart,
          );
          const fadeOutProgress = Math.min(
            1.0,
            Math.max(0.0, (shockwaveElapsedRef.current - fadeOutStart) / fadeOutDuration),
          );
          const fadeInAlpha = Math.min(1.0, expansionProgress * 2.5);
          const innerProgress = 1.0 - (1.0 - fadeOutProgress) ** 2;
          const overallFadeProgress = Math.min(
            1.0,
            shockwaveElapsedRef.current / GAME_OVER_SCREEN_TRANSITION_DIE_DELAY,
          );

          shockwaveMesh.material.uniforms.uProgress.value = expansionProgress;
          if (shockwaveMesh.material.uniforms.uInnerProgress) {
            shockwaveMesh.material.uniforms.uInnerProgress.value = innerProgress;
          }
          shockwaveMesh.material.uniforms.uOpacity.value =
            fadeInAlpha * Math.max(0, 1.0 - fadeOutProgress);
          if (overallFadeProgress >= 1.0) {
            shockwaveMesh.material.uniforms.uOpacity.value = 0;
            if (shockwaveMesh.material.uniforms.uInnerProgress) {
              shockwaveMesh.material.uniforms.uInnerProgress.value = 1.0;
            }
            shockwaveMesh.visible = false;
          }
        }
      } else {
        const dt = actualDelta * SPACESHIP_SPEED_MULTIPLIER;
        const material = shockwaveMesh.material as MeshStandardMaterial;
        const isAlreadyFaded =
          !justInitialized && material && material.opacity !== undefined && material.opacity <= 0;
        if (isAlreadyFaded) {
          shockwaveMesh.visible = false;
        } else {
          shockwaveMesh.scale.addScaledVector(
            _v1.set(1, 1, 1),
            dt * SHOCKWAVE_MAX_SCALE * SHOCKWAVE_EXPANSION_SPEED,
          );
          if (material && material.opacity !== undefined) {
            material.opacity = Math.max(
              0,
              material.opacity - actualDelta / GAME_OVER_SCREEN_TRANSITION_DIE_DELAY,
            );
          }
        }
      }

      if (spaceshipRef.current) {
        spaceshipRef.current.visible = false;
      }
    } else if (spaceshipRef.current) {
      // manage ship visibility
      if (levelFinished || isFinishing) {
        spaceshipRef.current.visible = false;
      } else if (isStarting) {
        spaceshipRef.current.visible = gameStarted;
      } else {
        spaceshipRef.current.visible = true;
      }
    }

    // handle presentation effects during active gameplay and surviving game over observation mode
    if (
      !(
        (levelFinished && !isFinishing) ||
        (isSpaceshipAnnihilated && !isDying) ||
        !gameStarted ||
        isDying
      )
    ) {
      if (triggerBoostRef.current) {
        boostTimerRef.current = SPACESHIP_BOOST_EFFECT_DURATION;
        triggerBoostRef.current = false;
      }

      if (spaceshipRef.current) {
        // interpolate between previous and current fixed physics ticks for smooth rendering at any refresh rate
        if (prevPosRef?.current && systemRef.current.isFixedTimestepDriven && gameStarted) {
          spaceshipRef.current.position.lerpVectors(
            prevPosRef.current,
            currentPos,
            systemRef.current.physicsAlpha ?? 1,
          );
        } else {
          spaceshipRef.current.position.copy(currentPos);
        }

        // update orientation along true world velocity (planet-relative + planet velocity when orbiting)
        const activeOrbitPlanet =
          orbitingPlanetIndex !== null ? planets[orbitingPlanetIndex] : undefined;
        if (activeOrbitPlanet) {
          _vDir.copy(currentVel).add(activeOrbitPlanet.velocity);
        } else {
          _vDir.copy(currentVel);
        }
        if (_vDir.lengthSq() > SPACESHIP_ORIENTATION_THRESHOLD) {
          _vDir.normalize();
          tempQuat.setFromUnitVectors(upVec, _vDir);
          const clampedDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
          const rotationSmoothing = 1 - Math.exp(-SPACESHIP_STEER_ROTATION_RATE * clampedDelta);
          spaceshipRef.current.quaternion.slerp(tempQuat, rotationSmoothing);
        }

        // update boost and atmosphere presentation (scale/glow)
        let emissiveValue: number;

        if (boostTimerRef.current > 0) {
          boostTimerRef.current -= delta;
          const progress = boostTimerRef.current / SPACESHIP_BOOST_EFFECT_DURATION;
          const scale = 1.0 + Math.sin(progress * Math.PI) * (SPACESHIP_BOOST_SCALE_MULT - 1.0);
          spaceshipRef.current.scale.set(scale, scale, scale);
          emissiveValue = SPACESHIP_EMISSIVE_INTENSITY + progress * SPACESHIP_BOOST_EMISSIVE_MULT;
        } else {
          spaceshipRef.current.scale.set(1, 1, 1);

          let warmingGlow = 0;
          if (orbitingPlanetIndex !== null && currentOrbitRadiusRef.current !== null) {
            const p = planets[orbitingPlanetIndex];
            if (p) {
              const bandDist = p.atmosphereRadius;
              const crashDist = p.crashRadius;
              const depthFactor = Math.max(
                0,
                Math.min(1, (bandDist - currentOrbitRadiusRef.current) / (bandDist - crashDist)),
              );
              warmingGlow = depthFactor * 2.0;
            }
          }
          emissiveValue = SPACESHIP_EMISSIVE_INTENSITY + warmingGlow;
        }

        // Apply visual updates to the model's materials
        if (spaceshipMeshRef.current) {
          // rebuild cache if spaceship mesh reference has changed
          if (spaceshipMeshRef.current !== lastProcessedMeshRef.current) {
            lastProcessedMeshRef.current = spaceshipMeshRef.current;
            const newCache: CachedMaterialItem[] = [];
            spaceshipMeshRef.current.traverse((child) => {
              const mesh = child as Mesh;
              if (mesh.isMesh && mesh.material) {
                const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                for (const mat of materials) {
                  if (mat instanceof ShaderMaterial) {
                    newCache.push({ material: mat, isShader: true });
                  } else if (mat instanceof MeshStandardMaterial) {
                    newCache.push({ material: mat, isShader: false });
                  }
                }
              }
            });
            cachedMaterialsRef.current = newCache;
          }

          // calculate sun influence for brightness (atmospheric heating effect)
          const distToSun = currentPos.distanceTo(APP_SUN_POS);
          const influence = Math.max(0, 1.0 - (distToSun - sunRadius) / (distToSun * 0.5));

          // apply dynamic uniform updates to cached materials
          const cached = cachedMaterialsRef.current;
          for (let i = 0; i < cached.length; i++) {
            const item = cached[i];
            if (item.isShader) {
              const mat = item.material as ShaderMaterial;
              mat.uniforms.uEmissiveIntensity.value = emissiveValue;
              mat.uniforms.uSunInfluence.value = influence;
              mat.uniforms.uSunPos.value.copy(APP_SUN_POS);
              mat.uniforms.uCameraPos.value.copy(state.camera.position);
            } else {
              const mat = item.material as MeshStandardMaterial;
              mat.emissiveIntensity = emissiveValue;
            }
          }
        }
      }
    }
  }, -2);

  return {
    shockwaveRef,
    spaceshipMeshRef,
    trailRef,
    laserPoints,
  };
}
