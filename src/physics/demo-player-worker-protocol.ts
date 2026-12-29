/**
 * Serialization protocol between the main thread and the Demo Player Web Worker.
 * Made with the help of Gemini.
 */
import { Vector3 } from 'three';
import type { DifficultyParameters } from '../difficulty.config';
import type { CelestialBodyData } from '../entities/planet';
import type { DemoPlayerPlan, DemoPlayerPlanParams } from './demo-player';
import type { DemoPlayerSettings } from './demo-player.config';
import type { DemoPlanDiagnostics } from './demo-player-debug';

/**
 * Plain-object representation of a celestial body suitable for structured cloning
 */
export interface SerializedCelestialBody {
  id: string;
  positionX: number;
  positionY: number;
  positionZ: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
  mass: number;
  radius: number;
  atmosphereRadius: number;
  crashRadius: number;
  semiMajorAxis?: number;
  semiMinorAxis?: number;
  focusOffset?: number;
  orbitRotation?: number;
  orbitDirection?: 1 | -1;
  currentAngle?: number;
  isSun?: boolean;
  isPlanet?: boolean;
  isComet?: boolean;
  isInterstellar?: boolean;
  hyperbolicBound?: number;
  interstellarSpeed?: number;
  isDormant?: boolean;
  interstellarCooldownRemaining?: number;
  interstellarPassIndex?: number;
  interstellarSeed?: number;
  interstellarSystemRadius?: number;
  interstellarBoundaryRadius?: number;
  orbitVersion?: number;
}

/**
 * Message posted from the main thread to request a Demo Player plan calculation
 */
export interface DemoWorkerPlanRequest {
  requestId: number;
  isRefine: boolean;
  resetCounter: number;
  sourcePlanetIndex: number;
  totalPlanets: number;
  level: number;
  spaceshipPositionX: number;
  spaceshipPositionY: number;
  spaceshipPositionZ: number;
  spaceshipVelocityX: number;
  spaceshipVelocityY: number;
  spaceshipVelocityZ: number;
  orbitAngle: number | null;
  orbitDirection: number;
  capturedSpeed: number | null;
  currentOrbitRadius: number | null;
  entrySpeed: number | null;
  entryRadius: number | null;
  planets: SerializedCelestialBody[];
  annihilatedPlanets: number[];
  sunRadius: number;
  sunMass: number;
  sunGrowthRate: number;
  fineSimulationStep: number;
  maxLookaheadTime?: number;
  minReleaseDelay?: number;
  visiblePlanetIndices?: number[];
  isPortalVisible?: boolean;
  collectDiagnostics: boolean;
  difficulty: DifficultyParameters;
  demoSettings: DemoPlayerSettings;
}

/**
 * Message posted from the Web Worker back to the main thread with the computed plan
 */
export interface DemoWorkerPlanResponse {
  requestId: number;
  isRefine: boolean;
  resetCounter: number;
  sourcePlanetIndex: number;
  targetType: 'planet' | 'portal' | 'fallback';
  targetPlanetIndex: number | null;
  skippedPlanetCount: number;
  usedCometSlingshot: boolean;
  chainReachesPortal: boolean;
  chainDepth: number;
  styleTag: string;
  holdRelease: boolean;
  releaseDelay: number;
  releaseTickOffset: number;
  releasePositionX: number;
  releasePositionY: number;
  releaseVelocityX: number;
  releaseVelocityY: number;
  targetPositionX: number;
  targetPositionY: number;
  trajectoryPointCount: number;
  trajectoryBuffer: Float32Array;
  lastDiagnostics?: DemoPlanDiagnostics;
}

/**
 * Converts live celestial body objects into plain structured-cloneable snapshots
 * @param planets - live celestial body array
 */
