/**
 * Hook that drives the predictive Demo Player autopilot and auto-advance timers.
 * Made with the help of Gemini.
 */
import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { type Camera, Vector3 } from 'three';
import type { DifficultyParameters } from '../difficulty.config';
import type { SystemRefData } from '../entities/solar-system';
import {
  SOLAR_SYSTEM_DT_MAX,
  SOLAR_SYSTEM_FIXED_PHYSICS_STEP,
} from '../entities/solar-system.config';
import { SPACESHIP_SPEED_MULTIPLIER } from '../entities/spaceship.config';
import { createEmptyDemoPlayerPlan, planDemoPlayerRelease } from '../physics/demo-player';
import {
  DEMO_PLAYER_AUTO_ADVANCE_DELAY_MS,
  DEMO_PLAYER_AUTO_RESTART_DELAY_MS,
  DEMO_PLAYER_FINE_SIM_STEP,
  DEMO_PLAYER_FINE_SIM_STEP_MAX,
  DEMO_PLAYER_FINE_SIM_STEP_MIN,
  DEMO_PLAYER_MAX_LATE_REPLANS,
  DEMO_PLAYER_PRERELEASE_REFINE_WINDOW,
  DEMO_PLAYER_VIEWPORT_NDC_MARGIN,
  DEMO_PLAYER_WORKER_MIN_RELEASE_DELAY,
} from '../physics/demo-player.config';
import {
  computeSignedAngleDeltaDegrees,
  computeTrajectoryPointDeviation,
  createDemoDebugLog,
  type DemoBodySnapshot,
  pushDemoDebugEntry,
} from '../physics/demo-player-debug';
import {
  applyDemoWorkerPlanResponse,
  type DemoWorkerPlanResponse,
  serializeCelestialBodies,
} from '../physics/demo-player-worker-protocol';
import { useGameStore } from '../store';

/**
 * Properties for the useDemoPlayer hook
 */
export interface UseDemoPlayerProps {
  /** live world position ref of the Spaceship */
  positionRef: React.RefObject<Vector3>;
  /** live world velocity ref of the Spaceship */
  velocityRef: React.RefObject<Vector3>;
  /** live orbit angle ref of the Spaceship */
  orbitAngleRef: React.RefObject<number | null>;
  /** live orbit direction ref of the Spaceship */
  orbitDirectionRef: React.RefObject<number>;
  /** live captured speed ref of the Spaceship */
  capturedSpeedRef: React.RefObject<number | null>;
  /** live orbit radius ref of the Spaceship */
  currentOrbitRadiusRef: React.RefObject<number | null>;
  /** live entry speed ref of the Spaceship */
  entrySpeedRef: React.RefObject<number | null>;
  /** live entry radius ref of the Spaceship */
  entryRadiusRef: React.RefObject<number | null>;
  /** shared solar system ref holding planets and demo plan */
  systemRef: React.RefObject<SystemRefData>;
  /** current level reset counter */
  resetCounter: number;
}

// reusable scratchpads for projecting viewport visibility without heap allocations
const _projectionScratch = new Vector3();
const _visiblePlanetIndices = new Set<number>();

/**
 * Checks whether a world position projects inside the camera viewport NDC bounds
 * @param worldPosition - world coordinate to project
 * @param camera - active R3F camera
 */
function isWorldPositionInViewport(worldPosition: Vector3, camera: Camera): boolean {
  _projectionScratch.copy(worldPosition).project(camera);
  return (
    Math.abs(_projectionScratch.x) <= DEMO_PLAYER_VIEWPORT_NDC_MARGIN &&
    Math.abs(_projectionScratch.y) <= DEMO_PLAYER_VIEWPORT_NDC_MARGIN &&
    _projectionScratch.z >= -1 &&
    _projectionScratch.z <= 1
  );
}

/**
 * Captures a compact snapshot of the solar system bodies for `#debug` Demo Player logs
 * @param systemData - live solar system reference data
 * @param annihilatedPlanets - currently annihilated planet indices
 */
function snapshotSolarSystemBodies(
  systemData: SystemRefData,
  annihilatedPlanets: Set<number>,
): DemoBodySnapshot[] {
  const snapshots: DemoBodySnapshot[] = [];
  for (let bodyIndex = 0; bodyIndex < systemData.planets.length; bodyIndex++) {
    const body = systemData.planets[bodyIndex];
    const kind: DemoBodySnapshot['kind'] = body.isSun ? 'sun' : body.isComet ? 'comet' : 'planet';
    snapshots.push({
      index: bodyIndex,
      id: body.id,
      kind,
      annihilated: annihilatedPlanets.has(bodyIndex),
      dormant: Boolean(body.isDormant),
      positionX: Number(body.position.x.toFixed(2)),
      positionY: Number(body.position.y.toFixed(2)),
      velocityX: Number(body.velocity.x.toFixed(2)),
      velocityY: Number(body.velocity.y.toFixed(2)),
      radius: Number(body.radius.toFixed(2)),
      atmosphereRadius: Number(body.atmosphereRadius.toFixed(2)),
      crashRadius: Number(body.crashRadius.toFixed(2)),
      mass: Number(body.mass.toFixed(1)),
      orbitDirection: body.orbitDirection ?? 1,
      semiMajorAxis: Number((body.semiMajorAxis ?? 0).toFixed(2)),
      semiMinorAxis: Number((body.semiMinorAxis ?? 0).toFixed(2)),
      focusOffset: Number((body.focusOffset ?? 0).toFixed(2)),
      orbitRotation: Number((body.orbitRotation ?? 0).toFixed(4)),
      currentAngle: Number((body.currentAngle ?? 0).toFixed(5)),
      isInterstellar: Boolean(body.isInterstellar),
    });
  }
  return snapshots;
}

