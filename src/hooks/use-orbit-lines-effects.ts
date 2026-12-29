import { useFrame } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import { type BufferGeometry, Color } from 'three';
import type { CelestialBodyData } from '../entities/planet';
import {
  PLANETS_ORBIT_LINE_COMET_FADE_START_RATIO,
  PLANETS_ORBIT_LINE_COMET_HEAD_FADE_RATIO,
  PLANETS_ORBIT_LINE_COMET_PREDICTION_DURATION_SECONDS,
  PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS,
  PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO,
  PLANETS_ORBIT_LINE_INTERSTELLAR_FADE_DURATION_SECONDS,
  PLANETS_ORBIT_LINE_SEGMENTS,
} from '../entities/planet.config';
import type { SystemRefData } from '../entities/solar-system';
import { predictCometTrajectory } from '../physics/solar-system-physics';
import { useGameStore } from '../store';

// buffer element strides for merged orbit geometry attributes
const POSITION_STRIDE = 3;
const COLOR_STRIDE = 4;

// reusable scratchpads to avoid allocations during ~15 Hz Comet arc refreshes
const scratchColor = new Color();
const emptyAnnihilatedSet = new Set<number>();
let scratchCometArcPointsXY = new Float32Array((PLANETS_ORBIT_LINE_SEGMENTS + 1) * 2);

/**
 * Ensures the shared Comet arc XY scratchpad can hold segmentCount + 1 points
 * @param segmentCount - Maximum number of segments to predict
 */
function ensureCometArcScratchpad(segmentCount: number): Float32Array {
  const requiredLength = (segmentCount + 1) * 2;
  if (scratchCometArcPointsXY.length < requiredLength) {
    scratchCometArcPointsXY = new Float32Array(requiredLength);
  }
  return scratchCometArcPointsXY;
}

/**
 * Computes a smoothstep opacity multiplier along a Comet's forward-predicted dashed arc
 *
 * Applies a short fade-in near the Comet head and a gradual fade-out toward the far tip.
 * @param progress - Normalized position along the predicted arc in range [0, 1]
 * @param headFadeRatio - Fraction of the arc used to fade in from the head
 * @param fadeStartRatio - Fraction of the arc where the tip fade-out begins
 */
export function computeCometArcFade(
  progress: number,
  headFadeRatio: number = PLANETS_ORBIT_LINE_COMET_HEAD_FADE_RATIO,
  fadeStartRatio: number = PLANETS_ORBIT_LINE_COMET_FADE_START_RATIO,
): number {
  if (progress <= 0 || progress >= 1) {
    return 0;
  }
  if (headFadeRatio > 0 && progress < headFadeRatio) {
    const normalized = progress / headFadeRatio;
    return normalized * normalized * (3 - 2 * normalized);
  }
  if (progress <= fadeStartRatio) {
    return 1;
  }
  const fadeSpan = Math.max(1e-5, 1 - fadeStartRatio);
  const normalized = Math.max(0, Math.min(1, (1 - progress) / fadeSpan));
  return normalized * normalized * (3 - 2 * normalized);
}

/**
 * Computes a smoothstep fade factor near both open ends of a hyperbolic trajectory
 *
 * Returns 0 at progress 0 and 1, rises smoothly across edgeFadeRatio, and stays 1 in the interior.
 * @param progress - Normalized position along the hyperbolic curve in range [0, 1]
 * @param edgeFadeRatio - Fraction of the curve faded smoothly at each open end
 */
export function computeInterstellarEdgeFade(
  progress: number,
  edgeFadeRatio: number = PLANETS_ORBIT_LINE_INTERSTELLAR_EDGE_FADE_RATIO,
): number {
  if (edgeFadeRatio <= 0) {
    return 1;
  }
  const distanceFromEdge = Math.min(progress, 1 - progress);
  if (distanceFromEdge >= edgeFadeRatio) {
    return 1;
  }
  if (distanceFromEdge <= 0) {
    return 0;
  }
  // apply cubic smoothstep easing for a soft visual falloff
  const normalized = distanceFromEdge / edgeFadeRatio;
  return normalized * normalized * (3 - 2 * normalized);
}

