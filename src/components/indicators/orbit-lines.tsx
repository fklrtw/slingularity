import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry } from 'three';
import { APP_SUN_POS } from '../../app.config';
import {
  PLANETS_ORBIT_LINE_DASH_SIZE,
  PLANETS_ORBIT_LINE_GAP_SIZE,
  PLANETS_ORBIT_LINE_OPACITY,
  PLANETS_ORBIT_LINE_SEGMENTS,
} from '../../entities/planet.config';
import type { SystemRefData } from '../../entities/solar-system';
import {
  buildOrbitLinesBufferData,
  useOrbitLinesEffects,
} from '../../hooks/use-orbit-lines-effects';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { useGameStore } from '../../store';

interface OrbitLinesProps {
  systemData: SystemRefData;
}

/**
 * OrbitLines component
 *
 * Renders the elliptical orbital paths for all active planets and Comets in a
 * single merged dashed LineSegments draw call using per-vertex colors.
 * Delegates ~15 Hz annihilation compaction to useOrbitLinesEffects.
 * @param props - Solar system data for the current level
 */
export function OrbitLines({ systemData }: OrbitLinesProps) {
  const resetCounter = useGameStore((state) => state.resetCounter);
  const { themePrimaryDim } = useThemeColors();

  // pre-allocate merged source and active GPU buffers once per level reset
  const bufferData = useMemo(() => {
    if (!systemData || systemData.counter !== resetCounter) {
      return null;
    }
    return buildOrbitLinesBufferData(
      systemData.planets,
      themePrimaryDim,
      PLANETS_ORBIT_LINE_SEGMENTS,
    );
  }, [systemData, resetCounter, themePrimaryDim]);

  // bind the active typed arrays to a single shared BufferGeometry
  const geometry = useMemo(() => {
    if (!bufferData) {
      return null;
    }
    const mergedGeometry = new BufferGeometry();
    mergedGeometry.setAttribute('position', new BufferAttribute(bufferData.positions, 3));
    mergedGeometry.setAttribute('color', new BufferAttribute(bufferData.colors, 4));
    mergedGeometry.setAttribute('lineDistance', new BufferAttribute(bufferData.lineDistances, 1));
    mergedGeometry.setDrawRange(0, bufferData.initialVertexCount);
    return mergedGeometry;
  }, [bufferData]);

  // dispose previous level geometry to avoid leaking GPU buffers across restarts
  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  useOrbitLinesEffects({
    systemData,
    bufferData,
    geometry,
  });

  if (!bufferData || !geometry) {
    return null;
  }

  return (
    <lineSegments
      name="orbit-lines"
      position={APP_SUN_POS}
      geometry={geometry}
      frustumCulled={false}
      matrixAutoUpdate={false}
    >
      <lineDashedMaterial
        vertexColors
        transparent
        opacity={PLANETS_ORBIT_LINE_OPACITY}
        dashSize={PLANETS_ORBIT_LINE_DASH_SIZE}
        gapSize={PLANETS_ORBIT_LINE_GAP_SIZE}
        depthWrite={false}
      />
    </lineSegments>
  );
}
