import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Vector3 } from 'three';
import { PHYSICS_TRANSITION_FINISH_DELAY } from '../components/ui/finish-screen.config';
import { GAME_OVER_SCREEN_TRANSITION_DIE_DELAY } from '../components/ui/game-over-screen.config';
import {
  ORBITAL_DEBRIS_ESCAPE_BOUNDARY_MULTIPLIER,
  ORBITAL_DEBRIS_ESCAPE_BOUNDARY_PADDING,
} from '../entities/orbital-debris.config';
import { PORTALS_PORTAL_DIST_OFFSET } from '../entities/portal.config';
import type { SystemRefData } from '../entities/solar-system';
import {
  SOLAR_SYSTEM_COMET_MIN_PERIAPSIS,
  SOLAR_SYSTEM_DT_MAX,
  SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
  SOLAR_SYSTEM_MAX_FIXED_STEPS_PER_FRAME,
  SOLAR_SYSTEM_PLANET_OMEGA,
  SOLAR_SYSTEM_PORTAL_STORE_SYNC_INTERVAL_SECONDS,
  SOLAR_SYSTEM_TELEMETRY_STORE_SYNC_INTERVAL_SECONDS,
} from '../entities/solar-system.config';
import { SPACESHIP_SPEED_MULTIPLIER } from '../entities/spaceship.config';
import {
  clearOrbitalDebrisPool,
  createOrbitalDebrisPool,
  createOrbitalDebrisStepEvents,
  spawnCollisionOrbitalDebris,
  stepOrbitalDebrisPool,
} from '../physics/orbital-debris-physics';
import type { AnnihilationResult, CollisionImpactResult } from '../physics/solar-system-physics';
import {
  advancePhysicsAccumulator,
  calculatePlanetNextState,
  checkAnnihilationCollisions,
  computeCollisionConeVelocity,
  computeCollisionImpactKinematics,
  createCometGravitySources,
  getPlanetOrbitState,
  populateCometGravitySources,
} from '../physics/solar-system-physics';
import { flushHighFrequencyTelemetry } from '../physics/telemetry-sync';
import { computeNextSunRadius, useGameStore } from '../store';
import { seededRandom } from '../utils/random';

const _v1 = new Vector3();
const _portalAnchorPosition = new Vector3();
const _portalAnchorVelocity = new Vector3();
const _collisionResult: AnnihilationResult = {
  annihilatedPlanets: [],
  annihilatedRings: [],
  collisionPairsA: [],
  collisionPairsB: [],
};
const _celestialImpactVelocityA = new Vector3();
const _celestialImpactVelocityB = new Vector3();
const _celestialImpactResult: CollisionImpactResult = {
  impactSpeedScaleA: 1.0,
  impactSpeedScaleB: 1.0,
  relativeSpeed: 0,
};
const _cometGravitySources = createCometGravitySources(32);
const _orbitalDebrisStepEvents = createOrbitalDebrisStepEvents();

/**
 * Hook to drive the solar system simulation
 *
 * Orchestrates planet movement, sun growth, celestial collisions, and high-level
 * simulation state machine (transition delays).
 * Updates the systemRef in useFrame to keep high-frequency physics data
 * available to other systems without React state overhead.
 * @param systemRef Shared reference to the solar system state
 */