/**
 * Pre-allocated buffers supporting a single merged dashed LineSegments draw call for all orbits
 */
export interface OrbitLinesBufferData {
  /** Planet indices corresponding to each contiguous orbit block in the source arrays */
  planetIndices: number[];
  /** Number of line-segment vertices stored per orbit (segmentsPerOrbit * 2) */
  verticesPerOrbit: number;
  /** Number of line segments approximating each orbit or open hyperbolic trajectory */
  segmentsPerOrbit: number;
  /** Fallback CSS color string used when a body has no explicit color */
  defaultColor: Color | string;
  /** Immutable per-level source positions for all orbits */
  sourcePositions: Float32Array;
  /** Immutable per-level source RGBA vertex colors for all orbits (length totalVertexCount * 4) */
  sourceColors: Float32Array;
  /** Immutable per-level cumulative arc-length distances for dashed rendering */
  sourceLineDistances: Float32Array;
  /** Mutable compacted position buffer bound to the GPU BufferGeometry */
  positions: Float32Array;
  /** Mutable compacted RGBA vertex color buffer bound to the GPU BufferGeometry (length totalVertexCount * 4) */
  colors: Float32Array;
  /** Mutable compacted lineDistance buffer bound to the GPU BufferGeometry */
  lineDistances: Float32Array;
  /** Total vertex count across all orbits before any planet is Annihilated */
  initialVertexCount: number;
}

/**
 * Properties for the useOrbitLinesEffects hook
 */
export interface UseOrbitLinesEffectsProps {
  /** System data containing the current level reset counter */
  systemData: SystemRefData;
  /** Pre-allocated merged orbit buffer data, or null while awaiting level sync */
  bufferData: OrbitLinesBufferData | null;
  /** Single BufferGeometry instance receiving compacted active orbit slices */
  geometry: BufferGeometry | null;
}

/**
 * Writes line-segment vertices for a single orbit slot into pre-allocated typed arrays
 *
 * Samples closed ellipses for bound bodies and open hyperbolic branches across
 * [-hyperbolicBound, +hyperbolicBound] for interstellar Comets, mutating buffers in place.
 * @param planet - Celestial body whose trajectory is written
 * @param orbitSlot - Contiguous slot index within the merged arrays
 * @param segmentsPerOrbit - Number of line segments approximating the trajectory
 * @param defaultColor - Fallback color when the body omits an explicit color
 * @param sourcePositions - Pre-allocated Float32Array storing XYZ segment vertices
 * @param sourceColors - Pre-allocated Float32Array storing RGBA vertex colors
 * @param sourceLineDistances - Pre-allocated Float32Array storing cumulative arc distances
 */
