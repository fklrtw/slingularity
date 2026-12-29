import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { type Mesh, Vector3 } from 'three';
import { APP_SUN_POS } from '../app.config';
import {
  ORBITAL_DEBRIS_SPACESHIP_HULL_COLOR,
  ORBITAL_DEBRIS_SPACESHIP_RADIUS,
} from '../entities/orbital-debris.config';
import type { CelestialBodyData } from '../entities/planet';
import { PLANETS_PLANET_CRASH_BUFFER } from '../entities/planet.config';
import { PORTALS_PORTAL_SIZE } from '../entities/portal.config';
import type { SystemRefData } from '../entities/solar-system';
import { SOLAR_SYSTEM_DT_MAX } from '../entities/solar-system.config';
import { SPACESHIP_MASS, SPACESHIP_SPEED_MULTIPLIER } from '../entities/spaceship.config';
import {
  createOrbitalDebrisPool,
  findSpaceshipOrbitalDebrisCollision,
  removeOrbitalDebrisChunk,
  spawnCollisionOrbitalDebris,
} from '../physics/orbital-debris-physics';
import {
  type CollisionImpactResult,
  computeCollisionConeVelocity,
  computeCollisionImpactKinematics,
} from '../physics/solar-system-physics';
import {
  calculateNextState,
  checkOrbitCapture,
  computeOrbitReleaseHintFactor,
  convertVelocityToPlanetFrame,
} from '../physics/spaceship-physics';
import { flushHighFrequencyTelemetry } from '../physics/telemetry-sync';
import { useGameStore } from '../store';
import {
  TEXT_REASON_DEBRIS_CRASH,
  TEXT_REASON_PLANET_CRASH,
  TEXT_REASON_SUN_CRASH,
} from '../text.config';
import { seededRandom } from '../utils/random';

/**
 * Properties for the useSpaceshipPhysics hook.
 */
export interface UseSpaceshipPhysicsProps {
  initialPosition: Vector3;
  initialVelocity: Vector3;
  initialOrbitDirection: number;
  systemRef: React.RefObject<SystemRefData>;
  spaceshipRef: React.RefObject<Mesh | null>;
  resetCounter: number;
}

// --- Scratchpad Vectors (to avoid GC allocations in hot paths) ---
const _spaceshipWorldVelocity = new Vector3();
const _impactVelocitySpaceship = new Vector3();
const _impactVelocityBody = new Vector3();
const _debrisChunkPosition = new Vector3();
const _debrisChunkVelocity = new Vector3();
const _spaceshipImpactResult: CollisionImpactResult = {
  impactSpeedScaleA: 1.0,
  impactSpeedScaleB: 1.0,
  relativeSpeed: 0,
};
// hoisted scratch descriptor representing the Spaceship when spawning Comet impact debris
const _spaceshipDebrisDescriptor: CelestialBodyData = {
  id: 'spaceship-impact-scratch',
  position: new Vector3(),
  velocity: new Vector3(),
  mass: SPACESHIP_MASS,
  radius: ORBITAL_DEBRIS_SPACESHIP_RADIUS,
  atmosphereRadius: ORBITAL_DEBRIS_SPACESHIP_RADIUS,
  crashRadius: ORBITAL_DEBRIS_SPACESHIP_RADIUS,
  color: ORBITAL_DEBRIS_SPACESHIP_HULL_COLOR,
};

/**
 * Handles the pure movement integration and basic state synchronization
 *
 * It tracks physics-related values such as orbital mechanics, velocity,
 * and handles event detection for collisions and mission objective milestones.
 * @param props - hook properties including initial state and shared system ref
 */