/**
 * Tracks an in-flight Web Worker request so elapsed physics time stays synced
 */
interface PendingWorkerRequest {
  requestId: number;
  isRefine: boolean;
  resetCounter: number;
  sourcePlanetIndex: number;
  snapshotTick: number;
  elapsedWhileComputing: number;
  debugContext?: {
    level: number;
    resetCounter: number;
    framePhysicsStep: number;
    measuredPhysicsStep: number;
    difficultyPreset: string;
    difficultyParams: DifficultyParameters;
    demoSettings: Record<string, unknown>;
    sunRadius: number;
    sunMass: number;
    portalPosition: { x: number; y: number };
    visiblePlanets: number[] | null;
    isPortalVisible: boolean | null;
    spaceshipStart: Record<string, unknown>;
    bodies: DemoBodySnapshot[];
  };
}

/**
 * Builds a concise string signature representing the planning-relevant Demo Player settings
 */
function getDemoSettingsSignature(
  skipStrategy: string,
  flightStyle: string,
  avoidFullOrbits: boolean,
  useComets: boolean,
  difficultyPreset: string,
  difficultyParams: DifficultyParameters,
): string {
  return [
    skipStrategy,
    flightStyle,
    avoidFullOrbits ? 1 : 0,
    useComets ? 1 : 0,
    difficultyPreset,
    difficultyParams.planetGravityMultiplier,
    difficultyParams.sunGravityMultiplier,
    difficultyParams.outerFunnelStrength,
    difficultyParams.outerFunnelRange,
    difficultyParams.orbitStabilization,
    difficultyParams.annihilationBoostMultiplier,
  ].join(':');
}

/**
 * Drives the predictive Demo Player autopilot inside the R3F frame loop
 *
 * Plans optimal annihilation releases whenever the Spaceship is orbiting an active planet,
 * triggers `annihilateNextPlanet()` at the exact planned delay, shares the live plan on
 * `systemRef.current.demoPlan` for the 3D overlay, and schedules auto-advance / auto-restart
 * timers when enabled.
 * @param props - spaceship refs, system ref, and current reset counter
 */