function writeOrbitVerticesToBuffers(
  planet: CelestialBodyData,
  orbitSlot: number,
  segmentsPerOrbit: number,
  defaultColor: Color | string,
  sourcePositions: Float32Array,
  sourceColors: Float32Array,
  sourceLineDistances: Float32Array,
): void {
  const semiMajorAxis = planet.semiMajorAxis || 0;
  const semiMinorAxis = planet.semiMinorAxis || 0;
  const focusOffset = planet.focusOffset || 0;
  const orbitRotation = planet.orbitRotation ?? 0;
  const cosRotation = Math.cos(orbitRotation);
  const sinRotation = Math.sin(orbitRotation);
  const isInterstellar = planet.isInterstellar === true;
  const hyperbolicBound = planet.hyperbolicBound ?? 2.0;

  scratchColor.set(planet.color || defaultColor);
  const redChannel = scratchColor.r;
  const greenChannel = scratchColor.g;
  const blueChannel = scratchColor.b;

  const verticesPerOrbit = segmentsPerOrbit * 2;
  const baseVertexOffset = orbitSlot * verticesPerOrbit;
  let cumulativeDistance = 0;

  // compute starting point: -hyperbolicBound for open hyperbolas, angle 0 for closed ellipses
  const initialLocalX = isInterstellar
    ? focusOffset - Math.cosh(-hyperbolicBound) * semiMajorAxis
    : semiMajorAxis - focusOffset;
  const initialLocalY = isInterstellar ? Math.sinh(-hyperbolicBound) * semiMinorAxis : 0;
  let previousX = initialLocalX * cosRotation - initialLocalY * sinRotation;
  let previousY = initialLocalX * sinRotation + initialLocalY * cosRotation;

  for (let segmentIndex = 0; segmentIndex < segmentsPerOrbit; segmentIndex++) {
    const startProgress = segmentIndex / segmentsPerOrbit;
    const endProgress = (segmentIndex + 1) / segmentsPerOrbit;
    let localX: number;
    let localY: number;

    if (isInterstellar) {
      const anomaly = -hyperbolicBound + endProgress * hyperbolicBound * 2;
      localX = focusOffset - Math.cosh(anomaly) * semiMajorAxis;
      localY = Math.sinh(anomaly) * semiMinorAxis;
    } else {
      const endAngle = endProgress * Math.PI * 2;
      localX = Math.cos(endAngle) * semiMajorAxis - focusOffset;
      localY = Math.sin(endAngle) * semiMinorAxis;
    }

    const currentX = localX * cosRotation - localY * sinRotation;
    const currentY = localX * sinRotation + localY * cosRotation;

    const deltaX = currentX - previousX;
    const deltaY = currentY - previousY;
    const nextCumulativeDistance =
      cumulativeDistance + Math.sqrt(deltaX * deltaX + deltaY * deltaY);

    const startVertexIndex = baseVertexOffset + segmentIndex * 2;
    const startPositionIndex = startVertexIndex * POSITION_STRIDE;
    const startColorIndex = startVertexIndex * COLOR_STRIDE;
    const endVertexIndex = startVertexIndex + 1;
    const endPositionIndex = endVertexIndex * POSITION_STRIDE;
    const endColorIndex = endVertexIndex * COLOR_STRIDE;

    // bake spatial endpoint fade into alpha for open interstellar hyperbolic trajectories
    const startAlpha = isInterstellar ? computeInterstellarEdgeFade(startProgress) : 1;
    const endAlpha = isInterstellar ? computeInterstellarEdgeFade(endProgress) : 1;

    // write segment start vertex
    sourcePositions[startPositionIndex] = previousX;
    sourcePositions[startPositionIndex + 1] = previousY;
    sourcePositions[startPositionIndex + 2] = 0;
    sourceColors[startColorIndex] = redChannel;
    sourceColors[startColorIndex + 1] = greenChannel;
    sourceColors[startColorIndex + 2] = blueChannel;
    sourceColors[startColorIndex + 3] = startAlpha;
    sourceLineDistances[startVertexIndex] = cumulativeDistance;

    // write segment end vertex
    sourcePositions[endPositionIndex] = currentX;
    sourcePositions[endPositionIndex + 1] = currentY;
    sourcePositions[endPositionIndex + 2] = 0;
    sourceColors[endColorIndex] = redChannel;
    sourceColors[endColorIndex + 1] = greenChannel;
    sourceColors[endColorIndex + 2] = blueChannel;
    sourceColors[endColorIndex + 3] = endAlpha;
    sourceLineDistances[endVertexIndex] = nextCumulativeDistance;

    previousX = currentX;
    previousY = currentY;
    cumulativeDistance = nextCumulativeDistance;
  }
}