export function serializeCelestialBodies(planets: CelestialBodyData[]): SerializedCelestialBody[] {
  const serialized: SerializedCelestialBody[] = [];
  for (let bodyIndex = 0; bodyIndex < planets.length; bodyIndex++) {
    const body = planets[bodyIndex];
    serialized.push({
      id: body.id,
      positionX: body.position.x,
      positionY: body.position.y,
      positionZ: body.position.z,
      velocityX: body.velocity.x,
      velocityY: body.velocity.y,
      velocityZ: body.velocity.z,
      mass: body.mass,
      radius: body.radius,
      atmosphereRadius: body.atmosphereRadius,
      crashRadius: body.crashRadius,
      semiMajorAxis: body.semiMajorAxis,
      semiMinorAxis: body.semiMinorAxis,
      focusOffset: body.focusOffset,
      orbitRotation: body.orbitRotation,
      orbitDirection: body.orbitDirection,
      currentAngle: body.currentAngle,
      isSun: body.isSun,
      isPlanet: body.isPlanet,
      isComet: body.isComet,
      isInterstellar: body.isInterstellar,
      hyperbolicBound: body.hyperbolicBound,
      interstellarSpeed: body.interstellarSpeed,
      isDormant: body.isDormant,
      interstellarCooldownRemaining: body.interstellarCooldownRemaining,
      interstellarPassIndex: body.interstellarPassIndex,
      interstellarSeed: body.interstellarSeed,
      interstellarSystemRadius: body.interstellarSystemRadius,
      interstellarBoundaryRadius: body.interstellarBoundaryRadius,
      orbitVersion: body.orbitVersion,
    });
  }
  return serialized;
}

/**
 * Reconstructs typed `DemoPlayerPlanParams` inside the Web Worker from a plain request
 * @param request - structured-cloned plan request
 */
export function deserializeDemoPlanRequest(request: DemoWorkerPlanRequest): DemoPlayerPlanParams {
  const planets: CelestialBodyData[] = request.planets.map((body) => ({
    id: body.id,
    position: new Vector3(body.positionX, body.positionY, body.positionZ),
    velocity: new Vector3(body.velocityX, body.velocityY, body.velocityZ),
    mass: body.mass,
    radius: body.radius,
    atmosphereRadius: body.atmosphereRadius,
    crashRadius: body.crashRadius,
    semiMajorAxis: body.semiMajorAxis,
    semiMinorAxis: body.semiMinorAxis,
    focusOffset: body.focusOffset,
    orbitRotation: body.orbitRotation,
    orbitDirection: body.orbitDirection,
    currentAngle: body.currentAngle,
    isSun: body.isSun,
    isPlanet: body.isPlanet,
    isComet: body.isComet,
    isInterstellar: body.isInterstellar,
    hyperbolicBound: body.hyperbolicBound,
    interstellarSpeed: body.interstellarSpeed,
    isDormant: body.isDormant,
    interstellarCooldownRemaining: body.interstellarCooldownRemaining,
    interstellarPassIndex: body.interstellarPassIndex,
    interstellarSeed: body.interstellarSeed,
    interstellarSystemRadius: body.interstellarSystemRadius,
    interstellarBoundaryRadius: body.interstellarBoundaryRadius,
    orbitVersion: body.orbitVersion,
  }));

  return {
    spaceshipPosition: new Vector3(
      request.spaceshipPositionX,
      request.spaceshipPositionY,
      request.spaceshipPositionZ,
    ),
    spaceshipVelocity: new Vector3(
      request.spaceshipVelocityX,
      request.spaceshipVelocityY,
      request.spaceshipVelocityZ,
    ),
    orbitAngle: request.orbitAngle,
    orbitDirection: request.orbitDirection,
    capturedSpeed: request.capturedSpeed,
    currentOrbitRadius: request.currentOrbitRadius,
    entrySpeed: request.entrySpeed,
    entryRadius: request.entryRadius,
    sourcePlanetIndex: request.sourcePlanetIndex,
    totalPlanets: request.totalPlanets,
    planets,
    annihilatedPlanets: new Set(request.annihilatedPlanets),
    sunRadius: request.sunRadius,
    sunMass: request.sunMass,
    sunGrowthRate: request.sunGrowthRate,
    fineSimulationStep: request.fineSimulationStep,
    maxLookaheadTime: request.maxLookaheadTime,
    minReleaseDelay: request.minReleaseDelay,
    visiblePlanetIndices: request.visiblePlanetIndices
      ? new Set(request.visiblePlanetIndices)
      : undefined,
    isPortalVisible: request.isPortalVisible,
    collectDiagnostics: request.collectDiagnostics,
    level: request.level,
    difficulty: request.difficulty,
    demoSettings: request.demoSettings,
  };
}

