/* biome-ignore-all lint/suspicious/noExplicitAny: Three.js buffer geometry ref typing */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { type BufferGeometry, Color, type LineSegments } from 'three';
import { PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS } from '../../entities/planet.config';
import type { SystemRefData } from '../../entities/solar-system';
import { SOLAR_SYSTEM_DT_MAX } from '../../entities/solar-system.config';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { useGameStore } from '../../store';

interface TargetLinesProps {
  systemData: SystemRefData;
}

interface TrackedTargetSegment {
  fromPlanetIndex: number;
  toPlanetIndex: number | null;
  startX: number;
  startY: number;
  startZ: number;
  endX: number;
  endY: number;
  endZ: number;
  opacity: number;
}

/**
 * TargetLines component
 *
 * Renders dashed lines connecting consecutive active elements in the system.
 * Guides the player through the mission sequence (Planet N -> Planet N+1 -> Portal)
 * and smoothly fades out retired segments when planets or the target portal are Annihilated.
 * Optimized with pre-allocated Float32Arrays and zero react re-renders during active flight.
 * @param props - Solar system data for the current level
 */
export function TargetLines({ systemData }: TargetLinesProps) {
  const resetCounter = useGameStore((s) => s.resetCounter);
  const { themePrimary } = useThemeColors();
  const geomRef = useRef<BufferGeometry>(null);
  const lineSegmentsRef = useRef<LineSegments>(null);
  const trackedSegmentsRef = useRef<Map<string, TrackedTargetSegment>>(new Map());
  const activeKeysRef = useRef<Set<string>>(new Set());
  const scratchColorRef = useRef(new Color());

  const planets = systemData?.planets || [];
  // reserve space for both active segments and simultaneously fading retired segments
  const maxConnections = Math.max(1, planets.length * 2);

  // pre-allocate position, RGBA vertex color, and lineDistance buffers once per level reset
  const positionArray = useMemo(() => {
    return new Float32Array(maxConnections * 2 * 3);
  }, [maxConnections]);
  const colorArray = useMemo(() => {
    return new Float32Array(maxConnections * 2 * 4);
  }, [maxConnections]);
  const lineDistanceArray = useMemo(() => {
    return new Float32Array(maxConnections * 2);
  }, [maxConnections]);

  // clear tracked fading segments whenever the level resets
  useEffect(() => {
    if (resetCounter >= 0) {
      trackedSegmentsRef.current.clear();
    }
  }, [resetCounter]);

  useFrame((_state, delta) => {
    if (!geomRef.current) {
      return;
    }
    if (!systemData || systemData.counter !== resetCounter) {
      return;
    }

    const {
      annihilatedPlanets,
      isPortalAnnihilated,
      portalPosition,
      isLoadingLevel,
      settingsMenuOpen,
      privacyMenuOpen,
      creditsMenuOpen,
    } = useGameStore.getState();

    const isPaused = Boolean(
      isLoadingLevel || settingsMenuOpen || privacyMenuOpen || creditsMenuOpen,
    );
    const fadeStep =
      PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS > 0
        ? Math.min(delta, SOLAR_SYSTEM_DT_MAX) / PLANETS_ORBIT_LINE_FADE_DURATION_SECONDS
        : 1;

    const trackedSegments = trackedSegmentsRef.current;
    const activeKeys = activeKeysRef.current;
    activeKeys.clear();

    let lastActivePlanet = null;
    let lastActivePlanetIndex = -1;

    // register active planet-to-planet segments at full opacity
    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      if (p.isPlanet && !annihilatedPlanets.has(i)) {
        if (lastActivePlanet) {
          const segmentKey = `${lastActivePlanetIndex}->${i}`;
          activeKeys.add(segmentKey);
          const existing = trackedSegments.get(segmentKey);
          if (existing) {
            existing.startX = lastActivePlanet.position.x;
            existing.startY = lastActivePlanet.position.y;
            existing.startZ = lastActivePlanet.position.z;
            existing.endX = p.position.x;
            existing.endY = p.position.y;
            existing.endZ = p.position.z;
            existing.opacity = 1;
          } else {
            trackedSegments.set(segmentKey, {
              fromPlanetIndex: lastActivePlanetIndex,
              toPlanetIndex: i,
              startX: lastActivePlanet.position.x,
              startY: lastActivePlanet.position.y,
              startZ: lastActivePlanet.position.z,
              endX: p.position.x,
              endY: p.position.y,
              endZ: p.position.z,
              opacity: 1,
            });
          }
        }
        lastActivePlanet = p;
        lastActivePlanetIndex = i;
      }
    }

    // register active final-planet-to-portal segment
    if (lastActivePlanet && portalPosition && !isPortalAnnihilated) {
      const portalKey = `${lastActivePlanetIndex}->portal`;
      activeKeys.add(portalKey);
      const existing = trackedSegments.get(portalKey);
      if (existing) {
        existing.startX = lastActivePlanet.position.x;
        existing.startY = lastActivePlanet.position.y;
        existing.startZ = lastActivePlanet.position.z;
        existing.endX = portalPosition.x;
        existing.endY = portalPosition.y;
        existing.endZ = portalPosition.z;
        existing.opacity = 1;
      } else {
        trackedSegments.set(portalKey, {
          fromPlanetIndex: lastActivePlanetIndex,
          toPlanetIndex: null,
          startX: lastActivePlanet.position.x,
          startY: lastActivePlanet.position.y,
          startZ: lastActivePlanet.position.z,
          endX: portalPosition.x,
          endY: portalPosition.y,
          endZ: portalPosition.z,
          opacity: 1,
        });
      }
    }

    // fade out retired segments while keeping any still-active endpoint attached
    for (const [segmentKey, segment] of trackedSegments) {
      if (activeKeys.has(segmentKey)) {
        continue;
      }

      const startPlanet = planets[segment.fromPlanetIndex];
      if (startPlanet && !annihilatedPlanets.has(segment.fromPlanetIndex)) {
        segment.startX = startPlanet.position.x;
        segment.startY = startPlanet.position.y;
        segment.startZ = startPlanet.position.z;
      }
      if (segment.toPlanetIndex !== null) {
        const endPlanet = planets[segment.toPlanetIndex];
        if (endPlanet && !annihilatedPlanets.has(segment.toPlanetIndex)) {
          segment.endX = endPlanet.position.x;
          segment.endY = endPlanet.position.y;
          segment.endZ = endPlanet.position.z;
        }
      }

      if (!isPaused) {
        segment.opacity = Math.max(0, segment.opacity - fadeStep);
      }
      if (segment.opacity <= 0) {
        trackedSegments.delete(segmentKey);
      }
    }

    // write all active and fading segments into the pre-allocated GPU buffers
    scratchColorRef.current.set(themePrimary);
    const redChannel = scratchColorRef.current.r;
    const greenChannel = scratchColorRef.current.g;
    const blueChannel = scratchColorRef.current.b;

    let connectionCount = 0;
    for (const segment of trackedSegments.values()) {
      if (connectionCount >= maxConnections) {
        break;
      }
      const posIdx = connectionCount * 6;
      positionArray[posIdx] = segment.startX;
      positionArray[posIdx + 1] = segment.startY;
      positionArray[posIdx + 2] = segment.startZ;
      positionArray[posIdx + 3] = segment.endX;
      positionArray[posIdx + 4] = segment.endY;
      positionArray[posIdx + 5] = segment.endZ;

      // write per-segment line distances in place to avoid computeLineDistances() allocations
      const distanceIdx = connectionCount * 2;
      const segmentLength = Math.hypot(
        segment.endX - segment.startX,
        segment.endY - segment.startY,
        segment.endZ - segment.startZ,
      );
      lineDistanceArray[distanceIdx] = 0;
      lineDistanceArray[distanceIdx + 1] = segmentLength;

      const colorIdx = connectionCount * 8;
      colorArray[colorIdx] = redChannel;
      colorArray[colorIdx + 1] = greenChannel;
      colorArray[colorIdx + 2] = blueChannel;
      colorArray[colorIdx + 3] = segment.opacity;
      colorArray[colorIdx + 4] = redChannel;
      colorArray[colorIdx + 5] = greenChannel;
      colorArray[colorIdx + 6] = blueChannel;
      colorArray[colorIdx + 7] = segment.opacity;

      connectionCount++;
    }

    const geom = geomRef.current;
    if (!geom) {
      return;
    }

    // expose positions, colors, and counts for unit tests
    (geom as any)._testPositions = positionArray;
    (geom as any)._testColors = colorArray;
    (geom as any)._testConnectionCount = connectionCount;

    // defensive checks for testing and non-WebGL environments
    if (typeof geom.getAttribute === 'function') {
      const posAttr = geom.getAttribute('position');
      if (posAttr) {
        posAttr.needsUpdate = true;
      }
      const colorAttr = geom.getAttribute('color');
      if (colorAttr) {
        colorAttr.needsUpdate = true;
      }
      const lineDistanceAttr = geom.getAttribute('lineDistance');
      if (lineDistanceAttr) {
        lineDistanceAttr.needsUpdate = true;
      }
    }
    if (typeof geom.setDrawRange === 'function') {
      geom.setDrawRange(0, connectionCount * 2);
    }
  });

  if (!systemData || systemData.counter !== resetCounter) {
    return null;
  }

  return (
    <lineSegments
      name="target-lines"
      ref={lineSegmentsRef}
      frustumCulled={false}
      matrixAutoUpdate={false}
    >
      <bufferGeometry ref={geomRef}>
        <bufferAttribute attach="attributes-position" args={[positionArray, 3]} />
        <bufferAttribute attach="attributes-color" args={[colorArray, 4]} />
        <bufferAttribute attach="attributes-lineDistance" args={[lineDistanceArray, 1]} />
      </bufferGeometry>
      <lineDashedMaterial
        vertexColors
        dashSize={2}
        gapSize={2}
        transparent
        opacity={0.3}
        depthWrite={false}
      />
    </lineSegments>
  );
}