/**
 * Writes a Comet's short forward-predicted Newtonian arc into pre-allocated typed arrays
 *
 * Integrates the Comet forward under Sun and active planet gravity relative to the Sun,
 * applying smoothstep head/tip fading and collapsing any segments past an early impact.
 * @param planet - Comet celestial body whose predicted arc is written
 * @param allBodies - Full celestial body array containing the Sun and planets
 * @param annihilatedPlanets - Set of annihilated planet indices excluded from gravity
 * @param orbitSlot - Contiguous slot index within the merged arrays
 * @param segmentsPerOrbit - Number of line segments allocated for this orbit slot
 * @param defaultColor - Fallback color when the body omits an explicit color
 * @param sourcePositions - Pre-allocated Float32Array storing XYZ segment vertices
 * @param sourceColors - Pre-allocated Float32Array storing RGBA vertex colors
 * @param sourceLineDistances - Pre-allocated Float32Array storing cumulative arc distances
 */
function writeCometPredictedArcToBuffers(
  planet: CelestialBodyData,
  allBodies: CelestialBodyData[],
  annihilatedPlanets: Set<number>,
  orbitSlot: number,
  segmentsPerOrbit: number,
  defaultColor: Color | string,
  sourcePositions: Float32Array,
  sourceColors: Float32Array,
  sourceLineDistances: Float32Array,
): void {
  const arcPointsXY = ensureCometArcScratchpad(segmentsPerOrbit);
  const validSegments = predictCometTrajectory(
    planet,
    allBodies,
    annihilatedPlanets,
    segmentsPerOrbit,
    PLANETS_ORBIT_LINE_COMET_PREDICTION_DURATION_SECONDS,
    arcPointsXY,
  );

  scratchColor.set(planet.color || defaultColor);
  const redChannel = scratchColor.r;
  const greenChannel = scratchColor.g;
  const blueChannel = scratchColor.b;

  const verticesPerOrbit = segmentsPerOrbit * 2;
  const baseVertexOffset = orbitSlot * verticesPerOrbit;
  let cumulativeDistance = 0;

  const lastValidIndex = Math.max(0, validSegments) * 2;
  const fallbackX = arcPointsXY[lastValidIndex] ?? 0;
  const fallbackY = arcPointsXY[lastValidIndex + 1] ?? 0;

  for (let segmentIndex = 0; segmentIndex < segmentsPerOrbit; segmentIndex++) {
    const startVertexIndex = baseVertexOffset + segmentIndex * 2;
    const startPositionIndex = startVertexIndex * POSITION_STRIDE;
    const startColorIndex = startVertexIndex * COLOR_STRIDE;
    const endVertexIndex = startVertexIndex + 1;
    const endPositionIndex = endVertexIndex * POSITION_STRIDE;
    const endColorIndex = endVertexIndex * COLOR_STRIDE;

    if (segmentIndex >= validSegments) {
      // collapse unused segments past an early impact to zero length and zero alpha
      sourcePositions[startPositionIndex] = fallbackX;
      sourcePositions[startPositionIndex + 1] = fallbackY;
      sourcePositions[startPositionIndex + 2] = 0;
      sourceColors[startColorIndex] = redChannel;
      sourceColors[startColorIndex + 1] = greenChannel;
      sourceColors[startColorIndex + 2] = blueChannel;
      sourceColors[startColorIndex + 3] = 0;
      sourceLineDistances[startVertexIndex] = cumulativeDistance;

      sourcePositions[endPositionIndex] = fallbackX;
      sourcePositions[endPositionIndex + 1] = fallbackY;
      sourcePositions[endPositionIndex + 2] = 0;
      sourceColors[endColorIndex] = redChannel;
      sourceColors[endColorIndex + 1] = greenChannel;
      sourceColors[endColorIndex + 2] = blueChannel;
      sourceColors[endColorIndex + 3] = 0;
      sourceLineDistances[endVertexIndex] = cumulativeDistance;
      continue;
    }

    const startOffset = segmentIndex * 2;
    const endOffset = (segmentIndex + 1) * 2;
    const previousX = arcPointsXY[startOffset];
    const previousY = arcPointsXY[startOffset + 1];
    const currentX = arcPointsXY[endOffset];
    const currentY = arcPointsXY[endOffset + 1];

    const deltaX = currentX - previousX;
    const deltaY = currentY - previousY;
    const nextCumulativeDistance =
      cumulativeDistance + Math.sqrt(deltaX * deltaX + deltaY * deltaY);

    const startAlpha = computeCometArcFade(segmentIndex / segmentsPerOrbit);
    const endAlpha = computeCometArcFade((segmentIndex + 1) / segmentsPerOrbit);

    sourcePositions[startPositionIndex] = previousX;
    sourcePositions[startPositionIndex + 1] = previousY;
    sourcePositions[startPositionIndex + 2] = 0;
    sourceColors[startColorIndex] = redChannel;
    sourceColors[startColorIndex + 1] = greenChannel;
    sourceColors[startColorIndex + 2] = blueChannel;
    sourceColors[startColorIndex + 3] = startAlpha;
    sourceLineDistances[startVertexIndex] = cumulativeDistance;

    sourcePositions[endPositionIndex] = currentX;
    sourcePositions[endPositionIndex + 1] = currentY;
    sourcePositions[endPositionIndex + 2] = 0;
    sourceColors[endColorIndex] = redChannel;
    sourceColors[endColorIndex + 1] = greenChannel;
    sourceColors[endColorIndex + 2] = blueChannel;
    sourceColors[endColorIndex + 3] = endAlpha;
    sourceLineDistances[endVertexIndex] = nextCumulativeDistance;

    cumulativeDistance = nextCumulativeDistance;
  }
}