export function useSpaceshipPhysics({
  initialPosition,
  initialVelocity,
  initialOrbitDirection,
  systemRef,
  resetCounter,
}: UseSpaceshipPhysicsProps) {
  const posRef = useRef(initialPosition.clone());
  const prevPosRef = useRef(initialPosition.clone());
  const velRef = useRef(initialVelocity.clone());

  const orbitAngleRef = useRef<number | null>(null);
  const orbitDirectionRef = useRef(initialOrbitDirection);
  const capturedSpeedRef = useRef<number | null>(null);
  const currentOrbitRadiusRef = useRef<number | null>(null);
  const steeringPlanetIndexRef = useRef<number | null>(null);
  const entryPhaseRef = useRef<'shallow' | 'steep' | 'orbiting' | null>(null);
  const entrySpeedRef = useRef<number | null>(null);
  const entryRadiusRef = useRef<number | null>(null);

  const initialOffsetRef = useRef<Vector3 | null>(null);

  const crashedIntoPlanetRef = useRef(false);
  const triggerBoostRef = useRef(false);

  const setOrbitingPlanet = useGameStore((s) => s.setOrbitingPlanet);
  const updateSpaceshipTelemetry = useGameStore((s) => s.updateSpaceshipTelemetry);
  const clearLastAnnihilated = useGameStore((s) => s.clearLastAnnihilated);
  const levelFinished = useGameStore((s) => s.levelFinished);
  const isSpaceshipAnnihilated = useGameStore((s) => s.isSpaceshipAnnihilated);
  const startDying = useGameStore((s) => s.startDying);
  const annihilateSpaceship = useGameStore((s) => s.annihilateSpaceship);
  const startFinishing = useGameStore((s) => s.startFinishing);
  const disablePlanet = useGameStore((s) => s.disablePlanet);

  const lastOrbitingPlanetIndexRef = useRef<number | null>(
    useGameStore.getState().orbitingPlanetIndex,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally reset spaceship state on level reset
  useEffect(() => {
    posRef.current.copy(initialPosition);
    prevPosRef.current.copy(initialPosition);
    velRef.current.copy(initialVelocity);
    orbitAngleRef.current = null;
    steeringPlanetIndexRef.current = null;
    capturedSpeedRef.current = null;
    currentOrbitRadiusRef.current = null;
    entryPhaseRef.current = null;
    entrySpeedRef.current = null;
    entryRadiusRef.current = null;
    initialOffsetRef.current = null;
    lastOrbitingPlanetIndexRef.current = useGameStore.getState().orbitingPlanetIndex;
    crashedIntoPlanetRef.current = false;
    triggerBoostRef.current = false;
    if (systemRef.current) {
      systemRef.current.orbitOverspeedFactor = 0;
      systemRef.current.orbitReleaseHintFactor = 0;
      systemRef.current.spaceshipImpactDebrisSpeedScale = 1.0;
      systemRef.current.spaceshipImpactConeVelocity = undefined;
    }
  }, [resetCounter, initialPosition, initialVelocity]);

  useEffect(() => {
    // preserve active orbit refs during surviving game over observation mode
    if (isSpaceshipAnnihilated || levelFinished) {
      capturedSpeedRef.current = null;
      entryPhaseRef.current = null;
      entrySpeedRef.current = null;
      entryRadiusRef.current = null;
      if (systemRef.current) {
        systemRef.current.orbitOverspeedFactor = 0;
        systemRef.current.orbitReleaseHintFactor = 0;
      }
    }
  }, [isSpaceshipAnnihilated, levelFinished, systemRef]);

  // single deterministic physics tick called in lockstep by useSolarSystemSimulation
  const stepSpaceshipPhysics = useCallback(
    (dt: number) => {
      const systemData = systemRef.current;
      if (!systemData || systemData.counter !== resetCounter) {
        return;
      }

      const gameStoreState = useGameStore.getState();
      if (
        !gameStoreState.gameStarted ||
        gameStoreState.settingsMenuOpen ||
        gameStoreState.privacyMenuOpen ||
        gameStoreState.creditsMenuOpen ||
        gameStoreState.isLoadingLevel ||
        gameStoreState.levelFinished ||
        gameStoreState.isSpaceshipAnnihilated ||
        gameStoreState.isDying ||
        gameStoreState.isFinishing
      ) {
        return;
      }

      const {
        orbitingPlanetIndex,
        annihilatedPlanets,
        lastAnnihilatedIndex,
        level,
        isPortalInitialized,
      } = gameStoreState;
      // read authoritative sun radius from the non-reactive holder when driven by fixed-timestep loop
      const sunRadius = systemData.highFrequencyTelemetry?.sunRadius ?? gameStoreState.sunRadius;

      const planets = systemData.planets;
      const currentPos = posRef.current;
      const currentVel = velRef.current;

      // preserve previous tick position for smooth render-time interpolation
      prevPosRef.current.copy(currentPos);

      const effectiveOrbitingIndex =
        orbitingPlanetIndex === null &&
        lastOrbitingPlanetIndexRef.current !== null &&
        annihilatedPlanets.has(lastOrbitingPlanetIndexRef.current)
          ? lastOrbitingPlanetIndexRef.current
          : orbitingPlanetIndex;

      const nextState = calculateNextState({
        currentPos,
        currentVel,
        dt,
        planets,
        orbitingPlanetIndex: effectiveOrbitingIndex,
        annihilatedPlanets,
        lastAnnihilatedPlanetIndex: lastAnnihilatedIndex,
        level,
        orbitAngle: orbitAngleRef.current,
        orbitDirection: orbitDirectionRef.current,
        capturedSpeed: capturedSpeedRef.current,
        currentOrbitRadius: currentOrbitRadiusRef.current,
        steeringPlanetIndex: steeringPlanetIndexRef.current,
        entryPhase: entryPhaseRef.current,
        entrySpeed: entrySpeedRef.current,
        entryRadius: entryRadiusRef.current,
        difficulty: gameStoreState.settings.difficultyParams,
      });

      if (lastAnnihilatedIndex !== null) {
        clearLastAnnihilated();
      }

      // Physics values are mutated in place in currentPos/currentVel
      orbitAngleRef.current = nextState.orbitAngle;
      orbitDirectionRef.current = nextState.orbitDirection;
      capturedSpeedRef.current = nextState.capturedSpeed;
      currentOrbitRadiusRef.current = nextState.currentOrbitRadius ?? null;
      entryPhaseRef.current = nextState.entryPhase ?? null;
      entrySpeedRef.current = nextState.entrySpeed ?? null;
      entryRadiusRef.current = nextState.entryRadius ?? null;
      crashedIntoPlanetRef.current = nextState.crashedIntoPlanet;
      // share overspeed warning factor non-reactively so Atmosphere visuals update in the same frame
      systemData.orbitOverspeedFactor = nextState.orbitOverspeedFactor ?? 0;

      if (orbitingPlanetIndex !== null && nextState.orbitingPlanetIndex === null) {
        // flush orbiting-phase distance before clearing orbit index so it never leaks into travelDistanceSinceOrbit
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        setOrbitingPlanet(null);
      }

      if (steeringPlanetIndexRef.current !== null && nextState.steeringPlanetIndex === null) {
        if (annihilatedPlanets.has(steeringPlanetIndexRef.current)) {
          triggerBoostRef.current = true;
        }
      }
      if (lastOrbitingPlanetIndexRef.current !== null && nextState.orbitingPlanetIndex === null) {
        if (annihilatedPlanets.has(lastOrbitingPlanetIndexRef.current)) {
          triggerBoostRef.current = true;
        }
      }
      steeringPlanetIndexRef.current = nextState.steeringPlanetIndex;
      lastOrbitingPlanetIndexRef.current = nextState.orbitingPlanetIndex;

      // check for physical collisions
      const shipSunDist = currentPos.distanceTo(APP_SUN_POS);
      if (shipSunDist < sunRadius) {
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        // resolve mass-weighted impact kinematics against the Sun without mutating Sun velocity
        const sunBody = planets[0];
        if (sunBody) {
          _spaceshipWorldVelocity.copy(currentVel);
          if (orbitingPlanetIndex !== null && planets[orbitingPlanetIndex]) {
            _spaceshipWorldVelocity.add(planets[orbitingPlanetIndex].velocity);
          }
          computeCollisionImpactKinematics(
            currentPos,
            _spaceshipWorldVelocity,
            SPACESHIP_MASS,
            sunBody.position,
            sunBody.velocity,
            sunBody.mass,
            _impactVelocitySpaceship,
            _impactVelocityBody,
            _spaceshipImpactResult,
          );
          velRef.current.copy(_impactVelocitySpaceship);
          systemData.spaceshipImpactDebrisSpeedScale = _spaceshipImpactResult.impactSpeedScaleA;
          if (!systemData.spaceshipImpactConeVelocity) {
            systemData.spaceshipImpactConeVelocity = new Vector3();
          }
          computeCollisionConeVelocity(
            _spaceshipWorldVelocity,
            _impactVelocitySpaceship,
            _spaceshipImpactResult.relativeSpeed,
            systemData.spaceshipImpactConeVelocity,
          );
        }
        // during game over observation mode, annihilate the Spaceship without re-triggering death
        if (gameStoreState.gameOver) {
          annihilateSpaceship();
        } else {
          startDying(TEXT_REASON_SUN_CRASH);
        }
      } else if (crashedIntoPlanetRef.current) {
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        // use exact hit body index from physics so fast grazing Comet hits never slip past
        const hitIndex = nextState.crashedPlanetIndex;
        if (hitIndex !== null && !annihilatedPlanets.has(hitIndex)) {
          const hitBody = planets[hitIndex];
          if (hitBody) {
            _spaceshipWorldVelocity.copy(currentVel);
            if (orbitingPlanetIndex !== null && planets[orbitingPlanetIndex]) {
              _spaceshipWorldVelocity.add(planets[orbitingPlanetIndex].velocity);
            }
            // spawn persistent orbiting debris chunks from pre-impact Spaceship–Comet states
            if (hitBody.isComet) {
              if (!systemData.orbitalDebris) {
                systemData.orbitalDebris = createOrbitalDebrisPool();
              }
              _spaceshipDebrisDescriptor.position.copy(currentPos);
              _spaceshipDebrisDescriptor.velocity.copy(_spaceshipWorldVelocity);
              const collisionSeed =
                (resetCounter + 1) * 100019 + (systemData.physicsTick ?? 0) * 7919 + hitIndex * 31;
              spawnCollisionOrbitalDebris(
                systemData.orbitalDebris,
                hitBody,
                _spaceshipDebrisDescriptor,
                seededRandom(collisionSeed),
              );
            }
            computeCollisionImpactKinematics(
              currentPos,
              _spaceshipWorldVelocity,
              SPACESHIP_MASS,
              hitBody.position,
              hitBody.velocity,
              hitBody.mass,
              _impactVelocitySpaceship,
              _impactVelocityBody,
              _spaceshipImpactResult,
            );
            velRef.current.copy(_impactVelocitySpaceship);
            systemData.spaceshipImpactDebrisSpeedScale = _spaceshipImpactResult.impactSpeedScaleA;
            if (!systemData.spaceshipImpactConeVelocity) {
              systemData.spaceshipImpactConeVelocity = new Vector3();
            }
            computeCollisionConeVelocity(
              _spaceshipWorldVelocity,
              _impactVelocitySpaceship,
              _spaceshipImpactResult.relativeSpeed,
              systemData.spaceshipImpactConeVelocity,
            );
            if (!hitBody.impactConeVelocity) {
              hitBody.impactConeVelocity = new Vector3();
            }
            computeCollisionConeVelocity(
              hitBody.velocity,
              _impactVelocityBody,
              _spaceshipImpactResult.relativeSpeed,
              hitBody.impactConeVelocity,
            );
            hitBody.isCollisionAnnihilation = true;
            hitBody.velocity.copy(_impactVelocityBody);
            hitBody.impactDebrisSpeedScale = _spaceshipImpactResult.impactSpeedScaleB;
          }
          disablePlanet(hitIndex);
        }
        // during game over observation mode, annihilate the Spaceship without re-triggering death
        if (gameStoreState.gameOver) {
          annihilateSpaceship();
        } else {
          startDying(TEXT_REASON_PLANET_CRASH);
        }
      } else if (systemData.orbitalDebris && systemData.orbitalDebris.activeCount > 0) {
        const hitChunkIndex = findSpaceshipOrbitalDebrisCollision(
          systemData.orbitalDebris,
          currentPos,
          PLANETS_PLANET_CRASH_BUFFER,
        );
        if (hitChunkIndex !== -1) {
          flushHighFrequencyTelemetry(systemData, useGameStore.getState());
          const debrisPool = systemData.orbitalDebris;
          const twoOffset = hitChunkIndex * 2;
          const chunkPositionX = debrisPool.positions[twoOffset];
          const chunkPositionY = debrisPool.positions[twoOffset + 1];
          const chunkVelocityX = debrisPool.velocities[twoOffset];
          const chunkVelocityY = debrisPool.velocities[twoOffset + 1];
          const chunkRadius = debrisPool.radii[hitChunkIndex];
          const chunkMass = debrisPool.masses[hitChunkIndex];
          const chunkColorHex = debrisPool.colorHexes[hitChunkIndex];

          _spaceshipWorldVelocity.copy(currentVel);
          if (orbitingPlanetIndex !== null && planets[orbitingPlanetIndex]) {
            _spaceshipWorldVelocity.add(planets[orbitingPlanetIndex].velocity);
          }
          _debrisChunkPosition.set(chunkPositionX, chunkPositionY, 0);
          _debrisChunkVelocity.set(chunkVelocityX, chunkVelocityY, 0);

          computeCollisionImpactKinematics(
            currentPos,
            _spaceshipWorldVelocity,
            SPACESHIP_MASS,
            _debrisChunkPosition,
            _debrisChunkVelocity,
            chunkMass,
            _impactVelocitySpaceship,
            _impactVelocityBody,
            _spaceshipImpactResult,
          );
          velRef.current.copy(_impactVelocitySpaceship);
          systemData.spaceshipImpactDebrisSpeedScale = _spaceshipImpactResult.impactSpeedScaleA;
          if (!systemData.spaceshipImpactConeVelocity) {
            systemData.spaceshipImpactConeVelocity = new Vector3();
          }
          computeCollisionConeVelocity(
            _spaceshipWorldVelocity,
            _impactVelocitySpaceship,
            _spaceshipImpactResult.relativeSpeed,
            systemData.spaceshipImpactConeVelocity,
          );

          systemData.emitAnnihilationDebris?.(
            chunkPositionX,
            chunkPositionY,
            0,
            _impactVelocityBody.x,
            _impactVelocityBody.y,
            chunkRadius,
            Math.PI,
            chunkColorHex,
            '#ffffff',
            'comet',
            _spaceshipImpactResult.impactSpeedScaleB,
          );
          removeOrbitalDebrisChunk(debrisPool, hitChunkIndex);

          if (gameStoreState.gameOver) {
            annihilateSpaceship();
          } else {
            startDying(TEXT_REASON_DEBRIS_CRASH);
          }
        }
      }

      // check mission objective status using live systemRef portalPosition when available
      if (
        isPortalInitialized &&
        !gameStoreState.gameOver &&
        !gameStoreState.isDying &&
        !gameStoreState.isFinishing &&
        !gameStoreState.levelFinished
      ) {
        const portalPos =
          systemData.portalPosition.lengthSq() > 0
            ? systemData.portalPosition
            : useGameStore.getState().portalPosition;
        const distToPortal = currentPos.distanceTo(portalPos);
        if (distToPortal < PORTALS_PORTAL_SIZE + 2) {
          flushHighFrequencyTelemetry(systemData, useGameStore.getState());
          startFinishing();
        }
      }

      if (orbitingPlanetIndex === null && !gameStoreState.isDying && !gameStoreState.isFinishing) {
        const captureIndex = checkOrbitCapture(currentPos, currentVel, planets, annihilatedPlanets);
        if (captureIndex !== null) {
          flushHighFrequencyTelemetry(systemData, useGameStore.getState());
          // convert incoming world velocity into the captured planet's local frame for a kink-free entry
          convertVelocityToPlanetFrame(currentVel, planets[captureIndex].velocity);
          // record captured planet immediately so a zero-delay annihilation on the next tick routes
          // through calculateSimplifiedNextState and restores activePlanet.velocity before boosting
          lastOrbitingPlanetIndexRef.current = captureIndex;
          setOrbitingPlanet(captureIndex, currentPos);
        }
      }

      // report continuous world speed while orbiting so HUD velocity and distance do not jump on capture/exit
      const nextActivePlanet =
        nextState.orbitingPlanetIndex !== null ? planets[nextState.orbitingPlanetIndex] : undefined;
      const reportedSpeed = nextActivePlanet
        ? Math.hypot(
            currentVel.x + nextActivePlanet.velocity.x,
            currentVel.y + nextActivePlanet.velocity.y,
          )
        : currentVel.length();
      const distanceToSun = currentPos.distanceTo(APP_SUN_POS);
      if (systemData.isFixedTimestepDriven && systemData.highFrequencyTelemetry) {
        // accumulate per-tick telemetry in the non-reactive holder for batched store sync
        const telemetry = systemData.highFrequencyTelemetry;
        telemetry.velocity = reportedSpeed;
        telemetry.distToSun = distanceToSun;
        telemetry.pendingDistanceDelta += reportedSpeed * dt;
        telemetry.pendingTelemetryDt += dt;
        telemetry.hasPendingTelemetry = true;
      } else {
        updateSpaceshipTelemetry(reportedSpeed, distanceToSun, reportedSpeed * dt, dt);
      }
    },
    [
      annihilateSpaceship,
      clearLastAnnihilated,
      disablePlanet,
      resetCounter,
      setOrbitingPlanet,
      startDying,
      startFinishing,
      systemRef,
      updateSpaceshipTelemetry,
    ],
  );

  // register lockstep callback on systemRef for useSolarSystemSimulation with ownership-checked cleanup
  useEffect(() => {
    const systemData = systemRef.current;
    if (!systemData) {
      return undefined;
    }
    systemData.stepSpaceshipPhysics = stepSpaceshipPhysics;
    return () => {
      if (systemData.stepSpaceshipPhysics === stepSpaceshipPhysics) {
        systemData.stepSpaceshipPhysics = null;
      }
      if (systemRef.current?.stepSpaceshipPhysics === stepSpaceshipPhysics) {
        systemRef.current.stepSpaceshipPhysics = null;
      }
    };
  }, [stepSpaceshipPhysics, systemRef]);

  useFrame((_state, delta) => {
    if (!systemRef.current || systemRef.current.counter !== resetCounter) {
      return;
    }

    // re-attach lockstep physics callback if systemRef.current was replaced after mount
    if (systemRef.current.stepSpaceshipPhysics !== stepSpaceshipPhysics) {
      systemRef.current.stepSpaceshipPhysics = stepSpaceshipPhysics;
    }

    // pause physics if menu is open
    const gameStoreState = useGameStore.getState();
    if (
      gameStoreState.settingsMenuOpen ||
      gameStoreState.privacyMenuOpen ||
      gameStoreState.creditsMenuOpen ||
      gameStoreState.isLoadingLevel
    ) {
      return;
    }

    const planets = systemRef.current.planets;
    const currentPos = posRef.current;
    const currentVel = velRef.current;

    if (!gameStoreState.gameStarted) {
      systemRef.current.orbitOverspeedFactor = 0;
      systemRef.current.orbitReleaseHintFactor = 0;
      const p1 = planets[1];
      if (p1) {
        if (!initialOffsetRef.current) {
          initialOffsetRef.current = new Vector3().subVectors(initialPosition, p1.position);
        }
        currentPos.copy(p1.position).add(initialOffsetRef.current);
        prevPosRef.current.copy(currentPos);
        currentVel.copy(initialVelocity);
      }
      return;
    }

    // fallback for standalone tests that mount useSpaceshipPhysics without useSolarSystemSimulation
    if (!systemRef.current.isFixedTimestepDriven) {
      const actualDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
      stepSpaceshipPhysics(actualDelta * SPACESHIP_SPEED_MULTIPLIER);
    }

    // compute the Easy-only progressive green release-timing aid once per rendered frame
    const latestStoreState = useGameStore.getState();
    if (
      latestStoreState.settings.difficultyPreset === 'easy' &&
      latestStoreState.orbitingPlanetIndex !== null &&
      !latestStoreState.gameOver &&
      !latestStoreState.isDying &&
      !latestStoreState.isFinishing &&
      !latestStoreState.levelFinished &&
      !latestStoreState.isSpaceshipAnnihilated
    ) {
      const activePortalPosition =
        systemRef.current.portalPosition.lengthSq() > 0
          ? systemRef.current.portalPosition
          : latestStoreState.portalPosition;
      systemRef.current.orbitReleaseHintFactor = computeOrbitReleaseHintFactor({
        spaceshipPosition: currentPos,
        spaceshipVelocity: currentVel,
        planets,
        orbitingPlanetIndex: latestStoreState.orbitingPlanetIndex,
        totalPlanets: latestStoreState.totalPlanets,
        annihilatedPlanets: latestStoreState.annihilatedPlanets,
        portalPosition: activePortalPosition,
        sunRadius: latestStoreState.sunRadius,
        difficulty: latestStoreState.settings.difficultyParams,
      });
    } else {
      systemRef.current.orbitReleaseHintFactor = 0;
    }
  }, -3);

  return {
    posRef,
    prevPosRef,
    velRef,
    orbitAngleRef,
    orbitDirectionRef,
    capturedSpeedRef,
    currentOrbitRadiusRef,
    entrySpeedRef,
    entryRadiusRef,
    crashedIntoPlanetRef,
    triggerBoostRef,
  };
}