/**
 * Packages a computed `DemoPlayerPlan` into a transferable Web Worker response
 * @param request - originating worker request
 * @param plan - computed plan populated by planDemoPlayerRelease
 */
export function buildDemoWorkerPlanResponse(
  request: DemoWorkerPlanRequest,
  plan: DemoPlayerPlan,
): { response: DemoWorkerPlanResponse; transfer: Transferable[] } {
  const usedLength = plan.trajectoryPointCount * 3;
  const trajectoryBuffer = new Float32Array(usedLength);
  if (usedLength > 0) {
    trajectoryBuffer.set(plan.trajectoryPoints.subarray(0, usedLength));
  }

  const response: DemoWorkerPlanResponse = {
    requestId: request.requestId,
    isRefine: request.isRefine,
    resetCounter: request.resetCounter,
    sourcePlanetIndex: request.sourcePlanetIndex,
    targetType: plan.targetType,
    targetPlanetIndex: plan.targetPlanetIndex,
    skippedPlanetCount: plan.skippedPlanetCount,
    usedCometSlingshot: plan.usedCometSlingshot,
    chainReachesPortal: plan.chainReachesPortal,
    chainDepth: plan.chainDepth,
    styleTag: plan.styleTag,
    holdRelease: plan.holdRelease,
    releaseDelay: plan.releaseDelay,
    releaseTickOffset: plan.releaseTickOffset,
    releasePositionX: plan.releasePositionX,
    releasePositionY: plan.releasePositionY,
    releaseVelocityX: plan.releaseVelocityX,
    releaseVelocityY: plan.releaseVelocityY,
    targetPositionX: plan.targetPositionX,
    targetPositionY: plan.targetPositionY,
    trajectoryPointCount: plan.trajectoryPointCount,
    trajectoryBuffer,
    lastDiagnostics: plan.lastDiagnostics,
  };

  return {
    response,
    transfer: trajectoryBuffer.buffer.byteLength > 0 ? [trajectoryBuffer.buffer] : [],
  };
}

/**
 * Copies a Web Worker plan response into the live pre-allocated `DemoPlayerPlan` object
 * @param response - worker response received on the main thread
 * @param targetPlan - reusable plan object updated in place
 */
export function applyDemoWorkerPlanResponse(
  response: DemoWorkerPlanResponse,
  targetPlan: DemoPlayerPlan,
): void {
  targetPlan.active = true;
  targetPlan.hasReleased = false;
  targetPlan.hasRefined = response.isRefine;
  targetPlan.holdRelease = response.holdRelease;
  targetPlan.sourcePlanetIndex = response.sourcePlanetIndex;
  targetPlan.releaseDelay = response.releaseDelay;
  targetPlan.releaseTickOffset = response.releaseTickOffset;
  targetPlan.targetType = response.targetType;
  targetPlan.targetPlanetIndex = response.targetPlanetIndex;
  targetPlan.skippedPlanetCount = response.skippedPlanetCount;
  targetPlan.usedCometSlingshot = response.usedCometSlingshot;
  targetPlan.chainReachesPortal = response.chainReachesPortal;
  targetPlan.chainDepth = response.chainDepth;
  targetPlan.styleTag = response.styleTag;
  targetPlan.releasePositionX = response.releasePositionX;
  targetPlan.releasePositionY = response.releasePositionY;
  targetPlan.releaseVelocityX = response.releaseVelocityX;
  targetPlan.releaseVelocityY = response.releaseVelocityY;
  targetPlan.targetPositionX = response.targetPositionX;
  targetPlan.targetPositionY = response.targetPositionY;
  targetPlan.trajectoryPointCount = response.trajectoryPointCount;
  targetPlan.lastDiagnostics = response.lastDiagnostics;

  const usedLength = Math.min(response.trajectoryBuffer.length, targetPlan.trajectoryPoints.length);
  if (usedLength > 0) {
    targetPlan.trajectoryPoints.set(response.trajectoryBuffer.subarray(0, usedLength));
  }
}