/**
 * Builds pre-allocated merged LineSegments buffers for all non-sun celestial body orbits
 *
 * Stores immutable source arrays alongside active GPU buffers so annihilated orbits
 * can be compacted out in place without reallocating typed arrays. Comets receive
 * short forward-predicted Newtonian arcs instead of static full ellipses.
 * @param planets - Celestial body definitions for the current level
 * @param defaultColor - Fallback CSS color string used when a body has no explicit color
 * @param segmentsPerOrbit - Number of line segments approximating each orbit or predicted arc
 * @param annihilatedPlanets - Optional set of annihilated planet indices excluded from Comet gravity
 */
export function buildOrbitLinesBufferData(
  planets: CelestialBodyData[],
  defaultColor: Color | string,
  segmentsPerOrbit: number = PLANETS_ORBIT_LINE_SEGMENTS,
  annihilatedPlanets?: Set<number>,
): OrbitLinesBufferData {
  const planetIndices: number[] = [];
  for (let index = 0; index < planets.length; index++) {
    if (!planets[index].isSun) {
      planetIndices.push(index);
    }
  }

  const orbitCount = planetIndices.length;
  const verticesPerOrbit = segmentsPerOrbit * 2;
  const totalVertexCount = orbitCount * verticesPerOrbit;

  const sourcePositions = new Float32Array(totalVertexCount * POSITION_STRIDE);
  const sourceColors = new Float32Array(totalVertexCount * COLOR_STRIDE);
  const sourceLineDistances = new Float32Array(totalVertexCount);
  const effectiveAnnihilatedPlanets = annihilatedPlanets ?? emptyAnnihilatedSet;

  for (let orbitSlot = 0; orbitSlot < orbitCount; orbitSlot++) {
    const body = planets[planetIndices[orbitSlot]];
    if (body.isComet) {
      writeCometPredictedArcToBuffers(
        body,
        planets,
        effectiveAnnihilatedPlanets,
        orbitSlot,
        segmentsPerOrbit,
        defaultColor,
        sourcePositions,
        sourceColors,
        sourceLineDistances,
      );
    } else {
      writeOrbitVerticesToBuffers(
        body,
        orbitSlot,
        segmentsPerOrbit,
        defaultColor,
        sourcePositions,
        sourceColors,
        sourceLineDistances,
      );
    }
  }

  // initialize active GPU buffers with the full set of orbits
  const positions = new Float32Array(sourcePositions);
  const colors = new Float32Array(sourceColors);
  const lineDistances = new Float32Array(sourceLineDistances);

  return {
    planetIndices,
    verticesPerOrbit,
    segmentsPerOrbit,
    defaultColor,
    sourcePositions,
    sourceColors,
    sourceLineDistances,
    positions,
    colors,
    lineDistances,
    initialVertexCount: totalVertexCount,
  };
}