export function useDemoPlayer({
  positionRef,
  velocityRef,
  orbitAngleRef,
  orbitDirectionRef,
  capturedSpeedRef,
  currentOrbitRadiusRef,
  entrySpeedRef,
  entryRadiusRef,
  systemRef,
  resetCounter,
}: UseDemoPlayerProps): void {
  const demoPlayerEnabled = useGameStore((state) => state.settings.demoPlayer.enabled);
  const autoAdvanceEnabled = useGameStore((state) => state.settings.demoPlayer.autoAdvance);
  const levelFinished = useGameStore((state) => state.levelFinished);
  const gameOver = useGameStore((state) => state.gameOver);
  const startNextLevel = useGameStore((state) => state.startNextLevel);
  const resetGame = useGameStore((state) => state.resetGame);

  const planRef = useRef(createEmptyDemoPlayerPlan());
  const refineScratchPlanRef = useRef(createEmptyDemoPlayerPlan());
  const lastSignatureRef = useRef('');
  const lastResetCounterRef = useRef(resetCounter);
  const measuredPhysicsStepRef = useRef(DEMO_PLAYER_FINE_SIM_STEP);
  const releaseAtTickRef = useRef(Infinity);
  const maxFlightDriftRef = useRef(0);
  const awaitingOutcomeRef = useRef(false);
  const lateReplanCountRef = useRef(0);
  const workerRef = useRef<Worker | null>(null);
  const nextRequestIdRef = useRef(1);
  const pendingRequestRef = useRef<PendingWorkerRequest | null>(null);

  // spawn a dedicated module worker when Demo Player is active (falls back to sync when unavailable)
  useEffect(() => {
    if (!demoPlayerEnabled || typeof Worker === 'undefined') {
      workerRef.current = null;
      pendingRequestRef.current = null;
      return undefined;
    }

    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('../physics/demo-player.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      workerRef.current = null;
      return undefined;
    }

    worker.onmessage = (event: MessageEvent<DemoWorkerPlanResponse>) => {
      const response = event.data;
      const pending = pendingRequestRef.current;
      if (!pending || pending.requestId !== response.requestId) {
        return;
      }
      pendingRequestRef.current = null;

      if (response.resetCounter !== lastResetCounterRef.current) {
        return;
      }

      const currentStoreState = useGameStore.getState();
      if (
        !currentStoreState.settings.demoPlayer.enabled ||
        currentStoreState.orbitingPlanetIndex !== response.sourcePlanetIndex
      ) {
        return;
      }

      const plan = planRef.current;
      const debugLog = currentStoreState.isDebug ? systemRef.current?.demoDebugLog : undefined;

      if (response.isRefine) {
        // never downgrade a valid or portal-completing chain, but allow live updates on incomplete chains
        const shouldAdoptRefined =
          (response.targetType !== 'fallback' || plan.targetType === 'fallback') &&
          (!plan.chainReachesPortal || response.chainReachesPortal) &&
          (response.chainDepth >= plan.chainDepth || !plan.chainReachesPortal);
        if (shouldAdoptRefined) {
          applyDemoWorkerPlanResponse(response, plan);
          plan.elapsedPhysicsTime = pending.elapsedWhileComputing;
          releaseAtTickRef.current = response.holdRelease
            ? Infinity
            : pending.snapshotTick + response.releaseTickOffset + 1;
        }
        plan.hasRefined = true;
        if (debugLog) {
          pushDemoDebugEntry(debugLog, {
            timestampMs: Math.round(performance.now()),
            type: 'refine',
            level: currentStoreState.level,
            sourcePlanetIndex: response.sourcePlanetIndex,
            details: {
              adopted: shouldAdoptRefined,
              refinedTargetType: response.targetType,
              refinedTargetPlanetIndex: response.targetPlanetIndex,
              chainReachesPortal: response.chainReachesPortal,
              chainDepth: response.chainDepth,
              styleTag: response.styleTag,
              refinedReleaseDelay: Number.isFinite(response.releaseDelay)
                ? Number(response.releaseDelay.toFixed(4))
                : 'hold',
              elapsedWhileComputing: Number(pending.elapsedWhileComputing.toFixed(4)),
              diagnostics: response.lastDiagnostics,
            },
          });
        }
        return;
      }

      // a short-delay plan can arrive after its release tick already passed, which would release late
      // from a stale state, so discard it and let the next frame request a fresh plan instead
      const plannedReleaseTick = pending.snapshotTick + response.releaseTickOffset + 1;
      const currentPhysicsTick = systemRef.current?.physicsTick ?? 0;
      const arrivedLate =
        !response.holdRelease &&
        response.targetType !== 'fallback' &&
        plannedReleaseTick <= currentPhysicsTick;
      if (arrivedLate && lateReplanCountRef.current < DEMO_PLAYER_MAX_LATE_REPLANS) {
        lateReplanCountRef.current++;
        plan.active = false;
        plan.trajectoryPointCount = 0;
        releaseAtTickRef.current = Infinity;
        return;
      }
      lateReplanCountRef.current = 0;

      applyDemoWorkerPlanResponse(response, plan);
      plan.elapsedPhysicsTime = pending.elapsedWhileComputing;
      releaseAtTickRef.current = response.holdRelease
        ? Infinity
        : pending.snapshotTick + response.releaseTickOffset + 1;
      if (debugLog && pending.debugContext) {
        pushDemoDebugEntry(debugLog, {
          timestampMs: Math.round(performance.now()),
          type: 'plan',
          level: pending.debugContext.level,
          sourcePlanetIndex: response.sourcePlanetIndex,
          details: {
            resetCounter: pending.debugContext.resetCounter,
            targetType: plan.targetType,
            targetPlanetIndex: plan.targetPlanetIndex,
            skippedPlanetCount: plan.skippedPlanetCount,
            usedCometSlingshot: plan.usedCometSlingshot,
            chainReachesPortal: plan.chainReachesPortal,
            chainDepth: plan.chainDepth,
            styleTag: plan.styleTag,
            holdRelease: plan.holdRelease,
            releaseDelay: Number.isFinite(plan.releaseDelay)
              ? Number(plan.releaseDelay.toFixed(4))
              : 'hold',
            elapsedWhileComputing: Number(pending.elapsedWhileComputing.toFixed(4)),
            framePhysicsStep: pending.debugContext.framePhysicsStep,
            measuredPhysicsStep: pending.debugContext.measuredPhysicsStep,
            difficultyPreset: pending.debugContext.difficultyPreset,
            difficultyParams: pending.debugContext.difficultyParams,
            demoSettings: pending.debugContext.demoSettings,
            sunRadius: pending.debugContext.sunRadius,
            sunMass: pending.debugContext.sunMass,
            portalPosition: pending.debugContext.portalPosition,
            visiblePlanets: pending.debugContext.visiblePlanets,
            isPortalVisible: pending.debugContext.isPortalVisible,
            spaceshipStart: pending.debugContext.spaceshipStart,
            diagnostics: plan.lastDiagnostics,
            bodies: pending.debugContext.bodies,
          },
        });
      }
    };

    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
      pendingRequestRef.current = null;
    };
  }, [demoPlayerEnabled, systemRef]);

  // clear any stale plan whenever resetCounter changes or demo player is turned off
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally reset plan when demo player toggles
  useEffect(() => {
    planRef.current.active = false;
    planRef.current.hasReleased = false;
    planRef.current.hasRefined = false;
    planRef.current.holdRelease = false;
    planRef.current.sourcePlanetIndex = -1;
    planRef.current.trajectoryPointCount = 0;
    lastSignatureRef.current = '';
    lastResetCounterRef.current = resetCounter;
    releaseAtTickRef.current = Infinity;
    maxFlightDriftRef.current = 0;
    awaitingOutcomeRef.current = false;
    lateReplanCountRef.current = 0;
    pendingRequestRef.current = null;
    if (systemRef.current) {
      systemRef.current.demoPlan = planRef.current;
    }
  }, [resetCounter, demoPlayerEnabled, systemRef]);

  // automatically advance to the next level or restart after game over when enabled
  useEffect(() => {
    if (!demoPlayerEnabled || !autoAdvanceEnabled) {
      return;
    }

    if (levelFinished) {
      const advanceTimer = window.setTimeout(() => {
        const currentState = useGameStore.getState();
        if (
          currentState.settings.demoPlayer.enabled &&
          currentState.settings.demoPlayer.autoAdvance &&
          currentState.levelFinished
        ) {
          startNextLevel();
        }
      }, DEMO_PLAYER_AUTO_ADVANCE_DELAY_MS);
      return () => {
        window.clearTimeout(advanceTimer);
      };
    }

    if (gameOver) {
      const restartTimer = window.setTimeout(() => {
        const currentState = useGameStore.getState();
        if (
          currentState.settings.demoPlayer.enabled &&
          currentState.settings.demoPlayer.autoAdvance &&
          currentState.gameOver
        ) {
          resetGame(false);
        }
      }, DEMO_PLAYER_AUTO_RESTART_DELAY_MS);
      return () => {
        window.clearTimeout(restartTimer);
      };
    }

    return undefined;
  }, [demoPlayerEnabled, autoAdvanceEnabled, levelFinished, gameOver, startNextLevel, resetGame]);

  // exact integer-tick release trigger invoked by useSolarSystemSimulation before each fixed tick
  const handleBeforePhysicsTick = useCallback(
    (nextTick: number) => {
      const storeState = useGameStore.getState();
      if (!storeState.settings.demoPlayer.enabled || storeState.isStarting) {
        return;
      }
      const plan = planRef.current;
      if (
        !plan.active ||
        plan.hasReleased ||
        plan.holdRelease ||
        storeState.orbitingPlanetIndex !== plan.sourcePlanetIndex ||
        nextTick < releaseAtTickRef.current
      ) {
        return;
      }

      const debugLog = storeState.isDebug ? systemRef.current?.demoDebugLog : undefined;
      if (debugLog) {
        const positionError = Math.hypot(
          positionRef.current.x - plan.releasePositionX,
          positionRef.current.y - plan.releasePositionY,
        );
        const headingErrorDeg = computeSignedAngleDeltaDegrees(
          plan.releaseVelocityX,
          plan.releaseVelocityY,
          velocityRef.current.x,
          velocityRef.current.y,
        );
        const plannedSpeed = Math.hypot(plan.releaseVelocityX, plan.releaseVelocityY);
        const actualSpeed = Math.hypot(velocityRef.current.x, velocityRef.current.y);
        debugLog.lastReleasePositionError = Number(positionError.toFixed(2));
        debugLog.lastReleaseHeadingErrorDeg = Number(headingErrorDeg.toFixed(2));
        maxFlightDriftRef.current = 0;
        awaitingOutcomeRef.current = true;
        pushDemoDebugEntry(debugLog, {
          timestampMs: Math.round(performance.now()),
          type: 'release',
          level: storeState.level,
          sourcePlanetIndex: plan.sourcePlanetIndex,
          details: {
            targetType: plan.targetType,
            targetPlanetIndex: plan.targetPlanetIndex,
            plannedDelay: Number(plan.releaseDelay.toFixed(4)),
            actualElapsed: Number(plan.elapsedPhysicsTime.toFixed(4)),
            delayDelta: 0,
            releaseTick: nextTick,
            positionError: Number(positionError.toFixed(2)),
            headingErrorDeg: Number(headingErrorDeg.toFixed(2)),
            speedError: Number((actualSpeed - plannedSpeed).toFixed(2)),
            plannedPosition: {
              x: Number(plan.releasePositionX.toFixed(2)),
              y: Number(plan.releasePositionY.toFixed(2)),
            },
            actualPosition: {
              x: Number(positionRef.current.x.toFixed(2)),
              y: Number(positionRef.current.y.toFixed(2)),
            },
          },
        });
      }
      plan.hasReleased = true;
      releaseAtTickRef.current = Infinity;
      storeState.annihilateNextPlanet();
    },
    [positionRef, systemRef, velocityRef],
  );

  // register exact integer-tick release trigger on systemRef with ownership-checked cleanup
  useEffect(() => {
    const systemData = systemRef.current;
    if (!systemData) {
      return undefined;
    }
    systemData.onBeforePhysicsTick = handleBeforePhysicsTick;
    return () => {
      if (systemData.onBeforePhysicsTick === handleBeforePhysicsTick) {
        systemData.onBeforePhysicsTick = null;
      }
      if (systemRef.current?.onBeforePhysicsTick === handleBeforePhysicsTick) {
        systemRef.current.onBeforePhysicsTick = null;
      }
    };
  }, [handleBeforePhysicsTick, systemRef]);

  useFrame((frameState, delta) => {
    if (!systemRef.current || systemRef.current.counter !== resetCounter) {
      return;
    }

    const plan = planRef.current;
    if (systemRef.current.demoPlan !== plan) {
      systemRef.current.demoPlan = plan;
    }
    // re-attach lockstep release trigger if systemRef.current was replaced after mount
    if (systemRef.current.onBeforePhysicsTick !== handleBeforePhysicsTick) {
      systemRef.current.onBeforePhysicsTick = handleBeforePhysicsTick;
    }

    const storeState = useGameStore.getState();
    const demoSettings = storeState.settings.demoPlayer;
    const isDebugMode = storeState.isDebug;

    if (isDebugMode && !systemRef.current.demoDebugLog) {
      systemRef.current.demoDebugLog = createDemoDebugLog();
    }
    const debugLog = isDebugMode ? systemRef.current.demoDebugLog : undefined;

    if (!demoSettings.enabled) {
      if (plan.active) {
        plan.active = false;
        plan.hasReleased = false;
        plan.trajectoryPointCount = 0;
      }
      awaitingOutcomeRef.current = false;
      return;
    }

    // record failure or victory outcomes for the most recent released Demo Player flight
    if (
      debugLog &&
      awaitingOutcomeRef.current &&
      (storeState.isFinishing ||
        storeState.levelFinished ||
        storeState.isDying ||
        storeState.gameOver)
    ) {
      const outcomeKind =
        storeState.isFinishing || storeState.levelFinished
          ? 'portal_reached'
          : `failed:${storeState.gameOverReason || 'unknown'}`;
      const outcomeText = `${outcomeKind} (drift=${maxFlightDriftRef.current.toFixed(1)}u)`;
      debugLog.lastOutcomeText = outcomeText;
      pushDemoDebugEntry(debugLog, {
        timestampMs: Math.round(performance.now()),
        type: 'outcome',
        level: storeState.level,
        sourcePlanetIndex: plan.sourcePlanetIndex,
        details: {
          outcome: outcomeKind,
          plannedTargetType: plan.targetType,
          plannedTargetPlanetIndex: plan.targetPlanetIndex,
          maxFlightDrift: Number(maxFlightDriftRef.current.toFixed(2)),
          actualPositionX: Number(positionRef.current.x.toFixed(2)),
          actualPositionY: Number(positionRef.current.y.toFixed(2)),
        },
      });
      awaitingOutcomeRef.current = false;
    }

    // allow planning during isStarting so Hard mode does not miss the first sector of planet 1
    if (
      !storeState.gameStarted ||
      storeState.isLoadingLevel ||
      storeState.isFinishing ||
      storeState.isDying ||
      storeState.levelFinished ||
      storeState.gameOver ||
      storeState.settingsMenuOpen ||
      storeState.privacyMenuOpen ||
      storeState.creditsMenuOpen
    ) {
      return;
    }

    const {
      orbitingPlanetIndex,
      totalPlanets,
      annihilatedPlanets,
      sunRadius: storeSunRadius,
      sunMass,
      sunGrowthRate,
      level,
    } = storeState;
    const sunRadius = systemRef.current?.highFrequencyTelemetry?.sunRadius ?? storeSunRadius;

    // drop any unreleased plan whose source planet was annihilated externally (e.g. by a Comet), because
    // a pending hold or delayed release can never fire and would otherwise stay stale until the next capture
    // (planets annihilated by capturing the next planet while a hold slingshot is coasting are legitimate)
    if (
      plan.active &&
      !plan.hasReleased &&
      plan.sourcePlanetIndex >= 1 &&
      orbitingPlanetIndex === plan.sourcePlanetIndex &&
      annihilatedPlanets.has(plan.sourcePlanetIndex)
    ) {
      if (debugLog) {
        pushDemoDebugEntry(debugLog, {
          timestampMs: Math.round(performance.now()),
          type: 'cancel',
          level,
          sourcePlanetIndex: plan.sourcePlanetIndex,
          details: {
            reason: 'source_planet_annihilated_externally',
            wasHoldRelease: plan.holdRelease,
            plannedTargetType: plan.targetType,
            plannedTargetPlanetIndex: plan.targetPlanetIndex,
          },
        });
      }
      plan.active = false;
      plan.holdRelease = false;
      plan.trajectoryPointCount = 0;
      releaseAtTickRef.current = Infinity;
      // discard any in-flight worker response computed for the vanished planet
      if (pendingRequestRef.current?.sourcePlanetIndex === plan.sourcePlanetIndex) {
        pendingRequestRef.current = null;
      }
      return;
    }

    // while in free flight keep any post-release trajectory visible and track path deviation in #debug
    if (
      orbitingPlanetIndex === null ||
      orbitingPlanetIndex < 1 ||
      orbitingPlanetIndex > totalPlanets
    ) {
      if (debugLog && awaitingOutcomeRef.current && plan.trajectoryPointCount >= 2) {
        const deviation = computeTrajectoryPointDeviation(
          positionRef.current.x,
          positionRef.current.y,
          plan.trajectoryPoints,
          plan.trajectoryPointCount,
        );
        if (deviation > maxFlightDriftRef.current) {
          maxFlightDriftRef.current = deviation;
        }
      }
      return;
    }

    // record planet-capture outcome when arriving from a released flight
    if (debugLog && awaitingOutcomeRef.current && orbitingPlanetIndex !== plan.sourcePlanetIndex) {
      const outcomeKind = `captured_p${orbitingPlanetIndex}`;
      debugLog.lastOutcomeText = `${outcomeKind} (drift=${maxFlightDriftRef.current.toFixed(1)}u)`;
      pushDemoDebugEntry(debugLog, {
        timestampMs: Math.round(performance.now()),
        type: 'outcome',
        level,
        sourcePlanetIndex: plan.sourcePlanetIndex,
        details: {
          outcome: outcomeKind,
          plannedTargetType: plan.targetType,
          plannedTargetPlanetIndex: plan.targetPlanetIndex,
          matchedPlan:
            plan.targetType === 'planet' && plan.targetPlanetIndex === orbitingPlanetIndex,
          maxFlightDrift: Number(maxFlightDriftRef.current.toFixed(2)),
          actualPositionX: Number(positionRef.current.x.toFixed(2)),
          actualPositionY: Number(positionRef.current.y.toFixed(2)),
        },
      });
      awaitingOutcomeRef.current = false;
    }

    const currentSignature = getDemoSettingsSignature(
      demoSettings.skipStrategy,
      demoSettings.flightStyle,
      demoSettings.avoidFullOrbits,
      demoSettings.useComets,
      storeState.settings.difficultyPreset,
      storeState.settings.difficultyParams,
    );

    const needsNewPlan =
      !plan.active ||
      plan.hasReleased ||
      plan.sourcePlanetIndex !== orbitingPlanetIndex ||
      lastSignatureRef.current !== currentSignature ||
      lastResetCounterRef.current !== resetCounter;

    const clampedDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
    const framePhysicsStep = clampedDelta * SPACESHIP_SPEED_MULTIPLIER;
    const isFixedTimestep = Boolean(systemRef.current.isFixedTimestepDriven);
    const activeFineSimulationStep = isFixedTimestep
      ? SOLAR_SYSTEM_FIXED_PHYSICS_STEP
      : measuredPhysicsStepRef.current;
    // exponentially smooth steady-state frame steps only in variable-step fallback mode
    if (!isFixedTimestep && framePhysicsStep <= 0.0025) {
      const smoothedStep = measuredPhysicsStepRef.current * 0.85 + framePhysicsStep * 0.15;
      measuredPhysicsStepRef.current = Math.max(
        DEMO_PLAYER_FINE_SIM_STEP_MIN,
        Math.min(DEMO_PLAYER_FINE_SIM_STEP_MAX, smoothedStep),
      );
    }

    if (pendingRequestRef.current) {
      pendingRequestRef.current.elapsedWhileComputing += framePhysicsStep;
    }

    // project active planets and the target portal to restrict skips to visible on-screen targets
    let visiblePlanetIndices: Set<number> | undefined;
    let isPortalVisible: boolean | undefined;
    const activeCamera = frameState?.camera;
    if (activeCamera && typeof activeCamera.updateMatrixWorld === 'function') {
      activeCamera.updateMatrixWorld();
      _visiblePlanetIndices.clear();
      const bodies = systemRef.current.planets;
      const planetLimit = Math.min(totalPlanets, bodies.length - 1);
      for (let planetIndex = 1; planetIndex <= planetLimit; planetIndex++) {
        if (annihilatedPlanets.has(planetIndex)) {
          continue;
        }
        if (isWorldPositionInViewport(bodies[planetIndex].position, activeCamera)) {
          _visiblePlanetIndices.add(planetIndex);
        }
      }
      visiblePlanetIndices = _visiblePlanetIndices;
      isPortalVisible = isWorldPositionInViewport(systemRef.current.portalPosition, activeCamera);
    }

    let stepDeltaTime = 0;
    const worker = workerRef.current;
    if (needsNewPlan) {
      lastSignatureRef.current = currentSignature;
      lastResetCounterRef.current = resetCounter;

      if (worker) {
        const alreadyRequestingSame =
          pendingRequestRef.current &&
          !pendingRequestRef.current.isRefine &&
          pendingRequestRef.current.resetCounter === resetCounter &&
          pendingRequestRef.current.sourcePlanetIndex === orbitingPlanetIndex;
        if (!alreadyRequestingSame) {
          const requestId = nextRequestIdRef.current++;
          pendingRequestRef.current = {
            requestId,
            isRefine: false,
            resetCounter,
            sourcePlanetIndex: orbitingPlanetIndex,
            snapshotTick: systemRef.current.physicsTick ?? 0,
            elapsedWhileComputing: 0,
            debugContext: debugLog
              ? {
                  level,
                  resetCounter,
                  framePhysicsStep: Number(framePhysicsStep.toFixed(5)),
                  measuredPhysicsStep: Number(activeFineSimulationStep.toFixed(5)),
                  difficultyPreset: storeState.settings.difficultyPreset,
                  difficultyParams: storeState.settings.difficultyParams,
                  demoSettings: { ...demoSettings },
                  sunRadius: Number(sunRadius.toFixed(2)),
                  sunMass: Number(sunMass.toFixed(1)),
                  portalPosition: {
                    x: Number(systemRef.current.portalPosition.x.toFixed(2)),
                    y: Number(systemRef.current.portalPosition.y.toFixed(2)),
                  },
                  visiblePlanets: visiblePlanetIndices ? Array.from(visiblePlanetIndices) : null,
                  isPortalVisible: isPortalVisible ?? null,
                  spaceshipStart: {
                    positionX: Number(positionRef.current.x.toFixed(2)),
                    positionY: Number(positionRef.current.y.toFixed(2)),
                    velocityX: Number(velocityRef.current.x.toFixed(2)),
                    velocityY: Number(velocityRef.current.y.toFixed(2)),
                    orbitRadius: currentOrbitRadiusRef.current,
                    entrySpeed: entrySpeedRef.current,
                    entryRadius: entryRadiusRef.current,
                  },
                  bodies: snapshotSolarSystemBodies(systemRef.current, annihilatedPlanets),
                }
              : undefined,
          };
          worker.postMessage({
            requestId,
            isRefine: false,
            resetCounter,
            sourcePlanetIndex: orbitingPlanetIndex,
            totalPlanets,
            level,
            spaceshipPositionX: positionRef.current.x,
            spaceshipPositionY: positionRef.current.y,
            spaceshipPositionZ: positionRef.current.z,
            spaceshipVelocityX: velocityRef.current.x,
            spaceshipVelocityY: velocityRef.current.y,
            spaceshipVelocityZ: velocityRef.current.z,
            orbitAngle: orbitAngleRef.current,
            orbitDirection: orbitDirectionRef.current,
            capturedSpeed: capturedSpeedRef.current,
            currentOrbitRadius: currentOrbitRadiusRef.current,
            entrySpeed: entrySpeedRef.current,
            entryRadius: entryRadiusRef.current,
            planets: serializeCelestialBodies(systemRef.current.planets),
            annihilatedPlanets: Array.from(annihilatedPlanets),
            sunRadius,
            sunMass,
            sunGrowthRate,
            fineSimulationStep: activeFineSimulationStep,
            minReleaseDelay: DEMO_PLAYER_WORKER_MIN_RELEASE_DELAY,
            visiblePlanetIndices: visiblePlanetIndices
              ? Array.from(visiblePlanetIndices)
              : undefined,
            isPortalVisible,
            collectDiagnostics: isDebugMode,
            difficulty: storeState.settings.difficultyParams,
            demoSettings: { ...demoSettings },
          });
        }
        return;
      }

      const planSnapshotTick = systemRef.current.physicsTick ?? 0;
      planDemoPlayerRelease({
        spaceshipPosition: positionRef.current,
        spaceshipVelocity: velocityRef.current,
        orbitAngle: orbitAngleRef.current,
        orbitDirection: orbitDirectionRef.current,
        capturedSpeed: capturedSpeedRef.current,
        currentOrbitRadius: currentOrbitRadiusRef.current,
        entrySpeed: entrySpeedRef.current,
        entryRadius: entryRadiusRef.current,
        sourcePlanetIndex: orbitingPlanetIndex,
        totalPlanets,
        planets: systemRef.current.planets,
        annihilatedPlanets,
        sunRadius,
        sunMass,
        sunGrowthRate,
        fineSimulationStep: activeFineSimulationStep,
        visiblePlanetIndices,
        isPortalVisible,
        collectDiagnostics: isDebugMode,
        level,
        difficulty: storeState.settings.difficultyParams,
        demoSettings,
        outPlan: plan,
      });
      releaseAtTickRef.current = plan.holdRelease
        ? Infinity
        : planSnapshotTick + plan.releaseTickOffset + 1;
      if (debugLog) {
        pushDemoDebugEntry(debugLog, {
          timestampMs: Math.round(performance.now()),
          type: 'plan',
          level,
          sourcePlanetIndex: orbitingPlanetIndex,
          details: {
            resetCounter,
            targetType: plan.targetType,
            targetPlanetIndex: plan.targetPlanetIndex,
            skippedPlanetCount: plan.skippedPlanetCount,
            usedCometSlingshot: plan.usedCometSlingshot,
            chainReachesPortal: plan.chainReachesPortal,
            chainDepth: plan.chainDepth,
            styleTag: plan.styleTag,
            holdRelease: plan.holdRelease,
            releaseDelay: Number.isFinite(plan.releaseDelay)
              ? Number(plan.releaseDelay.toFixed(4))
              : 'hold',
            framePhysicsStep: Number(framePhysicsStep.toFixed(5)),
            measuredPhysicsStep: Number(activeFineSimulationStep.toFixed(5)),
            difficultyPreset: storeState.settings.difficultyPreset,
            difficultyParams: storeState.settings.difficultyParams,
            demoSettings: { ...demoSettings },
            sunRadius: Number(sunRadius.toFixed(2)),
            sunMass: Number(sunMass.toFixed(1)),
            portalPosition: {
              x: Number(systemRef.current.portalPosition.x.toFixed(2)),
              y: Number(systemRef.current.portalPosition.y.toFixed(2)),
            },
            visiblePlanets: visiblePlanetIndices ? Array.from(visiblePlanetIndices) : null,
            isPortalVisible: isPortalVisible ?? null,
            spaceshipStart: {
              positionX: Number(positionRef.current.x.toFixed(2)),
              positionY: Number(positionRef.current.y.toFixed(2)),
              velocityX: Number(velocityRef.current.x.toFixed(2)),
              velocityY: Number(velocityRef.current.y.toFixed(2)),
              orbitRadius: currentOrbitRadiusRef.current,
              entrySpeed: entrySpeedRef.current,
              entryRadius: entryRadiusRef.current,
            },
            diagnostics: plan.lastDiagnostics,
            bodies: snapshotSolarSystemBodies(systemRef.current, annihilatedPlanets),
          },
        });
      }
    } else {
      stepDeltaTime = framePhysicsStep;
      plan.elapsedPhysicsTime += stepDeltaTime;

      // skip drift refine under fixed-timestep lockstep because ticks are bit-exact
      const remainingTime = plan.releaseDelay - plan.elapsedPhysicsTime;
      if (
        !isFixedTimestep &&
        !storeState.isStarting &&
        !plan.hasRefined &&
        !plan.holdRelease &&
        Number.isFinite(plan.releaseDelay) &&
        plan.releaseDelay > DEMO_PLAYER_PRERELEASE_REFINE_WINDOW &&
        remainingTime <= DEMO_PLAYER_PRERELEASE_REFINE_WINDOW
      ) {
        if (worker) {
          if (!pendingRequestRef.current) {
            const requestId = nextRequestIdRef.current++;
            pendingRequestRef.current = {
              requestId,
              isRefine: true,
              resetCounter,
              sourcePlanetIndex: orbitingPlanetIndex,
              snapshotTick: systemRef.current.physicsTick ?? 0,
              elapsedWhileComputing: 0,
            };
            worker.postMessage({
              requestId,
              isRefine: true,
              resetCounter,
              sourcePlanetIndex: orbitingPlanetIndex,
              totalPlanets,
              level,
              spaceshipPositionX: positionRef.current.x,
              spaceshipPositionY: positionRef.current.y,
              spaceshipPositionZ: positionRef.current.z,
              spaceshipVelocityX: velocityRef.current.x,
              spaceshipVelocityY: velocityRef.current.y,
              spaceshipVelocityZ: velocityRef.current.z,
              orbitAngle: orbitAngleRef.current,
              orbitDirection: orbitDirectionRef.current,
              capturedSpeed: capturedSpeedRef.current,
              currentOrbitRadius: currentOrbitRadiusRef.current,
              entrySpeed: entrySpeedRef.current,
              entryRadius: entryRadiusRef.current,
              planets: serializeCelestialBodies(systemRef.current.planets),
              annihilatedPlanets: Array.from(annihilatedPlanets),
              sunRadius,
              sunMass,
              sunGrowthRate,
              fineSimulationStep: measuredPhysicsStepRef.current,
              maxLookaheadTime: DEMO_PLAYER_PRERELEASE_REFINE_WINDOW * 2.2,
              visiblePlanetIndices: visiblePlanetIndices
                ? Array.from(visiblePlanetIndices)
                : undefined,
              isPortalVisible,
              collectDiagnostics: isDebugMode,
              difficulty: storeState.settings.difficultyParams,
              demoSettings: { ...demoSettings },
            });
          }
        } else {
          const refinedPlan = planDemoPlayerRelease({
            spaceshipPosition: positionRef.current,
            spaceshipVelocity: velocityRef.current,
            orbitAngle: orbitAngleRef.current,
            orbitDirection: orbitDirectionRef.current,
            capturedSpeed: capturedSpeedRef.current,
            currentOrbitRadius: currentOrbitRadiusRef.current,
            entrySpeed: entrySpeedRef.current,
            entryRadius: entryRadiusRef.current,
            sourcePlanetIndex: orbitingPlanetIndex,
            totalPlanets,
            planets: systemRef.current.planets,
            annihilatedPlanets,
            sunRadius,
            sunMass,
            sunGrowthRate,
            fineSimulationStep: measuredPhysicsStepRef.current,
            maxLookaheadTime: DEMO_PLAYER_PRERELEASE_REFINE_WINDOW * 2.2,
            visiblePlanetIndices,
            isPortalVisible,
            collectDiagnostics: isDebugMode,
            level,
            difficulty: storeState.settings.difficultyParams,
            demoSettings,
            outPlan: refineScratchPlanRef.current,
          });
          // never downgrade a valid or portal-completing chain, but allow live updates on incomplete chains
          const shouldAdoptRefined =
            (refinedPlan.targetType !== 'fallback' || plan.targetType === 'fallback') &&
            (!plan.chainReachesPortal || refinedPlan.chainReachesPortal) &&
            (refinedPlan.chainDepth >= plan.chainDepth || !plan.chainReachesPortal);
          if (shouldAdoptRefined) {
            plan.releaseDelay = refinedPlan.releaseDelay;
            plan.elapsedPhysicsTime = 0;
            plan.targetType = refinedPlan.targetType;
            plan.targetPlanetIndex = refinedPlan.targetPlanetIndex;
            plan.skippedPlanetCount = refinedPlan.skippedPlanetCount;
            plan.usedCometSlingshot = refinedPlan.usedCometSlingshot;
            plan.chainReachesPortal = refinedPlan.chainReachesPortal;
            plan.chainDepth = refinedPlan.chainDepth;
            plan.styleTag = refinedPlan.styleTag;
            plan.releasePositionX = refinedPlan.releasePositionX;
            plan.releasePositionY = refinedPlan.releasePositionY;
            plan.releaseVelocityX = refinedPlan.releaseVelocityX;
            plan.releaseVelocityY = refinedPlan.releaseVelocityY;
            plan.targetPositionX = refinedPlan.targetPositionX;
            plan.targetPositionY = refinedPlan.targetPositionY;
            plan.trajectoryPoints.set(
              refinedPlan.trajectoryPoints.subarray(0, refinedPlan.trajectoryPointCount * 3),
            );
            plan.trajectoryPointCount = refinedPlan.trajectoryPointCount;
            stepDeltaTime = 0;
          }
          if (debugLog) {
            pushDemoDebugEntry(debugLog, {
              timestampMs: Math.round(performance.now()),
              type: 'refine',
              level,
              sourcePlanetIndex: orbitingPlanetIndex,
              details: {
                adopted: shouldAdoptRefined,
                refinedTargetType: refinedPlan.targetType,
                refinedTargetPlanetIndex: refinedPlan.targetPlanetIndex,
                chainReachesPortal: refinedPlan.chainReachesPortal,
                chainDepth: refinedPlan.chainDepth,
                styleTag: refinedPlan.styleTag,
                refinedReleaseDelay: Number(refinedPlan.releaseDelay.toFixed(4)),
                diagnostics: refinedPlan.lastDiagnostics,
              },
            });
          }
          plan.hasRefined = true;
        }
      }
    }

    // fallback release check for standalone variable-step mode (lockstep fires via onBeforePhysicsTick)
    if (
      !isFixedTimestep &&
      !storeState.isStarting &&
      plan.active &&
      !plan.hasReleased &&
      !plan.holdRelease &&
      plan.elapsedPhysicsTime + stepDeltaTime * 0.5 >= plan.releaseDelay
    ) {
      if (debugLog) {
        const positionError = Math.hypot(
          positionRef.current.x - plan.releasePositionX,
          positionRef.current.y - plan.releasePositionY,
        );
        const headingErrorDeg = computeSignedAngleDeltaDegrees(
          plan.releaseVelocityX,
          plan.releaseVelocityY,
          velocityRef.current.x,
          velocityRef.current.y,
        );
        const plannedSpeed = Math.hypot(plan.releaseVelocityX, plan.releaseVelocityY);
        const actualSpeed = Math.hypot(velocityRef.current.x, velocityRef.current.y);
        debugLog.lastReleasePositionError = Number(positionError.toFixed(2));
        debugLog.lastReleaseHeadingErrorDeg = Number(headingErrorDeg.toFixed(2));
        maxFlightDriftRef.current = 0;
        awaitingOutcomeRef.current = true;
        pushDemoDebugEntry(debugLog, {
          timestampMs: Math.round(performance.now()),
          type: 'release',
          level,
          sourcePlanetIndex: plan.sourcePlanetIndex,
          details: {
            targetType: plan.targetType,
            targetPlanetIndex: plan.targetPlanetIndex,
            plannedDelay: Number(plan.releaseDelay.toFixed(4)),
            actualElapsed: Number(plan.elapsedPhysicsTime.toFixed(4)),
            delayDelta: Number((plan.elapsedPhysicsTime - plan.releaseDelay).toFixed(4)),
            positionError: Number(positionError.toFixed(2)),
            headingErrorDeg: Number(headingErrorDeg.toFixed(2)),
            speedError: Number((actualSpeed - plannedSpeed).toFixed(2)),
            plannedPosition: {
              x: Number(plan.releasePositionX.toFixed(2)),
              y: Number(plan.releasePositionY.toFixed(2)),
            },
            actualPosition: {
              x: Number(positionRef.current.x.toFixed(2)),
              y: Number(positionRef.current.y.toFixed(2)),
            },
          },
        });
      }
      plan.hasReleased = true;
      storeState.annihilateNextPlanet();
    }
  }, -3);
}