export function useSolarSystemSimulation(systemRef: React.RefObject<SystemRefData>) {
  const gameOver = useGameStore((s) => s.gameOver);
  const levelFinished = useGameStore((s) => s.levelFinished);
  const resetCounter = useGameStore((s) => s.resetCounter);
  const disablePlanet = useGameStore((s) => s.disablePlanet);
  const disableRings = useGameStore((s) => s.disableRings);
  const setLastPlanetDist = useGameStore((s) => s.setLastPlanetDist);
  const finishLevel = useGameStore((s) => s.finishLevel);
  const triggerGameOver = useGameStore((s) => s.triggerGameOver);
  const setPortalPosition = useGameStore((s) => s.setPortalPosition);

  const finishTimerRef = useRef(0);
  const deathTimerRef = useRef(0);
  const portalOrbitAngleRef = useRef<number | null>(null);
  const lastPortalStoreSyncTimeRef = useRef(-Infinity);
  const lastTelemetryStoreSyncTimeRef = useRef(-Infinity);

  // reset transition timer on game end or level completion
  useEffect(() => {
    if (gameOver || levelFinished) {
      finishTimerRef.current = 0;
      deathTimerRef.current = 0;
    }
  }, [gameOver, levelFinished]);

  // flush any accumulated telemetry on unmount so no deltas are lost
  useEffect(() => {
    return () => {
      if (systemRef.current) {
        flushHighFrequencyTelemetry(systemRef.current, useGameStore.getState());
      }
    };
  }, [systemRef]);

  // update last planet distance only when level changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally recalculate distance on level reset
  useEffect(() => {
    portalOrbitAngleRef.current = null;
    lastPortalStoreSyncTimeRef.current = -Infinity;
    lastTelemetryStoreSyncTimeRef.current = -Infinity;
    if (systemRef.current) {
      // reset pooled orbiting debris chunks cleanly on level transitions or restarts
      if (!systemRef.current.orbitalDebris) {
        systemRef.current.orbitalDebris = createOrbitalDebrisPool();
      } else {
        clearOrbitalDebrisPool(systemRef.current.orbitalDebris);
      }
      // reset high-frequency telemetry holder for the new level
      const initialSunRadius = useGameStore.getState().sunRadius;
      if (!systemRef.current.highFrequencyTelemetry) {
        systemRef.current.highFrequencyTelemetry = {
          sunRadius: initialSunRadius,
          previousSunRadius: initialSunRadius,
          hasPendingSunUpdate: false,
          reachedSupernovaBoundary: false,
          reachedCollapseTarget: false,
          velocity: 0,
          distToSun: 0,
          pendingDistanceDelta: 0,
          pendingTelemetryDt: 0,
          hasPendingTelemetry: false,
        };
      } else {
        systemRef.current.highFrequencyTelemetry.sunRadius = initialSunRadius;
        systemRef.current.highFrequencyTelemetry.previousSunRadius = initialSunRadius;
        systemRef.current.highFrequencyTelemetry.hasPendingSunUpdate = false;
        systemRef.current.highFrequencyTelemetry.reachedSupernovaBoundary = false;
        systemRef.current.highFrequencyTelemetry.reachedCollapseTarget = false;
        systemRef.current.highFrequencyTelemetry.pendingDistanceDelta = 0;
        systemRef.current.highFrequencyTelemetry.pendingTelemetryDt = 0;
        systemRef.current.highFrequencyTelemetry.hasPendingTelemetry = false;
      }
      // prefer the pre-calculated portal distance from the factory
      if (systemRef.current.portalDist > 0) {
        setLastPlanetDist(systemRef.current.portalDist);
        return;
      }
      const planets = systemRef.current.planets;
      let lastPlanet: SystemRefData['planets'][number] | undefined;
      for (let i = planets.length - 1; i >= 0; i--) {
        if (planets[i].isPlanet) {
          lastPlanet = planets[i];
          break;
        }
      }
      if (lastPlanet && planets[0]) {
        // fallback to last planet distance plus Atmosphere edge and portal offset
        const fallbackDistance =
          lastPlanet.position.distanceTo(planets[0].position) +
          (lastPlanet.atmosphereRadius || 0) +
          PORTALS_PORTAL_DIST_OFFSET;
        setLastPlanetDist(fallbackDistance);
      }
    }
  }, [resetCounter, setLastPlanetDist, systemRef]);

  useFrame((_state, delta) => {
    if (!systemRef.current || systemRef.current.counter !== resetCounter) {
      return;
    }

    // pause simulation if menu is open and flush any pending telemetry first
    const gameStoreState = useGameStore.getState();
    if (
      gameStoreState.settingsMenuOpen ||
      gameStoreState.privacyMenuOpen ||
      gameStoreState.creditsMenuOpen ||
      gameStoreState.isLoadingLevel
    ) {
      flushHighFrequencyTelemetry(systemRef.current, gameStoreState);
      return;
    }

    const systemData = systemRef.current;
    if (!systemData.highFrequencyTelemetry) {
      systemData.highFrequencyTelemetry = {
        sunRadius: gameStoreState.sunRadius,
        previousSunRadius: gameStoreState.sunRadius,
        hasPendingSunUpdate: false,
        reachedSupernovaBoundary: false,
        reachedCollapseTarget: false,
        velocity: gameStoreState.velocity,
        distToSun: gameStoreState.distToSun,
        pendingDistanceDelta: 0,
        pendingTelemetryDt: 0,
        hasPendingTelemetry: false,
      };
    }
    const telemetry = systemData.highFrequencyTelemetry;
    const { gameStarted, isFinishing, isDying } = gameStoreState;

    // only seed sunRadius from the store before the fixed-timestep loop takes authority
    if (!gameStarted || !systemData.isFixedTimestepDriven) {
      telemetry.sunRadius = gameStoreState.sunRadius;
      telemetry.previousSunRadius = gameStoreState.sunRadius;
    }
    const sunRadius = telemetry.sunRadius;

    const planets = systemData.planets;
    const now = performance.now() / 1000;

    // sync sun physical radius for pre-start physics detection
    let isSwallowing = sunRadius >= systemData.portalDist;

    if (isSwallowing && !gameStoreState.isPortalAnnihilated && !gameStoreState.isStarting) {
      flushHighFrequencyTelemetry(systemData, useGameStore.getState());
      useGameStore.getState().disablePortal();
    }

    // handle level completion transition delay
    if (isFinishing && !levelFinished) {
      finishTimerRef.current += delta;
      if (finishTimerRef.current > PHYSICS_TRANSITION_FINISH_DELAY) {
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        finishLevel();
      }
    }

    // handle death sequence transition delay
    if (isDying && !gameOver) {
      deathTimerRef.current += delta;
      if (deathTimerRef.current > GAME_OVER_SCREEN_TRANSITION_DIE_DELAY) {
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        triggerGameOver(gameStoreState.gameOverReason);
      }
    }

    if (!gameStarted) {
      return;
    }

    const actualDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
    const framePhysicsDelta = actualDelta * SPACESHIP_SPEED_MULTIPLIER;
    const sunPos = planets[0].position;

    systemData.isFixedTimestepDriven = true;
    // lazily initialize previous-position caches so tests constructing minimal systemData stay safe
    if (
      !systemData.previousPlanetPositions ||
      systemData.previousPlanetPositions.length !== planets.length
    ) {
      systemData.previousPlanetPositions = planets.map((body) => body.position.clone());
    }
    if (!systemData.previousPortalPosition) {
      systemData.previousPortalPosition = systemData.portalPosition.clone();
    }

    // advance fixed-step accumulator; drop excess backlog if a frame hitch hits the step cap
    const accumulatorResult = advancePhysicsAccumulator(
      systemData.physicsAccumulator ?? 0,
      framePhysicsDelta,
      SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
      SOLAR_SYSTEM_MAX_FIXED_STEPS_PER_FRAME,
    );
    const accumulator = accumulatorResult.remainingAccumulator;

    // locate the outermost planet once before ticking
    let lastPlanet: SystemRefData['planets'][number] | undefined;
    let lastPlanetIndex = -1;
    for (let i = planets.length - 1; i >= 0; i--) {
      if (planets[i].isPlanet) {
        lastPlanet = planets[i];
        lastPlanetIndex = i;
        break;
      }
    }

    let portalUpdatedThisFrame = false;
    for (let stepIndex = 0; stepIndex < accumulatorResult.stepCount; stepIndex++) {
      // snapshot previous positions right before advancing for smooth render interpolation
      const previousPlanetPositions = systemData.previousPlanetPositions;
      for (let i = 0; i < planets.length; i++) {
        previousPlanetPositions[i].copy(planets[i].position);
      }
      systemData.previousPortalPosition.copy(systemData.portalPosition);
      telemetry.previousSunRadius = telemetry.sunRadius;

      // advance integer physics tick and let the Demo Player fire exact-tick releases before integration
      const nextTick = (systemData.physicsTick ?? 0) + 1;
      systemData.physicsTick = nextTick;
      // flush pending telemetry before Demo Player callbacks can trigger annihilateNextPlanet
      if (systemData.onBeforePhysicsTick) {
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        systemData.onBeforePhysicsTick(nextTick);
      }

      // re-read store state in case onBeforePhysicsTick just annihilated the orbited planet
      const tickStoreState = useGameStore.getState();
      const tickAnnihilatedPlanets = tickStoreState.annihilatedPlanets;

      // --- Planet Movement Update ---
      // advance analytical planets first, pack active gravity sources once, then integrate Comets
      let hasComets = false;
      for (let i = 1; i < planets.length; i++) {
        const p = planets[i];
        if (p.isComet) {
          hasComets = true;
          continue;
        }
        p.currentAngle = calculatePlanetNextState(
          p,
          sunPos,
          SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
          tickAnnihilatedPlanets.has(i),
          planets,
          tickAnnihilatedPlanets,
        );
      }
      const orbitalDebrisPool = systemData.orbitalDebris;
      const hasOrbitalDebris = orbitalDebrisPool !== undefined && orbitalDebrisPool.activeCount > 0;
      if (hasComets || hasOrbitalDebris) {
        populateCometGravitySources(planets, tickAnnihilatedPlanets, _cometGravitySources);
      }
      if (hasComets) {
        for (let i = 1; i < planets.length; i++) {
          const p = planets[i];
          if (!p.isComet) {
            continue;
          }
          p.currentAngle = calculatePlanetNextState(
            p,
            sunPos,
            SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
            tickAnnihilatedPlanets.has(i),
            planets,
            tickAnnihilatedPlanets,
            _cometGravitySources,
          );
        }
      }
      // advance persistent orbiting debris chunks in lockstep with Comets and active planets
      if (hasOrbitalDebris && orbitalDebrisPool) {
        const escapeBoundaryRadius = Math.max(
          systemData.portalDist * ORBITAL_DEBRIS_ESCAPE_BOUNDARY_MULTIPLIER +
            ORBITAL_DEBRIS_ESCAPE_BOUNDARY_PADDING,
          SOLAR_SYSTEM_COMET_MIN_PERIAPSIS + 120,
        );
        stepOrbitalDebrisPool(
          orbitalDebrisPool,
          sunPos,
          telemetry.sunRadius,
          tickStoreState.sunMass,
          planets,
          tickAnnihilatedPlanets,
          _cometGravitySources,
          escapeBoundaryRadius,
          SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
          _orbitalDebrisStepEvents,
        );
        if (_orbitalDebrisStepEvents.sunConsumedMass > 0) {
          useGameStore.getState().addSunMass(_orbitalDebrisStepEvents.sunConsumedMass);
        }
        const debrisImpactCount = _orbitalDebrisStepEvents.impactPositionsX.length;
        if (debrisImpactCount > 0 && systemData.emitAnnihilationDebris) {
          for (let impactIndex = 0; impactIndex < debrisImpactCount; impactIndex++) {
            const impactColor = _orbitalDebrisStepEvents.impactColors[impactIndex];
            systemData.emitAnnihilationDebris(
              _orbitalDebrisStepEvents.impactPositionsX[impactIndex],
              _orbitalDebrisStepEvents.impactPositionsY[impactIndex],
              0,
              _orbitalDebrisStepEvents.impactVelocitiesX[impactIndex],
              _orbitalDebrisStepEvents.impactVelocitiesY[impactIndex],
              _orbitalDebrisStepEvents.impactRadii[impactIndex],
              Math.PI,
              impactColor,
              '#ffffff',
              'phase1-spark',
              1.0,
            );
          }
        }
      }

      // --- Portal Position Update ---
      // position portal radially outward from the outermost planet's Atmosphere edge (ignoring comets)
      // keep advancing along the ghost elliptical orbit even after the last planet is Annihilated
      if (
        !tickStoreState.levelFinished &&
        !tickStoreState.gameOver &&
        !tickStoreState.isFinishing &&
        lastPlanet
      ) {
        if (tickAnnihilatedPlanets.has(lastPlanetIndex)) {
          // advance ghost orbit angle without mutating the Annihilated planet's frozen position
          const signedOmega = SOLAR_SYSTEM_PLANET_OMEGA * (lastPlanet.orbitDirection ?? 1);
          portalOrbitAngleRef.current =
            (portalOrbitAngleRef.current ?? lastPlanet.currentAngle ?? 0) +
            SOLAR_SYSTEM_FIXED_PHYSICS_STEP * signedOmega;
          getPlanetOrbitState(
            portalOrbitAngleRef.current,
            lastPlanet.semiMajorAxis || 0,
            lastPlanet.semiMinorAxis || 0,
            lastPlanet.focusOffset || 0,
            sunPos,
            _portalAnchorPosition,
            _portalAnchorVelocity,
            signedOmega,
            lastPlanet.orbitRotation ?? 0,
          );
        } else {
          // track active planet position directly and keep ghost orbit angle synced
          portalOrbitAngleRef.current = lastPlanet.currentAngle || 0;
          _portalAnchorPosition.copy(lastPlanet.position);
        }

        // calculate normalized outward direction from sun to orbital anchor
        _v1.subVectors(_portalAnchorPosition, sunPos).normalize();
        // measure offset from the outer edge of the last planet's Atmosphere
        const totalPortalOffset = (lastPlanet.atmosphereRadius || 0) + PORTALS_PORTAL_DIST_OFFSET;
        // compute next portal position in-place to avoid allocating in useFrame
        _v1.multiplyScalar(totalPortalOffset).add(_portalAnchorPosition);

        // update both the high-frequency ref and live distance from the sun
        systemData.portalPosition.copy(_v1);
        systemData.portalDist = systemData.portalPosition.distanceTo(sunPos);
        portalUpdatedThisFrame = true;
      }

      // --- Sun Growth & Portal Consumption ---
      const currentSunStatus = tickStoreState.sunStatus;
      let shouldFlushNow = false;
      isSwallowing = telemetry.sunRadius >= systemData.portalDist;
      if (isSwallowing && !tickStoreState.isPortalAnnihilated && !tickStoreState.isStarting) {
        shouldFlushNow = true;
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        useGameStore.getState().disablePortal();
      }
      if (currentSunStatus === 'normal' && isSwallowing) {
        shouldFlushNow = true;
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        useGameStore
          .getState()
          .triggerSupernova(tickStoreState.gameOverReason || 'The sun consumed the system');
      } else if (
        currentSunStatus !== 'supernova_flash' &&
        currentSunStatus !== 'remnant' &&
        !tickStoreState.isStarting &&
        !tickStoreState.isLoadingLevel &&
        !tickStoreState.settingsMenuOpen &&
        !tickStoreState.privacyMenuOpen &&
        !tickStoreState.creditsMenuOpen
      ) {
        // advance authoritative sun radius in the non-reactive holder and batch the store sync
        const nextSun = computeNextSunRadius(
          telemetry.sunRadius,
          tickStoreState.sunGrowthRate,
          currentSunStatus,
          tickStoreState.sunSupernovaRadius,
          SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
        );
        telemetry.sunRadius = nextSun.radius;
        telemetry.hasPendingSunUpdate = true;
        if (nextSun.reachedSupernovaBoundary) {
          telemetry.reachedSupernovaBoundary = true;
          shouldFlushNow = true;
        }
        if (nextSun.reachedCollapseTarget) {
          telemetry.reachedCollapseTarget = true;
          shouldFlushNow = true;
        }
      }

      // sync sun physical radius and mass immediately so Spaceship checks match this exact tick
      if (planets[0]?.isSun) {
        planets[0].radius = telemetry.sunRadius;
        planets[0].atmosphereRadius = telemetry.sunRadius;
        planets[0].crashRadius = telemetry.sunRadius;
        planets[0].mass = tickStoreState.sunMass;
      }

      // resolve celestial-to-celestial collisions in strict lockstep before Spaceship step
      checkAnnihilationCollisions(
        planets,
        tickAnnihilatedPlanets,
        tickStoreState.annihilatedRings,
        _collisionResult,
      );
      const pairsA = _collisionResult.collisionPairsA;
      const pairsB = _collisionResult.collisionPairsB;
      if (pairsA && pairsB && pairsA.length > 0) {
        for (let pairIndex = 0; pairIndex < pairsA.length; pairIndex++) {
          const indexA = pairsA[pairIndex];
          const indexB = pairsB[pairIndex];
          const bodyA = planets[indexA];
          const bodyB = planets[indexB];
          if (!bodyA || !bodyB) {
            continue;
          }
          // spawn persistent orbiting debris chunks from pre-impact Comet–Planet velocities
          const isCometPlanetCollision =
            (bodyA.isPlanet === true && bodyB.isComet === true) ||
            (bodyA.isComet === true && bodyB.isPlanet === true);
          if (isCometPlanetCollision) {
            if (!systemData.orbitalDebris) {
              systemData.orbitalDebris = createOrbitalDebrisPool();
            }
            const planetBody = bodyA.isPlanet ? bodyA : bodyB;
            const cometBody = bodyA.isComet ? bodyA : bodyB;
            const collisionSeed =
              (resetCounter + 1) * 100003 + nextTick * 7919 + indexA * 131 + indexB * 17;
            spawnCollisionOrbitalDebris(
              systemData.orbitalDebris,
              planetBody,
              cometBody,
              seededRandom(collisionSeed),
              sunPos,
              tickStoreState.sunMass,
            );
          }
          computeCollisionImpactKinematics(
            bodyA.position,
            bodyA.velocity,
            bodyA.mass,
            bodyB.position,
            bodyB.velocity,
            bodyB.mass,
            _celestialImpactVelocityA,
            _celestialImpactVelocityB,
            _celestialImpactResult,
          );
          if (!bodyA.isSun) {
            if (!bodyA.impactConeVelocity) {
              bodyA.impactConeVelocity = new Vector3();
            }
            computeCollisionConeVelocity(
              bodyA.velocity,
              _celestialImpactVelocityA,
              _celestialImpactResult.relativeSpeed,
              bodyA.impactConeVelocity,
            );
            bodyA.isCollisionAnnihilation = true;
            bodyA.velocity.copy(_celestialImpactVelocityA);
            bodyA.impactDebrisSpeedScale = _celestialImpactResult.impactSpeedScaleA;
          }
          if (!bodyB.isSun) {
            if (!bodyB.impactConeVelocity) {
              bodyB.impactConeVelocity = new Vector3();
            }
            computeCollisionConeVelocity(
              bodyB.velocity,
              _celestialImpactVelocityB,
              _celestialImpactResult.relativeSpeed,
              bodyB.impactConeVelocity,
            );
            bodyB.isCollisionAnnihilation = true;
            bodyB.velocity.copy(_celestialImpactVelocityB);
            bodyB.impactDebrisSpeedScale = _celestialImpactResult.impactSpeedScaleB;
          }
        }
      }
      if (_collisionResult.annihilatedPlanets.length > 0) {
        for (let index = 0; index < _collisionResult.annihilatedPlanets.length; index++) {
          const planetIndex = _collisionResult.annihilatedPlanets[index];
          const body = planets[planetIndex];
          if (body && body.position.distanceTo(planets[0].position) < telemetry.sunRadius) {
            useGameStore.getState().addSunMass(body.mass || 0);
          }
          disablePlanet(planetIndex);
        }
      }
      if (_collisionResult.annihilatedRings.length > 0) {
        for (let index = 0; index < _collisionResult.annihilatedRings.length; index++) {
          disableRings(_collisionResult.annihilatedRings[index]);
        }
      }

      // advance Spaceship physics in strict 1:1 lockstep with planets and sun growth
      systemData.stepSpaceshipPhysics?.(SOLAR_SYSTEM_FIXED_PHYSICS_STEP);

      // flush immediately on sun lifecycle transitions so supernova/collapse events fire on the exact tick
      if (shouldFlushNow) {
        flushHighFrequencyTelemetry(systemData, useGameStore.getState());
        lastTelemetryStoreSyncTimeRef.current = now;
      }
    }

    systemData.physicsAccumulator = accumulator;
    systemData.physicsAlpha = Math.max(
      0,
      Math.min(1, accumulator / SOLAR_SYSTEM_FIXED_PHYSICS_STEP),
    );

    // keep wall-clock supernova flash timer outside the fixed-step loop
    const postLoopStoreState = useGameStore.getState();
    const hasUrgentEvent =
      postLoopStoreState.gameOver ||
      postLoopStoreState.isDying ||
      postLoopStoreState.isFinishing ||
      postLoopStoreState.levelFinished ||
      postLoopStoreState.sunStatus === 'supernova_flash';

    if (
      hasUrgentEvent ||
      now - lastTelemetryStoreSyncTimeRef.current >=
        SOLAR_SYSTEM_TELEMETRY_STORE_SYNC_INTERVAL_SECONDS
    ) {
      flushHighFrequencyTelemetry(systemData, postLoopStoreState);
      lastTelemetryStoreSyncTimeRef.current = now;
    }

    if (postLoopStoreState.sunStatus === 'supernova_flash') {
      finishTimerRef.current += delta;
      if (finishTimerRef.current > 1.0) {
        postLoopStoreState.triggerCollapse();
        finishTimerRef.current = 0;
      }
    }

    // throttle portal store writes to ~15 Hz to avoid notifying subscribers every frame
    if (portalUpdatedThisFrame) {
      const currentTimeSeconds = performance.now() / 1000;
      if (
        !postLoopStoreState.isPortalInitialized ||
        currentTimeSeconds - lastPortalStoreSyncTimeRef.current >=
          SOLAR_SYSTEM_PORTAL_STORE_SYNC_INTERVAL_SECONDS
      ) {
        // stagger subsequent portal store syncs by ~1/4 interval (~1 frame at 60 Hz) from culling
        lastPortalStoreSyncTimeRef.current = !postLoopStoreState.isPortalInitialized
          ? currentTimeSeconds - SOLAR_SYSTEM_PORTAL_STORE_SYNC_INTERVAL_SECONDS * 0.25
          : currentTimeSeconds;
        setPortalPosition(systemData.portalPosition);
      }
    }
  }, -4);
}
