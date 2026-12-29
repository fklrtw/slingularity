/**
 * 3D overlay rendering the Demo Player's planned trajectory, release point, and target ring.
 * Made with the help of Gemini.
 */
import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useMemo, useRef } from 'react';
import { type BufferGeometry, DoubleSide, type Group, type LineSegments, type Mesh } from 'three';
import type { SystemRefData } from '../../entities/solar-system';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { DEMO_PLAYER_TRAJECTORY_MAX_POINTS } from '../../physics/demo-player.config';
import { useGameStore } from '../../store';

/**
 * Properties for the DemoTrajectoryOverlay component
 */
export interface DemoTrajectoryOverlayProps {
  /** shared solar system reference holding the active Demo Player plan */
  systemRef: React.RefObject<SystemRefData>;
}

/**
 * Renders the Demo Player's planned flight path and release/target ring markers
 *
 * Updates vertex buffers and marker positions imperatively inside useFrame with zero
 * React re-renders. Hides immediately when Demo Player or the trajectory overlay is off.
 * @param props - shared solar system ref
 */
export function DemoTrajectoryOverlay({ systemRef }: DemoTrajectoryOverlayProps) {
  const { demoTrajectoryLine, demoReleaseMarker } = useThemeColors();
  const groupRef = useRef<Group>(null);
  const geometryRef = useRef<BufferGeometry>(null);
  const lineSegmentsRef = useRef<LineSegments>(null);
  const releaseMarkerRef = useRef<Mesh>(null);
  const targetMarkerRef = useRef<Mesh>(null);

  // pre-allocate line segment pairs and cumulative line distances for LineDashedMaterial
  const segmentPositions = useMemo(() => {
    const maxSegmentCount = Math.max(1, DEMO_PLAYER_TRAJECTORY_MAX_POINTS - 1);
    return new Float32Array(maxSegmentCount * 2 * 3);
  }, []);
  const segmentLineDistances = useMemo(() => {
    const maxSegmentCount = Math.max(1, DEMO_PLAYER_TRAJECTORY_MAX_POINTS - 1);
    return new Float32Array(maxSegmentCount * 2);
  }, []);

  useFrame(() => {
    const group = groupRef.current;
    if (!group) {
      return;
    }

    const storeState = useGameStore.getState();
    const demoSettings = storeState.settings.demoPlayer;
    const plan = systemRef.current?.demoPlan;

    if (
      !demoSettings.enabled ||
      !demoSettings.showTrajectory ||
      !plan?.active ||
      plan.trajectoryPointCount < 2 ||
      !storeState.gameStarted ||
      storeState.levelFinished ||
      storeState.gameOver
    ) {
      group.visible = false;
      return;
    }

    group.visible = true;

    const pointCount = Math.min(plan.trajectoryPointCount, DEMO_PLAYER_TRAJECTORY_MAX_POINTS);
    const sourcePoints = plan.trajectoryPoints;
    const segmentCount = Math.max(0, pointCount - 1);

    let cumulativeDistance = 0;
    for (let segmentIndex = 0; segmentIndex < segmentCount; segmentIndex++) {
      const startSourceOffset = segmentIndex * 3;
      const endSourceOffset = startSourceOffset + 3;
      const writeOffset = segmentIndex * 6;
      const startX = sourcePoints[startSourceOffset];
      const startY = sourcePoints[startSourceOffset + 1];
      const startZ = sourcePoints[startSourceOffset + 2];
      const endX = sourcePoints[endSourceOffset];
      const endY = sourcePoints[endSourceOffset + 1];
      const endZ = sourcePoints[endSourceOffset + 2];

      segmentPositions[writeOffset] = startX;
      segmentPositions[writeOffset + 1] = startY;
      segmentPositions[writeOffset + 2] = startZ;
      segmentPositions[writeOffset + 3] = endX;
      segmentPositions[writeOffset + 4] = endY;
      segmentPositions[writeOffset + 5] = endZ;

      // write cumulative line distances in place to avoid computeLineDistances() allocations
      const distanceWriteOffset = segmentIndex * 2;
      segmentLineDistances[distanceWriteOffset] = cumulativeDistance;
      cumulativeDistance += Math.hypot(endX - startX, endY - startY, endZ - startZ);
      segmentLineDistances[distanceWriteOffset + 1] = cumulativeDistance;
    }

    const geometry = geometryRef.current;
    if (geometry) {
      if (typeof geometry.getAttribute === 'function') {
        const positionAttribute = geometry.getAttribute('position');
        if (positionAttribute) {
          positionAttribute.needsUpdate = true;
        }
        const lineDistanceAttribute = geometry.getAttribute('lineDistance');
        if (lineDistanceAttribute) {
          lineDistanceAttribute.needsUpdate = true;
        }
      }
      if (typeof geometry.setDrawRange === 'function') {
        geometry.setDrawRange(0, segmentCount * 2);
      }
    }

    const releaseMarker = releaseMarkerRef.current;
    if (releaseMarker) {
      releaseMarker.visible = !plan.hasReleased;
      releaseMarker.position.set(plan.releasePositionX, plan.releasePositionY, 0.8);
    }

    const targetMarker = targetMarkerRef.current;
    if (targetMarker) {
      targetMarker.visible = plan.targetType !== 'fallback';
      targetMarker.position.set(plan.targetPositionX, plan.targetPositionY, 0.8);
    }
  });

  return (
    <group ref={groupRef} visible={false} name="demo-trajectory-overlay">
      <lineSegments ref={lineSegmentsRef} frustumCulled={false} matrixAutoUpdate={false}>
        <bufferGeometry ref={geometryRef}>
          <bufferAttribute attach="attributes-position" args={[segmentPositions, 3]} />
          <bufferAttribute attach="attributes-lineDistance" args={[segmentLineDistances, 1]} />
        </bufferGeometry>
        <lineDashedMaterial
          color={demoTrajectoryLine}
          dashSize={3}
          gapSize={2}
          transparent
          opacity={0.85}
          depthWrite={false}
        />
      </lineSegments>

      <mesh ref={releaseMarkerRef} visible={false}>
        <ringGeometry args={[1.6, 2.3, 24]} />
        <meshBasicMaterial
          color={demoReleaseMarker}
          transparent
          opacity={0.9}
          side={DoubleSide}
          depthWrite={false}
        />
      </mesh>

      <mesh ref={targetMarkerRef} visible={false}>
        <ringGeometry args={[2.8, 3.6, 28]} />
        <meshBasicMaterial
          color={demoTrajectoryLine}
          transparent
          opacity={0.75}
          side={DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