/**
 * Compacts all non-annihilated and non-dormant orbit slices into the pre-allocated active buffers
 *
 * Reuses the existing Float32Array instances in place to avoid garbage collection pressure.
 * @param bufferData - Pre-allocated source and active merged orbit buffers
 * @param annihilatedPlanets - Set of planet indices whose orbits must be excluded
 * @param planets - Optional celestial body array used to exclude dormant interstellar Comets
 * @param orbitFadeFactors - Optional per-slot temporal fade multipliers in range [0, 1]
 */
export function rebuildActiveOrbitLinesBuffer(
  bufferData: OrbitLinesBufferData,
  annihilatedPlanets: Set<number>,
  planets?: CelestialBodyData[],
  orbitFadeFactors?: Float32Array | null,
): number {
  const {
    planetIndices,
    verticesPerOrbit,
    sourcePositions,
    sourceColors,
    sourceLineDistances,
    positions,
    colors,
    lineDistances,
  } = bufferData;
  const positionFloatsPerOrbit = verticesPerOrbit * POSITION_STRIDE;
  const colorFloatsPerOrbit = verticesPerOrbit * COLOR_STRIDE;
  let activeOrbitCount = 0;

  for (let orbitSlot = 0; orbitSlot < planetIndices.length; orbitSlot++) {
    const planetIndex = planetIndices[orbitSlot];
    const fadeFactor = orbitFadeFactors ? orbitFadeFactors[orbitSlot] : 1;
    // when fade factors are tracked, keep Annihilated or dormant orbits drawn until fully faded out
    const isExcluded = orbitFadeFactors
      ? fadeFactor <= 0
      : annihilatedPlanets.has(planetIndex) || planets?.[planetIndex]?.isDormant === true;
    if (isExcluded) {
      continue;
    }

    const sourcePositionStart = orbitSlot * positionFloatsPerOrbit;
    const targetPositionStart = activeOrbitCount * positionFloatsPerOrbit;
    positions.set(
      sourcePositions.subarray(sourcePositionStart, sourcePositionStart + positionFloatsPerOrbit),
      targetPositionStart,
    );

    const sourceColorStart = orbitSlot * colorFloatsPerOrbit;
    const targetColorStart = activeOrbitCount * colorFloatsPerOrbit;
    if (fadeFactor >= 1) {
      // bulk copy from immutable source when fully visible
      colors.set(
        sourceColors.subarray(sourceColorStart, sourceColorStart + colorFloatsPerOrbit),
        targetColorStart,
      );
    } else {
      // multiply alpha in place on the active buffer without mutating sourceColors
      for (let vertexIndex = 0; vertexIndex < verticesPerOrbit; vertexIndex++) {
        const sourceOffset = sourceColorStart + vertexIndex * COLOR_STRIDE;
        const targetOffset = targetColorStart + vertexIndex * COLOR_STRIDE;
        colors[targetOffset] = sourceColors[sourceOffset];
        colors[targetOffset + 1] = sourceColors[sourceOffset + 1];
        colors[targetOffset + 2] = sourceColors[sourceOffset + 2];
        colors[targetOffset + 3] = sourceColors[sourceOffset + 3] * fadeFactor;
      }
    }

    const sourceDistanceStart = orbitSlot * verticesPerOrbit;
    const targetDistanceStart = activeOrbitCount * verticesPerOrbit;
    lineDistances.set(
      sourceLineDistances.subarray(sourceDistanceStart, sourceDistanceStart + verticesPerOrbit),
      targetDistanceStart,
    );

    activeOrbitCount++;
  }

  return activeOrbitCount * verticesPerOrbit;
}

/**
 * Synchronizes the merged orbit lines BufferGeometry with annihilated planet state at ~15 Hz
 *
 * Skips buffer compaction entirely when the annihilatedPlanets Set reference has not changed.
 * @param props - Hook properties containing system data, pre-allocated buffers, and geometry
 */
