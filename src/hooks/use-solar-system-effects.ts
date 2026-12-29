import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useEffect, useRef } from 'react';
import {
  Color,
  Euler,
  InstancedBufferAttribute,
  type InstancedMesh,
  Matrix4,
  type Mesh,
  type PerspectiveCamera,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import { APP_SUN_POS } from '../app.config';
import { ANNIHILATION_DEBRIS_PHASE1_SPARK_INTERVAL } from '../entities/annihilation-debris.config';
import type { CelestialBodyData } from '../entities/planet';
import {
  PLANETS_ATMOSPHERE_GLOW_ANGLE,
  PLANETS_ATMOSPHERE_GLOW_INTENSITY,
  PLANETS_ATMOSPHERE_OVERSPEED_GLOW_MULTIPLIER,
  PLANETS_ATMOSPHERE_RELEASE_HINT_GLOW_MULTIPLIER,
  PLANETS_RING_BASE_OPACITY,
  PLANETS_RING_INNER_RADIUS_FACTOR,
  PLANETS_RING_OUTER_RADIUS_FACTOR,
} from '../entities/planet.config';
import {
  calculateAnnihilationConeParameters,
  calculateCollisionPhase1Duration,
  calculatePlanetAnnihilationDeform,
  calculateShockwaveExpansionDuration,
} from '../entities/shockwave';
import {
  SHOCKWAVE_ANNIHILATION_PHASE2_DURATION,
  SHOCKWAVE_ANNIHILATION_PHASE3_DURATION,
  SHOCKWAVE_CONE_EDGE_SOFTNESS,
  SHOCKWAVE_CONE_MIST_OPACITY,
} from '../entities/shockwave.config';
import type { SystemRefData } from '../entities/solar-system';
import {
  SOLAR_SYSTEM_CULLING_ADJACENT_PLANET_WINDOW,
  SOLAR_SYSTEM_CULLING_COMET_KEEP_DISTANCE,
  SOLAR_SYSTEM_CULLING_FRUSTUM_MARGIN,
  SOLAR_SYSTEM_CULLING_INTERVAL_SECONDS,
  SOLAR_SYSTEM_CULLING_MIN_SCREEN_PIXELS,
  SOLAR_SYSTEM_DT_MAX,
} from '../entities/solar-system.config';
import { SPACESHIP_SPEED_MULTIPLIER } from '../entities/spaceship.config';
import { useGameStore } from '../store';
import { useThemeColors } from './use-theme-colors';

/**
 * Pre-parsed Three.js color triple cached per celestial body on the render side
 */
interface ParsedBodyColors {
  /** pre-parsed body surface color */
  bodyColor: Color;
  /** pre-parsed planetary ring color */
  ringColor: Color;
  /** pre-parsed Atmosphere glow color */
  atmosphereColor: Color;
}

/** hoisted white fallback color reused when a body omits color strings */
const DEFAULT_WHITE_COLOR = new Color('#ffffff');

/**
 * Input parameters for determining whether a celestial body should remain visible
 */
export interface PlanetVisibilityParams {
  /** World-space position of the celestial body */
  planetPosition: Vector3;
  /** Outer visual radius including the Atmosphere buffer */
  outerRadius: number;
  /** World-space position of the active camera */
  cameraPosition: Vector3;
  /** Vertical field of view of the perspective camera in degrees */
  cameraFovDegrees: number;
  /** Height of the rendering viewport in CSS pixels */
  viewportHeight: number;
  /** Aspect ratio (width / height) of the rendering viewport */
  viewportAspect: number;
  /** Minimum projected diameter in CSS pixels required to stay visible */
  minScreenPixels: number;
  /** Multiplier applied to the viewport half-diagonal for frustum padding */
  frustumMargin: number;
  /** Forces visibility regardless of distance or screen size */
  alwaysKeep: boolean;
}

/**
 * Determines whether a planet or Comet should remain visible for the current camera view
 *
 * Uses a rotation-invariant frustum radius check so visibility behaves consistently
 * across Heliocentric, Axis Alignment, and Orbital Tracking camera modes.
 * @param params - Body bounds, camera frustum parameters, and always-keep flag
 */
export function isPlanetVisibleOnScreen(params: PlanetVisibilityParams): boolean {
  const {
    planetPosition,
    outerRadius,
    cameraPosition,
    cameraFovDegrees,
    viewportHeight,
    viewportAspect,
    minScreenPixels,
    frustumMargin,
    alwaysKeep,
  } = params;

  if (alwaysKeep) {
    return true;
  }

  const deltaX = planetPosition.x - cameraPosition.x;
  const deltaY = planetPosition.y - cameraPosition.y;
  const deltaZ = planetPosition.z - cameraPosition.z;
  const distanceSquared = deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ;

  // keep bodies whose bounding sphere overlaps the camera position
  if (distanceSquared <= outerRadius * outerRadius) {
    return true;
  }

  const distance = Math.sqrt(distanceSquared);
  const tanHalfFov = Math.tan(((cameraFovDegrees * Math.PI) / 180) * 0.5);
  const projectedPixels = (outerRadius * viewportHeight) / (distance * tanHalfFov);
  if (projectedPixels < minScreenPixels) {
    return false;
  }

  // rotation-invariant XY radius around the camera center covers any camera roll angle
  const viewDepth = Math.max(1, Math.abs(deltaZ));
  const halfViewDiagonal = viewDepth * tanHalfFov * Math.sqrt(viewportAspect * viewportAspect + 1);
  const maxVisibleRadialDistance = halfViewDiagonal * frustumMargin + outerRadius;
  const radialDistanceSquared = deltaX * deltaX + deltaY * deltaY;

  return radialDistanceSquared <= maxVisibleRadialDistance * maxVisibleRadialDistance;
}

/**
 * Pre-allocated per-instance GPU attribute buffers for the SolarSystem InstancedMesh pools
 */
export interface SolarSystemInstanceBuffers {
  /** Maximum capacity of planet instances */
  planetCount: number;
  /** Maximum capacity of Comet instances */
  cometCount: number;
  /** Maximum capacity of ring instances */
  ringCount: number;
  /** Maximum capacity of Atmosphere band instances */
  bandCount: number;
  /** Planet RGB instance color buffer */
  planetColors: Float32Array;
  /** Planet sun-influence heating buffer */
  planetSunInfluences: Float32Array;
  /** Planet Z rotation buffer for shader banding */
  planetRotations: Float32Array;
  /** Planet decoupled cel-light rotation buffer */
  planetLightRotations: Float32Array;
  planetColorAttribute: InstancedBufferAttribute;
  planetSunInfluenceAttribute: InstancedBufferAttribute;
  planetRotationAttribute: InstancedBufferAttribute;
  planetLightRotationAttribute: InstancedBufferAttribute;
  /** Comet RGB instance color buffer */
  cometColors: Float32Array;
  /** Comet sun-influence heating buffer */
  cometSunInfluences: Float32Array;
  /** Comet Z rotation buffer for shader banding */
  cometRotations: Float32Array;
  /** Comet decoupled cel-light rotation buffer */
  cometLightRotations: Float32Array;
  cometColorAttribute: InstancedBufferAttribute;
  cometSunInfluenceAttribute: InstancedBufferAttribute;
  cometRotationAttribute: InstancedBufferAttribute;
  cometLightRotationAttribute: InstancedBufferAttribute;
  /** Ring RGB instance color buffer */
  ringColors: Float32Array;
  /** Ring inner fade ratio buffer */
  ringInnerFades: Float32Array;
  /** Ring outer fade ratio buffer */
  ringOuterFades: Float32Array;
  /** Ring opacity buffer */
  ringOpacities: Float32Array;
  ringColorAttribute: InstancedBufferAttribute;
  ringInnerFadeAttribute: InstancedBufferAttribute;
  ringOuterFadeAttribute: InstancedBufferAttribute;
  ringOpacityAttribute: InstancedBufferAttribute;
  /** Atmosphere band RGB instance color buffer */
  bandColors: Float32Array;
  /** Atmosphere band normalized 2D sun direction buffer */
  bandSunDirs: Float32Array;
  /** Atmosphere band glow intensity buffer */
  bandGlowIntensities: Float32Array;
  bandColorAttribute: InstancedBufferAttribute;
  bandSunDirAttribute: InstancedBufferAttribute;
  bandGlowIntensityAttribute: InstancedBufferAttribute;
}

/**
 * Computes a grow-only power-of-two capacity for an InstancedMesh pool
 * @param requiredCount - Number of active slots needed for the current level
 * @param minimumCapacity - Floor capacity so small levels reuse the same GPU buffers
 */
export function computeInstancedPoolCapacity(
  requiredCount: number,
  minimumCapacity: number,
): number {
  let capacity = Math.max(1, minimumCapacity);
  while (capacity < requiredCount) {
    capacity *= 2;
  }
  return capacity;
}

/**
 * Allocates slot lookup tables and typed-array InstancedBufferAttributes for all bodies in a level
 * @param planets - Celestial body array for the current level (index 0 is the Sun)
 * @param capacities - Optional grow-only capacities so InstancedMesh pools persist across resets
 */
export function buildSolarSystemInstanceBuffers(
  planets: CelestialBodyData[],
  capacities?: {
    planetCapacity: number;
    cometCapacity: number;
    ringCapacity: number;
    bandCapacity: number;
  },
): SolarSystemInstanceBuffers {
  const bodyCount = planets.length;
  let planetCount = 0;
  let cometCount = 0;
  let ringCount = 0;
  let bandCount = 0;

  for (let bodyIndex = 0; bodyIndex < bodyCount; bodyIndex++) {
    const body = planets[bodyIndex];
    if (body.isSun) {
      continue;
    }
    if (body.isComet) {
      cometCount++;
    } else {
      planetCount++;
    }
    if (body.hasRings) {
      ringCount++;
    }
    bandCount++;
  }

  const allocatedPlanetCount = Math.max(planetCount, capacities?.planetCapacity ?? 0);
  const allocatedCometCount = Math.max(cometCount, capacities?.cometCapacity ?? 0);
  const allocatedRingCount = Math.max(ringCount, capacities?.ringCapacity ?? 0);
  const allocatedBandCount = Math.max(bandCount, capacities?.bandCapacity ?? 0);

  const planetColors = new Float32Array(allocatedPlanetCount * 3);
  const planetSunInfluences = new Float32Array(allocatedPlanetCount);
  const planetRotations = new Float32Array(allocatedPlanetCount);
  const planetLightRotations = new Float32Array(allocatedPlanetCount);

  const cometColors = new Float32Array(allocatedCometCount * 3);
  const cometSunInfluences = new Float32Array(allocatedCometCount);
  const cometRotations = new Float32Array(allocatedCometCount);
  const cometLightRotations = new Float32Array(allocatedCometCount);

  const ringColors = new Float32Array(allocatedRingCount * 3);
  const ringInnerFades = new Float32Array(allocatedRingCount);
  const ringOuterFades = new Float32Array(allocatedRingCount);
  const ringOpacities = new Float32Array(allocatedRingCount);

  const bandColors = new Float32Array(allocatedBandCount * 3);
  const bandSunDirs = new Float32Array(allocatedBandCount * 2);
  const bandGlowIntensities = new Float32Array(allocatedBandCount);

  return {
    planetCount,
    cometCount,
    ringCount,
    bandCount,
    planetColors,
    planetSunInfluences,
    planetRotations,
    planetLightRotations,
    planetColorAttribute: new InstancedBufferAttribute(planetColors, 3),
    planetSunInfluenceAttribute: new InstancedBufferAttribute(planetSunInfluences, 1),
    planetRotationAttribute: new InstancedBufferAttribute(planetRotations, 1),
    planetLightRotationAttribute: new InstancedBufferAttribute(planetLightRotations, 1),
    cometColors,
    cometSunInfluences,
    cometRotations,
    cometLightRotations,
    cometColorAttribute: new InstancedBufferAttribute(cometColors, 3),
    cometSunInfluenceAttribute: new InstancedBufferAttribute(cometSunInfluences, 1),
    cometRotationAttribute: new InstancedBufferAttribute(cometRotations, 1),
    cometLightRotationAttribute: new InstancedBufferAttribute(cometLightRotations, 1),
    ringColors,
    ringInnerFades,
    ringOuterFades,
    ringOpacities,
    ringColorAttribute: new InstancedBufferAttribute(ringColors, 3),
    ringInnerFadeAttribute: new InstancedBufferAttribute(ringInnerFades, 1),
    ringOuterFadeAttribute: new InstancedBufferAttribute(ringOuterFades, 1),
    ringOpacityAttribute: new InstancedBufferAttribute(ringOpacities, 1),
    bandColors,
    bandSunDirs,
    bandGlowIntensities,
    bandColorAttribute: new InstancedBufferAttribute(bandColors, 3),
    bandSunDirAttribute: new InstancedBufferAttribute(bandSunDirs, 2),
    bandGlowIntensityAttribute: new InstancedBufferAttribute(bandGlowIntensities, 1),
  };
}

/**
 * Properties for the useSolarSystemEffects hook
 */
export interface UseSolarSystemEffectsProps {
  /** Shared mutable reference to the solar system simulation data */
  systemRef: React.RefObject<SystemRefData>;
  /** InstancedMesh rendering all non-comet planet bodies */
  planetInstancedRef: React.RefObject<InstancedMesh | null>;
  /** InstancedMesh rendering all Comet bodies */
  cometInstancedRef: React.RefObject<InstancedMesh | null>;
  /** InstancedMesh rendering all planetary rings */
  ringInstancedRef: React.RefObject<InstancedMesh | null>;
  /** InstancedMesh rendering all Atmosphere glow bands */
  bandInstancedRef: React.RefObject<InstancedMesh | null>;
  /** Small reusable pool of radial-paint meshes for active Annihilation animations */
  annihilatorPoolRefs: React.RefObject<(Mesh | null)[]>;
  /** Pre-allocated instance slot mappings and GPU attribute buffers */
  instanceBuffers: SolarSystemInstanceBuffers;
}

// --- Static scratchpads hoisted to file scope to eliminate per-frame GC allocations ---
const scratchMatrix = new Matrix4();
const scratchQuaternion = new Quaternion();
const scratchEuler = new Euler();
const scratchScale = new Vector3();
const scratchDirection = new Vector3();
const scratchColor = new Color();
const scratchBaseAtmosphereColor = new Color();
const scratchInterpolatedPosition = new Vector3();

interface ActiveAnnihilationState {
  startTime: number;
  color: Color;
  ringColor?: Color;
  hasRings: boolean;
  bandRadius: number;
  poolSlotIndex: number;
  position: Vector3;
  velocity: Vector3;
  headingAngle: number;
  coneHalfAngle: number;
  forwardDeform: number;
  coneReach: number;
  seed: number;
  phase1Duration: number;
  phase2Duration: number;
  impactDebrisSpeedScale: number;
  phase2BurstEmitted: boolean;
  lastPhase1SparkTime: number;
}

/**
 * Manages the visual state and animations for the entire solar system using InstancedMesh pools
 *
 * Updates instance transform matrices and per-instance shader attributes in place,
 * applies 15 Hz importance-based visibility culling, and drives active three-phase
 * Annihilation shockwave animations via a compact reusable annihilator mesh pool.
 * @param props - Hook properties including InstancedMesh refs, annihilator pool, and buffers
 */
export function useSolarSystemEffects({
  systemRef,
  planetInstancedRef,
  cometInstancedRef,
  ringInstancedRef,
  bandInstancedRef,
  annihilatorPoolRefs,
  instanceBuffers,
}: UseSolarSystemEffectsProps) {
  const level = useGameStore((state) => state.level);
  const resetCounter = useGameStore((state) => state.resetCounter);
  const gameStarted = useGameStore((state) => state.gameStarted);
  const shaderQuality = useGameStore((state) => state.settings.shaders);
  const settingsMenuOpen = useGameStore((state) => state.settingsMenuOpen);
  const themeColors = useThemeColors();

  // track active annihilation state machines and assigned pool slots
  const activeAnnihilationsRef = useRef<Map<number, ActiveAnnihilationState>>(new Map());
  const usedAnnihilatorSlotsRef = useRef<Set<number>>(new Set());
  // track bodies whose annihilation animation has finished so instances stay hidden
  const completedAnnihilationsRef = useRef<Set<number>>(new Set());
  // cached 15 Hz visibility flags (1 = visible, 0 = culled)
  const visibilityCacheRef = useRef<Uint8Array>(new Uint8Array(0));
  const lastCullingTimeRef = useRef<number>(-Infinity);
  // render-side pre-parsed color cache keyed by planets array reference and fallback color
  const parsedBodyColorsRef = useRef<ParsedBodyColors[]>([]);
  const cachedPlanetsRef = useRef<SystemRefData['planets'] | null>(null);
  const cachedFallbackAtmosphereColorRef = useRef<Color | null>(null);

  // clear animation states, pool slots, and culling cache on level transitions
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentionally clear animations on level or resetCounter changes
  useEffect(() => {
    activeAnnihilationsRef.current.clear();
    usedAnnihilatorSlotsRef.current.clear();
    completedAnnihilationsRef.current.clear();
    visibilityCacheRef.current = new Uint8Array(0);
    lastCullingTimeRef.current = -Infinity;
    cachedPlanetsRef.current = null;
    cachedFallbackAtmosphereColorRef.current = null;
    parsedBodyColorsRef.current = [];
    for (let index = 0; index < annihilatorPoolRefs.current.length; index++) {
      const annihilatorMesh = annihilatorPoolRefs.current[index];
      if (annihilatorMesh) {
        annihilatorMesh.visible = false;
      }
    }
  }, [level, resetCounter, annihilatorPoolRefs]);

  useFrame((frameState, delta) => {
    if (!systemRef.current || systemRef.current.counter !== resetCounter) {
      return;
    }
    const storeState = useGameStore.getState();
    if (
      !gameStarted ||
      settingsMenuOpen ||
      storeState.privacyMenuOpen ||
      storeState.creditsMenuOpen
    ) {
      return;
    }

    const {
      annihilatedPlanets,
      annihilatedRings,
      sunRadius: storeSunRadius,
      orbitingPlanetIndex,
      isSpaceshipAnnihilated,
      gameOver,
      levelFinished,
      isDying,
      isFinishing,
    } = storeState;
    const sunRadius = systemRef.current.highFrequencyTelemetry?.sunRadius ?? storeSunRadius;

    const planets = systemRef.current.planets;
    const orbitOverspeedFactor = systemRef.current.orbitOverspeedFactor ?? 0;
    const orbitReleaseHintFactor = systemRef.current.orbitReleaseHintFactor ?? 0;
    const currentTime = performance.now() / 1000;
    const clampedDelta = Math.min(delta, SOLAR_SYSTEM_DT_MAX);
    const simulationDelta = clampedDelta * SPACESHIP_SPEED_MULTIPLIER;

    const planetMesh = planetInstancedRef.current;
    const cometMesh = cometInstancedRef.current;
    const ringMesh = ringInstancedRef.current;
    const bandMesh = bandInstancedRef.current;
    const annihilatorPool = annihilatorPoolRefs.current;

    // evaluate importance-based visibility culling at ~15 Hz when camera and viewport are available
    const perspectiveCamera = frameState?.camera as PerspectiveCamera | undefined;
    const viewportSize = frameState?.size;
    const isCullingActive =
      typeof perspectiveCamera?.fov === 'number' &&
      perspectiveCamera.position !== undefined &&
      viewportSize !== undefined &&
      viewportSize.height > 0;

    if (isCullingActive) {
      const cacheNeedsResize = visibilityCacheRef.current.length !== planets.length;
      if (cacheNeedsResize) {
        visibilityCacheRef.current = new Uint8Array(planets.length);
        visibilityCacheRef.current.fill(1);
      }

      if (
        cacheNeedsResize ||
        currentTime - lastCullingTimeRef.current >= SOLAR_SYSTEM_CULLING_INTERVAL_SECONDS
      ) {
        lastCullingTimeRef.current = currentTime;

        // identify the next unannihilated target planet so it and its neighbors never pop out
        let nextTargetPlanetIndex = -1;
        for (let planetIndex = 1; planetIndex < planets.length; planetIndex++) {
          const candidatePlanet = planets[planetIndex];
          if (
            candidatePlanet.isPlanet &&
            !annihilatedPlanets.has(planetIndex) &&
            planetIndex !== orbitingPlanetIndex
          ) {
            nextTargetPlanetIndex = planetIndex;
            break;
          }
        }

        const cameraPosition = perspectiveCamera.position;
        const viewportAspect = viewportSize.width / viewportSize.height;
        const cometKeepDistanceSquared =
          SOLAR_SYSTEM_CULLING_COMET_KEEP_DISTANCE * SOLAR_SYSTEM_CULLING_COMET_KEEP_DISTANCE;

        for (let planetIndex = 1; planetIndex < planets.length; planetIndex++) {
          const planet = planets[planetIndex];
          if (planet.isSun) {
            continue;
          }

          // skip dormant interstellar Comets during cooldown
          if (planet.isDormant) {
            visibilityCacheRef.current[planetIndex] = 0;
            continue;
          }

          const deltaX = planet.position.x - cameraPosition.x;
          const deltaY = planet.position.y - cameraPosition.y;
          const isNearbyComet =
            planet.isComet === true &&
            deltaX * deltaX + deltaY * deltaY <= cometKeepDistanceSquared;
          const isAdjacentToTarget =
            nextTargetPlanetIndex !== -1 &&
            Math.abs(planetIndex - nextTargetPlanetIndex) <=
              SOLAR_SYSTEM_CULLING_ADJACENT_PLANET_WINDOW;
          const alwaysKeep =
            planetIndex === orbitingPlanetIndex ||
            activeAnnihilationsRef.current.has(planetIndex) ||
            isAdjacentToTarget ||
            isNearbyComet;

          const outerRadius = planet.atmosphereRadius + 0.7 * 2.0;
          visibilityCacheRef.current[planetIndex] = isPlanetVisibleOnScreen({
            planetPosition: planet.position,
            outerRadius,
            cameraPosition,
            cameraFovDegrees: perspectiveCamera.fov,
            viewportHeight: viewportSize.height,
            viewportAspect,
            minScreenPixels: SOLAR_SYSTEM_CULLING_MIN_SCREEN_PIXELS,
            frustumMargin: SOLAR_SYSTEM_CULLING_FRUSTUM_MARGIN,
            alwaysKeep,
          })
            ? 1
            : 0;
        }
      }
    }

    const useAdvancedShaders = shaderQuality === 'advanced';
    const fallbackAtmosphereColor = themeColors.textMain;
    // rebuild the render-side color cache only when the level planet list or theme fallback changes
    if (
      cachedPlanetsRef.current !== planets ||
      cachedFallbackAtmosphereColorRef.current !== fallbackAtmosphereColor
    ) {
      const nextParsedColors: ParsedBodyColors[] = new Array(planets.length);
      for (let bodyIndex = 0; bodyIndex < planets.length; bodyIndex++) {
        const body = planets[bodyIndex];
        const bodyColor = body.color ? new Color(body.color) : DEFAULT_WHITE_COLOR.clone();
        const ringColor = body.ringColor ? new Color(body.ringColor) : bodyColor.clone();
        const atmosphereColor = body.atmosphereColor
          ? new Color(body.atmosphereColor)
          : fallbackAtmosphereColor.clone();
        nextParsedColors[bodyIndex] = { bodyColor, ringColor, atmosphereColor };
      }
      parsedBodyColorsRef.current = nextParsedColors;
      cachedPlanetsRef.current = planets;
      cachedFallbackAtmosphereColorRef.current = fallbackAtmosphereColor;
    }
    const parsedBodyColors = parsedBodyColorsRef.current;
    const {
      planetColors,
      planetSunInfluences,
      planetRotations,
      planetLightRotations,
      cometColors,
      cometSunInfluences,
      cometRotations,
      cometLightRotations,
      ringColors,
      ringInnerFades,
      ringOuterFades,
      ringOpacities,
      bandColors,
      bandSunDirs,
      bandGlowIntensities,
    } = instanceBuffers;

    // compact only active/visible instances into contiguous slots 0..count-1
    // so culled bodies are never submitted to GPU vertex or shadow passes
    let activePlanetCount = 0;
    let activeCometCount = 0;
    let activeRingCount = 0;
    let activeBandCount = 0;

    for (let bodyIndex = 0; bodyIndex < planets.length; bodyIndex++) {
      const planet = planets[bodyIndex];
      if (planet.isSun) {
        continue;
      }

      // skip completed annihilations and dormant interstellar Comets entirely
      if (completedAnnihilationsRef.current.has(bodyIndex) || planet.isDormant) {
        continue;
      }

      const isComet = planet.isComet === true;
      const bodyColors = parsedBodyColors[bodyIndex];
      const bodyInstancedMesh = isComet ? cometMesh : planetMesh;
      const bodyColorArray = isComet ? cometColors : planetColors;
      const bodyInfluenceArray = isComet ? cometSunInfluences : planetSunInfluences;
      const bodyRotationArray = isComet ? cometRotations : planetRotations;
      const bodyLightRotationArray = isComet ? cometLightRotations : planetLightRotations;
      const isAnnihilated = annihilatedPlanets.has(bodyIndex);

      // trigger annihilation animation and claim a reusable pool slot
      if (isAnnihilated && !activeAnnihilationsRef.current.has(bodyIndex)) {
        const bandRadius = planet.atmosphereRadius + 0.7 * 2.0;
        let poolSlotIndex = -1;
        for (let slotCandidate = 0; slotCandidate < annihilatorPool.length; slotCandidate++) {
          if (!usedAnnihilatorSlotsRef.current.has(slotCandidate)) {
            poolSlotIndex = slotCandidate;
            usedAnnihilatorSlotsRef.current.add(slotCandidate);
            break;
          }
        }

        const initialPosition = planet.position.clone();
        const initialVelocity = planet.velocity ? planet.velocity.clone() : new Vector3();
        // prefer pre-collision + impact cone velocity so heavy-body hits keep accurate cone shape/speed
        const coneVelocity = planet.impactConeVelocity ?? initialVelocity;
        const coneSpeed = coneVelocity.length();
        const headingAngle = coneSpeed > 1e-4 ? Math.atan2(coneVelocity.y, coneVelocity.x) : 0;

        // Comets project a speed-scaled forward cone while Planets use a forward-deformed circle
        let coneHalfAngle = Math.PI;
        let forwardDeform = 0;
        let coneReach = bandRadius;
        if (isComet) {
          const coneParameters = calculateAnnihilationConeParameters(coneSpeed);
          coneHalfAngle = coneParameters.coneHalfAngle;
          coneReach = bandRadius * coneParameters.coneLengthMultiplier;
        } else {
          forwardDeform = calculatePlanetAnnihilationDeform(coneSpeed);
          coneReach = bandRadius * (1.0 + forwardDeform);
        }

        const phase1Duration = calculateCollisionPhase1Duration(
          coneSpeed,
          planet.isCollisionAnnihilation === true,
        );
        const phase2Duration = calculateShockwaveExpansionDuration(
          coneReach,
          coneSpeed,
          SHOCKWAVE_ANNIHILATION_PHASE2_DURATION,
        );

        const seed = (bodyIndex * 17.31 + currentTime * 3.17) % 1000;

        activeAnnihilationsRef.current.set(bodyIndex, {
          startTime: currentTime,
          color: bodyColors.bodyColor.clone(),
          ringColor: planet.hasRings ? bodyColors.ringColor.clone() : undefined,
          hasRings: planet.hasRings || false,
          bandRadius,
          poolSlotIndex,
          position: initialPosition,
          velocity: initialVelocity,
          headingAngle,
          coneHalfAngle,
          forwardDeform,
          coneReach,
          seed,
          phase1Duration,
          phase2Duration,
          impactDebrisSpeedScale: planet.impactDebrisSpeedScale ?? 1.0,
          phase2BurstEmitted: false,
          lastPhase1SparkTime: -Infinity,
        });

        const annihilatorMesh = poolSlotIndex >= 0 ? annihilatorPool[poolSlotIndex] : null;
        if (annihilatorMesh) {
          annihilatorMesh.visible = true;
          annihilatorMesh.position.copy(initialPosition);
          annihilatorMesh.rotation.z = headingAngle;
          annihilatorMesh.scale.set(coneReach, coneReach, 1);
          // write static shape and noise uniforms once when claiming the pool slot
          if (useAdvancedShaders && annihilatorMesh.material instanceof ShaderMaterial) {
            if (annihilatorMesh.material.uniforms.uConeHalfAngle) {
              annihilatorMesh.material.uniforms.uConeHalfAngle.value = coneHalfAngle;
            }
            if (annihilatorMesh.material.uniforms.uConeSoftness) {
              annihilatorMesh.material.uniforms.uConeSoftness.value = SHOCKWAVE_CONE_EDGE_SOFTNESS;
            }
            if (annihilatorMesh.material.uniforms.uForwardDeform) {
              annihilatorMesh.material.uniforms.uForwardDeform.value = forwardDeform;
            }
            if (annihilatorMesh.material.uniforms.uSeed) {
              annihilatorMesh.material.uniforms.uSeed.value = seed;
            }
            if (annihilatorMesh.material.uniforms.uInnerProgress) {
              annihilatorMesh.material.uniforms.uInnerProgress.value = 0.0;
            }
          }
        }
      }

      const animationState = activeAnnihilationsRef.current.get(bodyIndex);
      if (animationState) {
        const elapsed = currentTime - animationState.startTime;
        const phase1Duration = animationState.phase1Duration;
        const phase2Duration = animationState.phase2Duration;
        const phase3Duration = SHOCKWAVE_ANNIHILATION_PHASE3_DURATION;
        const annihilatorMesh =
          animationState.poolSlotIndex >= 0 ? annihilatorPool[animationState.poolSlotIndex] : null;

        if (elapsed < phase1Duration) {
          // phase 1: drift with linear momentum while collapsing core and rings
          animationState.position.addScaledVector(animationState.velocity, simulationDelta);
          const progress = elapsed / phase1Duration;
          const easeIn = progress * progress;
          const remainingScaleFactor = 1.0 - easeIn;
          const collapsedScale = planet.radius * remainingScaleFactor;

          scratchColor.copy(animationState.color);
          if (animationState.ringColor) {
            scratchColor.lerp(animationState.ringColor, 0.5);
          }
          scratchColor.offsetHSL(0, 0.6 * easeIn, 0);

          // skip submitting degenerate near-zero scale matrices to avoid FP16 normal underflow
          if (remainingScaleFactor >= 0.01 && bodyInstancedMesh) {
            const bodySlot = isComet ? activeCometCount : activePlanetCount;
            if (isComet) {
              activeCometCount++;
            } else {
              activePlanetCount++;
            }
            const currentRotation =
              (planet.initialRotation || 0) + (planet.rotationSpeed || 0) * currentTime;
            scratchEuler.set(0, 0, currentRotation);
            scratchQuaternion.setFromEuler(scratchEuler);
            scratchScale.set(collapsedScale, collapsedScale, collapsedScale);
            scratchMatrix.compose(animationState.position, scratchQuaternion, scratchScale);
            bodyInstancedMesh.setMatrixAt(bodySlot, scratchMatrix);

            const colorOffset = bodySlot * 3;
            bodyColorArray[colorOffset] = scratchColor.r;
            bodyColorArray[colorOffset + 1] = scratchColor.g;
            bodyColorArray[colorOffset + 2] = scratchColor.b;
            if (!useAdvancedShaders) {
              bodyInstancedMesh.setColorAt(bodySlot, scratchColor);
            }
          }

          if (
            remainingScaleFactor >= 0.01 &&
            ringMesh &&
            planet.hasRings === true &&
            !annihilatedRings.has(bodyIndex)
          ) {
            const ringSlot = activeRingCount;
            activeRingCount++;
            const outerRadius =
              planet.ringOuterRadius || planet.radius * PLANETS_RING_OUTER_RADIUS_FACTOR;
            const ringScale = outerRadius * remainingScaleFactor;
            if (planet.ringRotation) {
              scratchEuler.set(
                planet.ringRotation[0],
                planet.ringRotation[1],
                planet.ringRotation[2],
              );
            } else {
              scratchEuler.set(0, 0, 0);
            }
            scratchQuaternion.setFromEuler(scratchEuler);
            scratchScale.set(ringScale, ringScale, 1);
            scratchMatrix.compose(animationState.position, scratchQuaternion, scratchScale);
            ringMesh.setMatrixAt(ringSlot, scratchMatrix);

            const ringColorOffset = ringSlot * 3;
            scratchColor.copy(bodyColors.ringColor);
            scratchColor.offsetHSL(0, 0.6 * easeIn, 0);
            ringColors[ringColorOffset] = scratchColor.r;
            ringColors[ringColorOffset + 1] = scratchColor.g;
            ringColors[ringColorOffset + 2] = scratchColor.b;
            if (!useAdvancedShaders) {
              ringMesh.setColorAt(ringSlot, scratchColor);
            }
          }

          if (annihilatorMesh) {
            annihilatorMesh.visible = false;
          }

          // emit a few early sparks during Phase 1 implosion
          if (
            currentTime - animationState.lastPhase1SparkTime >=
            ANNIHILATION_DEBRIS_PHASE1_SPARK_INTERVAL
          ) {
            animationState.lastPhase1SparkTime = currentTime;
            systemRef.current.emitAnnihilationDebris?.(
              animationState.position.x,
              animationState.position.y,
              animationState.position.z,
              animationState.velocity.x,
              animationState.velocity.y,
              planet.radius,
              Math.PI,
              planet.color || '#ffffff',
              planet.ringColor || '#ffffff',
              'phase1-spark',
              animationState.impactDebrisSpeedScale,
            );
          }
        } else if (elapsed < phase1Duration + phase2Duration) {
          // trigger the main chunk + spark debris burst once when Phase 2 starts
          if (!animationState.phase2BurstEmitted) {
            animationState.phase2BurstEmitted = true;
            systemRef.current.emitAnnihilationDebris?.(
              animationState.position.x,
              animationState.position.y,
              animationState.position.z,
              animationState.velocity.x,
              animationState.velocity.y,
              planet.radius,
              animationState.coneHalfAngle,
              planet.color || '#ffffff',
              planet.ringColor || '#ffffff',
              isComet ? 'comet' : 'planet',
              animationState.impactDebrisSpeedScale,
            );
          }
          // phase 2: paint forward plasma cone outwards (shockwave rushing over)
          const progress = (elapsed - phase1Duration) / phase2Duration;
          if (annihilatorMesh) {
            annihilatorMesh.visible = true;
            annihilatorMesh.position.copy(animationState.position);
            annihilatorMesh.rotation.z = animationState.headingAngle;
            annihilatorMesh.scale.set(animationState.coneReach, animationState.coneReach, 1);
            if (useAdvancedShaders && annihilatorMesh.material instanceof ShaderMaterial) {
              annihilatorMesh.material.uniforms.uProgress.value = progress;
              scratchColor.copy(animationState.color);
              if (animationState.ringColor) {
                scratchColor.lerp(animationState.ringColor, 0.5);
              }
              annihilatorMesh.material.uniforms.uColor.value.copy(scratchColor);
              // comet cones render as translucent fine mist so debris chunks stay visible
              annihilatorMesh.material.uniforms.uOpacity.value = isComet
                ? Math.min(1.0, progress * 2.5) * SHOCKWAVE_CONE_MIST_OPACITY
                : 1.0;
              if (annihilatorMesh.material.uniforms.uInnerProgress) {
                annihilatorMesh.material.uniforms.uInnerProgress.value = 0.0;
              }
            }
          }
        } else {
          // phase 3: fast fade (easing out of the plasma residue)
          const progress = Math.min(
            1.0,
            (elapsed - phase1Duration - phase2Duration) / phase3Duration,
          );
          const easeOut = 1.0 - (1.0 - progress) ** 3;
          if (annihilatorMesh) {
            annihilatorMesh.visible = true;
            annihilatorMesh.position.copy(animationState.position);
            annihilatorMesh.rotation.z = animationState.headingAngle;
            annihilatorMesh.scale.set(animationState.coneReach, animationState.coneReach, 1);
            if (useAdvancedShaders && annihilatorMesh.material instanceof ShaderMaterial) {
              annihilatorMesh.material.uniforms.uProgress.value = 1.0;
              annihilatorMesh.material.uniforms.uOpacity.value = isComet
                ? (1.0 - easeOut) * SHOCKWAVE_CONE_MIST_OPACITY
                : 1.0 - easeOut;
              // comet cones dissolve starting from the origin outward toward the front tip
              if (annihilatorMesh.material.uniforms.uInnerProgress) {
                annihilatorMesh.material.uniforms.uInnerProgress.value = isComet ? easeOut : 0.0;
              }
            }
          }
          if (progress >= 1.0) {
            if (annihilatorMesh) {
              annihilatorMesh.visible = false;
            }
            if (animationState.poolSlotIndex >= 0) {
              usedAnnihilatorSlotsRef.current.delete(animationState.poolSlotIndex);
            }
            activeAnnihilationsRef.current.delete(bodyIndex);
            completedAnnihilationsRef.current.add(bodyIndex);
          }
        }
        continue;
      }

      // skip culled bodies so they are excluded from active instance counts
      if (isCullingActive && visibilityCacheRef.current[bodyIndex] === 0) {
        continue;
      }

      // --- Normal visible instance update ---
      const distanceToSun = planet.position.distanceTo(APP_SUN_POS);
      const sunInfluence = Math.max(
        0,
        1.0 - (distanceToSun - sunRadius) / Math.max(1e-5, distanceToSun * 0.5),
      );

      // interpolate between previous and current fixed physics ticks for smooth rendering at any refresh rate
      const physicsAlpha = systemRef.current.isFixedTimestepDriven
        ? (systemRef.current.physicsAlpha ?? 1)
        : 1;
      const previousBodyPosition = systemRef.current.previousPlanetPositions?.[bodyIndex];
      const renderBodyPosition =
        previousBodyPosition && physicsAlpha < 1
          ? scratchInterpolatedPosition.lerpVectors(
              previousBodyPosition,
              planet.position,
              physicsAlpha,
            )
          : planet.position;

      if (bodyInstancedMesh) {
        const bodySlot = isComet ? activeCometCount : activePlanetCount;
        if (isComet) {
          activeCometCount++;
        } else {
          activePlanetCount++;
        }
        const currentRotation =
          (planet.initialRotation || 0) + (planet.rotationSpeed || 0) * currentTime;
        scratchEuler.set(0, 0, currentRotation);
        scratchQuaternion.setFromEuler(scratchEuler);
        scratchScale.set(planet.radius, planet.radius, planet.radius);
        scratchMatrix.compose(renderBodyPosition, scratchQuaternion, scratchScale);
        bodyInstancedMesh.setMatrixAt(bodySlot, scratchMatrix);

        scratchColor.copy(bodyColors.bodyColor);
        const colorOffset = bodySlot * 3;
        bodyColorArray[colorOffset] = scratchColor.r;
        bodyColorArray[colorOffset + 1] = scratchColor.g;
        bodyColorArray[colorOffset + 2] = scratchColor.b;
        bodyInfluenceArray[bodySlot] = sunInfluence;
        bodyRotationArray[bodySlot] = currentRotation;
        bodyLightRotationArray[bodySlot] = planet.lightOrientation || 0;
        if (!useAdvancedShaders) {
          bodyInstancedMesh.setColorAt(bodySlot, scratchColor);
        }
      }

      if (ringMesh && planet.hasRings === true && !annihilatedRings.has(bodyIndex)) {
        const ringSlot = activeRingCount;
        activeRingCount++;
        const outerRadius =
          planet.ringOuterRadius || planet.radius * PLANETS_RING_OUTER_RADIUS_FACTOR;
        const innerRadius =
          planet.ringInnerRadius || planet.radius * PLANETS_RING_INNER_RADIUS_FACTOR;
        if (planet.ringRotation) {
          scratchEuler.set(planet.ringRotation[0], planet.ringRotation[1], planet.ringRotation[2]);
        } else {
          scratchEuler.set(0, 0, 0);
        }
        scratchQuaternion.setFromEuler(scratchEuler);
        scratchScale.set(outerRadius, outerRadius, 1);
        scratchMatrix.compose(renderBodyPosition, scratchQuaternion, scratchScale);
        ringMesh.setMatrixAt(ringSlot, scratchMatrix);

        scratchColor.copy(bodyColors.ringColor);
        const ringColorOffset = ringSlot * 3;
        ringColors[ringColorOffset] = scratchColor.r;
        ringColors[ringColorOffset + 1] = scratchColor.g;
        ringColors[ringColorOffset + 2] = scratchColor.b;
        ringInnerFades[ringSlot] = innerRadius / outerRadius;
        ringOuterFades[ringSlot] = 1.0;
        ringOpacities[ringSlot] = PLANETS_RING_BASE_OPACITY;
        if (!useAdvancedShaders) {
          ringMesh.setColorAt(ringSlot, scratchColor);
        }
      }

      if (bandMesh) {
        const bandSlot = activeBandCount;
        activeBandCount++;
        const bandRadius = planet.atmosphereRadius + 0.7 * 2.0;
        scratchQuaternion.identity();
        scratchScale.set(bandRadius, bandRadius, 1);
        scratchMatrix.compose(renderBodyPosition, scratchQuaternion, scratchScale);
        bandMesh.setMatrixAt(bandSlot, scratchMatrix);

        // tint the orbited planet Atmosphere from warning orange to danger red when too fast to stay in orbit
        // keep active during game over observation mode while the Spaceship is not Annihilated
        const isOverspeedOrbit =
          bodyIndex === orbitingPlanetIndex &&
          orbitOverspeedFactor > 0 &&
          !isSpaceshipAnnihilated &&
          !levelFinished &&
          !isDying &&
          !isFinishing;

        // tint the orbited planet Atmosphere progressively green on Easy when release timing aligns
        const isReleaseHintOrbit =
          !isOverspeedOrbit &&
          storeState.settings.difficultyPreset === 'easy' &&
          bodyIndex === orbitingPlanetIndex &&
          orbitReleaseHintFactor > 0 &&
          !isSpaceshipAnnihilated &&
          !levelFinished &&
          !gameOver &&
          !isDying &&
          !isFinishing;

        let glowIntensity = PLANETS_ATMOSPHERE_GLOW_INTENSITY;
        if (isOverspeedOrbit) {
          scratchBaseAtmosphereColor.copy(bodyColors.atmosphereColor);
          if (orbitOverspeedFactor <= 0.5) {
            scratchColor
              .copy(scratchBaseAtmosphereColor)
              .lerp(themeColors.themeWarning, orbitOverspeedFactor * 2);
          } else {
            scratchColor
              .copy(themeColors.themeWarning)
              .lerp(themeColors.themeDanger, (orbitOverspeedFactor - 0.5) * 2);
          }
          const glowMultiplier =
            1 + (PLANETS_ATMOSPHERE_OVERSPEED_GLOW_MULTIPLIER - 1) * orbitOverspeedFactor;
          glowIntensity = PLANETS_ATMOSPHERE_GLOW_INTENSITY * glowMultiplier;
        } else if (isReleaseHintOrbit) {
          scratchBaseAtmosphereColor.copy(bodyColors.atmosphereColor);
          scratchColor
            .copy(scratchBaseAtmosphereColor)
            .lerp(themeColors.themeSuccess, orbitReleaseHintFactor);
          const glowMultiplier =
            1 + (PLANETS_ATMOSPHERE_RELEASE_HINT_GLOW_MULTIPLIER - 1) * orbitReleaseHintFactor;
          glowIntensity = PLANETS_ATMOSPHERE_GLOW_INTENSITY * glowMultiplier;
        } else {
          scratchColor.copy(bodyColors.atmosphereColor);
        }

        const bandColorOffset = bandSlot * 3;
        bandColors[bandColorOffset] = scratchColor.r;
        bandColors[bandColorOffset + 1] = scratchColor.g;
        bandColors[bandColorOffset + 2] = scratchColor.b;
        scratchDirection.subVectors(APP_SUN_POS, planet.position).normalize();
        const sunDirOffset = bandSlot * 2;
        bandSunDirs[sunDirOffset] = scratchDirection.x;
        bandSunDirs[sunDirOffset + 1] = scratchDirection.y;
        bandGlowIntensities[bandSlot] = glowIntensity;
        if (!useAdvancedShaders) {
          bandMesh.setColorAt(bandSlot, scratchColor);
        }
      }
    }

    // apply dynamic instance counts and flush GPU buffers only when non-empty
    if (planetMesh) {
      planetMesh.count = activePlanetCount;
      if (activePlanetCount > 0) {
        planetMesh.instanceMatrix.needsUpdate = true;
        instanceBuffers.planetColorAttribute.needsUpdate = true;
        instanceBuffers.planetSunInfluenceAttribute.needsUpdate = true;
        instanceBuffers.planetRotationAttribute.needsUpdate = true;
        instanceBuffers.planetLightRotationAttribute.needsUpdate = true;
        if (planetMesh.instanceColor) {
          planetMesh.instanceColor.needsUpdate = true;
        }
      }
    }
    if (cometMesh) {
      cometMesh.count = activeCometCount;
      if (activeCometCount > 0) {
        cometMesh.instanceMatrix.needsUpdate = true;
        instanceBuffers.cometColorAttribute.needsUpdate = true;
        instanceBuffers.cometSunInfluenceAttribute.needsUpdate = true;
        instanceBuffers.cometRotationAttribute.needsUpdate = true;
        instanceBuffers.cometLightRotationAttribute.needsUpdate = true;
        if (cometMesh.instanceColor) {
          cometMesh.instanceColor.needsUpdate = true;
        }
      }
    }
    if (ringMesh) {
      ringMesh.count = activeRingCount;
      if (activeRingCount > 0) {
        ringMesh.instanceMatrix.needsUpdate = true;
        instanceBuffers.ringColorAttribute.needsUpdate = true;
        instanceBuffers.ringInnerFadeAttribute.needsUpdate = true;
        instanceBuffers.ringOuterFadeAttribute.needsUpdate = true;
        instanceBuffers.ringOpacityAttribute.needsUpdate = true;
        if (ringMesh.instanceColor) {
          ringMesh.instanceColor.needsUpdate = true;
        }
      }
    }
    if (bandMesh) {
      bandMesh.count = activeBandCount;
      if (activeBandCount > 0) {
        bandMesh.instanceMatrix.needsUpdate = true;
        instanceBuffers.bandColorAttribute.needsUpdate = true;
        instanceBuffers.bandSunDirAttribute.needsUpdate = true;
        instanceBuffers.bandGlowIntensityAttribute.needsUpdate = true;
        if (bandMesh.instanceColor) {
          bandMesh.instanceColor.needsUpdate = true;
        }
      }
    }

    // keep shared angle uniform synced for advanced Atmosphere shader
    if (useAdvancedShaders && bandMesh?.material instanceof ShaderMaterial) {
      bandMesh.material.uniforms.uGlowAngle.value = PLANETS_ATMOSPHERE_GLOW_ANGLE;
    }
  });
}
