import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { Vector3 } from 'three';
import { APP_COLLISION_CHECK_INTERVAL } from '../app.config';
import { PHYSICS_TRANSITION_FINISH_DELAY } from '../components/ui/finish-screen.config';
import { GAME_OVER_SCREEN_TRANSITION_DIE_DELAY } from '../components/ui/game-over-screen.config';
import { PORTALS_PORTAL_DIST_OFFSET } from '../entities/portal.config';
import type { SystemRefData } from '../entities/solar-system';
import {
  SOLAR_SYSTEM_DT_MAX,
  SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
  SOLAR_SYSTEM_MAX_FIXED_STEPS_PER_FRAME,
  SOLAR_SYSTEM_PLANET_OMEGA,
  SOLAR_SYSTEM_PORTAL_STORE_SYNC_INTERVAL_SECONDS,
} from '../entities/solar-system.config';
import { SPACESHIP_SPEED_MULTIPLIER } from '../entities/spaceship.config';
import type { AnnihilationResult } from '../physics/solar-system-physics';
import {
  calculatePlanetNextState,
  checkAnnihilationCollisions,
  getPlanetOrbitState,
} from '../physics/solar-system-physics';
import { useGameStore } from '../store';

const _v1 = new Vector3();
const _portalAnchorPosition = new Vector3();
const _portalAnchorVelocity = new Vector3();
const _collisionResult: AnnihilationResult = { annihilatedPlanets: [], annihilatedRings: [] };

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
  const growSun = useGameStore((s) => s.growSun);
  const resetCounter = useGameStore((s) => s.resetCounter);
  const disablePlanet = useGameStore((s) => s.disablePlanet);
  const disableRings = useGameStore((s) => s.disableRings);
  const setLastPlanetDist = useGameStore((s) => s.setLastPlanetDist);
  const finishLevel = useGameStore((s) => s.finishLevel);
  const triggerGameOver = useGameStore((s) => s.triggerGameOver);
  const setPortalPosition = useGameStore((s) => s.setPortalPosition);

  const lastCollisionCheckRef = useRef(0);
  const finishTimerRef = useRef(0);
  const deathTimerRef = useRef(0);
  const portalOrbitAngleRef = useRef<number | null>(null);
  const lastPortalStoreSyncTimeRef = useRef(-Infinity);

  // reset transition timer on game end or level completion
  useEffect(() => {
    if (gameOver || levelFinished) {
      finishTimerRef.current = 0;
      deathTimerRef.current = 0;
    }
  }, [gameOver, levelFinished]);

  // update last planet distance only when level changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally recalculate distance on level reset
  useEffect(() => {
    portalOrbitAngleRef.current = null;
    lastPortalStoreSyncTimeRef.current = -Infinity;
    if (systemRef.current) {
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

    // pause simulation if menu is open
    const gameStoreState = useGameStore.getState();
    if (
      gameStoreState.settingsMenuOpen ||
      gameStoreState.privacyMenuOpen ||
      gameStoreState.creditsMenuOpen ||
      gameStoreState.isLoadingLevel
    ) {
      return;
    }

    const { sunRadius, gameStarted, isFinishing, isDying } = gameStoreState;

    const systemData = systemRef.current;
    const planets = systemData.planets;
    const now = performance.now() / 1000;

    // sync sun physical radius for pre-start physics detection
    let isSwallowing = sunRadius >= systemData.portalDist;

    if (isSwallowing && !gameStoreState.isPortalAnnihilated && !gameStoreState.isStarting) {
      useGameStore.getState().disablePortal();
    }

    // handle level completion transition delay
    if (isFinishing && !levelFinished) {
      finishTimerRef.current += delta;
      if (finishTimerRef.current > PHYSICS_TRANSITION_FINISH_DELAY) {
        finishLevel();
      }
    }

    // handle death sequence transition delay
    if (isDying && !gameOver) {
      deathTimerRef.current += delta;
      if (deathTimerRef.current > GAME_OVER_SCREEN_TRANSITION_DIE_DELAY) {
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

    const maxAccumulatedTime =
      SOLAR_SYSTEM_FIXED_PHYSICS_STEP * SOLAR_SYSTEM_MAX_FIXED_STEPS_PER_FRAME;
    let accumulator = (systemData.physicsAccumulator ?? 0) + framePhysicsDelta;
    if (accumulator > maxAccumulatedTime) {
      accumulator = maxAccumulatedTime;
    }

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

    let stepsExecuted = 0;
    let portalUpdatedThisFrame = false;
    while (
      accumulator >= SOLAR_SYSTEM_FIXED_PHYSICS_STEP &&
      stepsExecuted < SOLAR_SYSTEM_MAX_FIXED_STEPS_PER_FRAME
    ) {
      accumulator -= SOLAR_SYSTEM_FIXED_PHYSICS_STEP;
      stepsExecuted++;

      // snapshot previous positions right before advancing for smooth render interpolation
      const previousPlanetPositions = systemData.previousPlanetPositions;
      for (let i = 0; i < planets.length; i++) {
        previousPlanetPositions[i].copy(planets[i].position);
      }
      systemData.previousPortalPosition.copy(systemData.portalPosition);

      // advance integer physics tick and let the Demo Player fire exact-tick releases before integration
      const nextTick = (systemData.physicsTick ?? 0) + 1;
      systemData.physicsTick = nextTick;
      systemData.onBeforePhysicsTick?.(nextTick);

      // re-read store state in case onBeforePhysicsTick just annihilated the orbited planet
      const tickStoreState = useGameStore.getState();
      const tickAnnihilatedPlanets = tickStoreState.annihilatedPlanets;

      // --- Planet Movement Update ---
      for (let i = 1; i < planets.length; i++) {
        const p = planets[i];
        p.currentAngle = calculatePlanetNextState(
          p,
          sunPos,
          SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
          tickAnnihilatedPlanets.has(i),
          planets,
          tickAnnihilatedPlanets,
        );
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
      isSwallowing = tickStoreState.sunRadius >= systemData.portalDist;
      if (isSwallowing && !tickStoreState.isPortalAnnihilated && !tickStoreState.isStarting) {
        tickStoreState.disablePortal();
      }
      if (currentSunStatus === 'normal' && isSwallowing) {
        tickStoreState.triggerSupernova(
          tickStoreState.gameOverReason || 'The sun consumed the system',
        );
      } else if (currentSunStatus !== 'supernova_flash' && currentSunStatus !== 'remnant') {
        growSun(SOLAR_SYSTEM_FIXED_PHYSICS_STEP);
      }

      // sync sun physical radius and mass immediately so Spaceship checks match this exact tick
      const postGrowthStoreState = useGameStore.getState();
      if (planets[0]?.isSun) {
        planets[0].radius = postGrowthStoreState.sunRadius;
        planets[0].atmosphereRadius = postGrowthStoreState.sunRadius;
        planets[0].crashRadius = postGrowthStoreState.sunRadius;
        planets[0].mass = postGrowthStoreState.sunMass;
      }

      // advance Spaceship physics in strict 1:1 lockstep with planets and sun growth
      systemData.stepSpaceshipPhysics?.(SOLAR_SYSTEM_FIXED_PHYSICS_STEP);
    }

    systemData.physicsAccumulator = accumulator;
    systemData.physicsAlpha = Math.max(
      0,
      Math.min(1, accumulator / SOLAR_SYSTEM_FIXED_PHYSICS_STEP),
    );

    // keep wall-clock supernova flash timer outside the fixed-step loop
    const postLoopStoreState = useGameStore.getState();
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
        lastPortalStoreSyncTimeRef.current = currentTimeSeconds;
        setPortalPosition(systemData.portalPosition);
      }
    }

    // --- Celestial Collision Detection (Throttled) ---
    // Note: APP_COLLISION_CHECK_INTERVAL is used here for throttling
    if (now - lastCollisionCheckRef.current > APP_COLLISION_CHECK_INTERVAL) {
      const collisionStoreState = useGameStore.getState();
      const collisionSunRadius = collisionStoreState.sunRadius;
      checkAnnihilationCollisions(
        planets,
        collisionStoreState.annihilatedPlanets,
        collisionStoreState.annihilatedRings,
        _collisionResult,
      );
      _collisionResult.annihilatedPlanets.forEach((idx: number) => {
        const p = planets[idx];
        if (p) {
          // If swallowed by sun, add its mass to the sun
          if (p.position.distanceTo(planets[0].position) < collisionSunRadius) {
            useGameStore.getState().addSunMass(p.mass || 0);
          }
        }
        disablePlanet(idx);
      });
      _collisionResult.annihilatedRings.forEach((idx: number) => {
        disableRings(idx);
      });
      lastCollisionCheckRef.current = now;
    }
  }, -4);
}