export function useOrbitLinesEffects({
  systemData,
  bufferData,
  geometry,
}: UseOrbitLinesEffectsProps) {
  const resetCounter = useGameStore((state) => state.resetCounter);
  // start at phase 1 so ~15 Hz orbit line updates stay staggered from culling and 30 Hz background drift
  const frameCountRef = useRef(1);
  const lastAnnihilatedSetRef = useRef<Set<number> | null>(null);
  const lastOrbitVersionsRef = useRef<Int32Array | null>(null);
  const lastDormantFlagsRef = useRef<Int32Array | null>(null);
  const orbitFadeFactorsRef = useRef<Float32Array | null>(null);
  const accumulatedDeltaRef = useRef(0);

  // clear cached references and pre-allocate per-slot tracking arrays when buffers mount
  useEffect(() => {
    lastAnnihilatedSetRef.current = null;
    accumulatedDeltaRef.current = 0;
    if (bufferData) {
      const orbitCount = bufferData.planetIndices.length;
      const orbitVersions = new Int32Array(orbitCount);
      const dormantFlags = new Int32Array(orbitCount);
      const orbitFadeFactors = new Float32Array(orbitCount);
      const planets = systemData?.planets;
      if (planets) {
        for (let orbitSlot = 0; orbitSlot < orbitCount; orbitSlot++) {
          const planet = planets[bufferData.planetIndices[orbitSlot]];
          orbitVersions[orbitSlot] = planet?.orbitVersion ?? 0;
          dormantFlags[orbitSlot] = planet?.isDormant ? 1 : 0;
          // start dormant interstellar Comets hidden while active initial passes show immediately
          orbitFadeFactors[orbitSlot] = planet?.isInterstellar && planet.isDormant ? 0 : 1;
        }
      } else {
        orbitFadeFactors.fill(1);
      }
      lastOrbitVersionsRef.current = orbitVersions;
      lastDormantFlagsRef.current = dormantFlags;
      orbitFadeFactorsRef.current = orbitFadeFactors;
    } else {
      lastOrbitVersionsRef.current = null;
      lastDormantFlagsRef.current = null;
      orbitFadeFactorsRef.current = null;
    }
  }, [bufferData, systemData]);

  useFrame((_state, delta) => {
    // accumulate frame delta before throttling so fade speed matches wall-clock time
    accumulatedDeltaRef.current += Math.min(delta, 0.1);
    frameCountRef.current++;
    if (frameCountRef.current % 4 !== 0) {
      return; // ~15 Hz throttle
    }

    const elapsedDelta = accumulatedDeltaRef.current;
    accumulatedDeltaRef.current = 0;

    if (!systemData || systemData.counter !== resetCounter || !bufferData || !geometry) {
      return;
    }

    const storeState = useGameStore.getState();
    const annihilatedPlanets = storeState.annihilatedPlanets;
    const isPaused = Boolean(
      storeState.isLoadingLevel ||
        storeState.settingsMenuOpen ||
        storeState.privacyMenuOpen ||
        storeState.creditsMenuOpen,
    );
    const planets = systemData.planets;
    const lastOrbitVersions = lastOrbitVersionsRef.current;
    const lastDormantFlags = lastDormantFlagsRef.current;
    const orbitFadeFactors = orbitFadeFactorsRef.current;
    const planetFadeStep =
      PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS > 0
        ? elapsedDelta / PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS
        : 1;
    const interstellarFadeStep =
      PLANETS_ORBIT_LINE_INTERSTELLAR_FADE_DURATION_SECONDS > 0
        ? elapsedDelta / PLANETS_ORBIT_LINE_INTERSTELLAR_FADE_DURATION_SECONDS
        : 1;
    let needsCompaction = annihilatedPlanets !== lastAnnihilatedSetRef.current;

    // detect hyperbolic pass replacements, dormancy transitions, Comet arc refreshes, and fades
    if (lastOrbitVersions && lastDormantFlags) {
      for (let orbitSlot = 0; orbitSlot < bufferData.planetIndices.length; orbitSlot++) {
        const planetIndex = bufferData.planetIndices[orbitSlot];
        const planet = planets[planetIndex];
        if (!planet) {
          continue;
        }
        const isAnnihilated = annihilatedPlanets.has(planetIndex);
        const currentVersion = planet.orbitVersion ?? 0;
        const versionChanged = currentVersion !== lastOrbitVersions[orbitSlot];
        const shouldRefreshCometArc =
          planet.isComet === true &&
          !isAnnihilated &&
          !planet.isDormant &&
          (versionChanged || (!isPaused && storeState.gameStarted));

        if (shouldRefreshCometArc) {
          writeCometPredictedArcToBuffers(
            planet,
            planets,
            annihilatedPlanets,
            orbitSlot,
            bufferData.segmentsPerOrbit,
            bufferData.defaultColor,
            bufferData.sourcePositions,
            bufferData.sourceColors,
            bufferData.sourceLineDistances,
          );
          needsCompaction = true;
        } else if (versionChanged) {
          if (planet.isComet) {
            writeCometPredictedArcToBuffers(
              planet,
              planets,
              annihilatedPlanets,
              orbitSlot,
              bufferData.segmentsPerOrbit,
              bufferData.defaultColor,
              bufferData.sourcePositions,
              bufferData.sourceColors,
              bufferData.sourceLineDistances,
            );
          } else {
            writeOrbitVerticesToBuffers(
              planet,
              orbitSlot,
              bufferData.segmentsPerOrbit,
              bufferData.defaultColor,
              bufferData.sourcePositions,
              bufferData.sourceColors,
              bufferData.sourceLineDistances,
            );
          }
          needsCompaction = true;
        }

        if (versionChanged) {
          lastOrbitVersions[orbitSlot] = currentVersion;
          // reset temporal fade on a new interstellar pass so it fades in smoothly
          if (planet.isInterstellar && orbitFadeFactors) {
            orbitFadeFactors[orbitSlot] = 0;
          }
          needsCompaction = true;
        }
        const currentDormantFlag = planet.isDormant ? 1 : 0;
        if (currentDormantFlag !== lastDormantFlags[orbitSlot]) {
          lastDormantFlags[orbitSlot] = currentDormantFlag;
          needsCompaction = true;
        }
        if (orbitFadeFactors && !isPaused) {
          const isDormantInterstellar = planet.isInterstellar === true && planet.isDormant === true;
          const targetFade = isAnnihilated || isDormantInterstellar ? 0 : 1;
          const currentFade = orbitFadeFactors[orbitSlot];
          if (currentFade !== targetFade) {
            const fadeStep = planet.isInterstellar ? interstellarFadeStep : planetFadeStep;
            const nextFade =
              currentFade < targetFade
                ? Math.min(1, currentFade + fadeStep)
                : Math.max(0, currentFade - fadeStep);
            orbitFadeFactors[orbitSlot] = nextFade;
            needsCompaction = true;
          }
        }
      }
    }

    // skip compaction when nothing changed since the previous 15 Hz check
    if (!needsCompaction) {
      return;
    }
    lastAnnihilatedSetRef.current = annihilatedPlanets;

    const activeVertexCount = rebuildActiveOrbitLinesBuffer(
      bufferData,
      annihilatedPlanets,
      planets,
      orbitFadeFactors,
    );
    geometry.setDrawRange(0, activeVertexCount);

    const positionAttribute = geometry.getAttribute('position');
    if (positionAttribute) {
      positionAttribute.needsUpdate = true;
    }
    const colorAttribute = geometry.getAttribute('color');
    if (colorAttribute) {
      colorAttribute.needsUpdate = true;
    }
    const lineDistanceAttribute = geometry.getAttribute('lineDistance');
    if (lineDistanceAttribute) {
      lineDistanceAttribute.needsUpdate = true;
    }
  });
}
