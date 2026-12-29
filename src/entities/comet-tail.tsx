import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import {
  AdditiveBlending,
  CircleGeometry,
  Color,
  type InstancedMesh,
  Matrix4,
  Vector3,
} from 'three';
import { APP_SUN_POS } from '../app.config';
import { useGameStore } from '../store';
import type { CelestialBodyData } from './planet';
import { SOLAR_SYSTEM_COMET_TAIL } from './solar-system.config';

// share a single CircleGeometry across all Comet Tail instances to avoid duplicate GPU buffers
const sharedCometTailGeometry = new CircleGeometry(1, 8);
sharedCometTailGeometry.computeBoundingSphere();
if (sharedCometTailGeometry.boundingSphere) {
  sharedCometTailGeometry.boundingSphere.radius = 10000;
}

const zeroScaleMatrix = new Matrix4().makeScale(0, 0, 0);

interface CometTailProps {
  cometPosition: Vector3;
  cometVelocity: Vector3;
  cometRadius: number;
  isAnnihilated: boolean;
  color: Color;
  /** optional body reference used to read isDormant non-reactively inside useFrame */
  comet?: CelestialBodyData;
}

/**
 * CometTail component
 *
 * Renders a dynamic tail that follows the Comet, spreads out, fades,
 * and is pushed away from the sun by solar wind.
 * Renders on layer 1 alongside visual effects.
 * @param props - Comet kinematics, radius, annihilation flag, tail color, and optional body reference
 */
export function CometTail({
  cometPosition,
  cometVelocity,
  cometRadius,
  isAnnihilated,
  color,
  comet,
}: CometTailProps) {
  const count = SOLAR_SYSTEM_COMET_TAIL.length;
  const meshRef = useRef<InstancedMesh>(null);
  const sunStatus = useGameStore((state) => state.sunStatus);

  // history of segments stored in a ref for performance
  const segmentsRef = useRef(
    Array.from({ length: count }, () => ({
      position: new Vector3().copy(cometPosition),
      velocity: new Vector3(),
      scale: 1,
      alpha: 0,
      active: false,
    })),
  );

  const headRef = useRef(0);
  const lastUpdateRef = useRef(0);
  const wasActiveRef = useRef(false);
  // start at phase 1 so the first frame updates immediately and subsequent ticks run at ~30 Hz
  const frameCountRef = useRef(1);
  const accumulatedDeltaRef = useRef(0);

  const scratchMatrix = useMemo(() => new Matrix4(), []);
  const scratchColor = useMemo(() => new Color(), []);
  const scratchVector = useMemo(() => new Vector3(), []);

  useFrame((state, delta) => {
    const instancedMesh = meshRef.current;
    if (!instancedMesh) {
      return;
    }

    // accumulate frame delta across skipped frames so particle speed matches wall-clock time
    accumulatedDeltaRef.current += Math.min(delta, 0.1);
    frameCountRef.current++;
    if (frameCountRef.current % 2 !== 0) {
      return; // ~30 Hz throttle
    }

    const time = state.clock.getElapsedTime();
    const dt = accumulatedDeltaRef.current;
    accumulatedDeltaRef.current = 0;
    const segments = segmentsRef.current;

    // adjust wind speed based on sun status
    let windSpeed = SOLAR_SYSTEM_COMET_TAIL.windSpeed;
    if (sunStatus === 'supernova_expanding' || sunStatus === 'supernova_flash') {
      windSpeed *= 3.0;
    } else if (sunStatus === 'remnant') {
      windSpeed *= 0.1;
    }

    // update existing active segments
    let anyActive = false;
    for (let index = 0; index < count; index++) {
      const segment = segments[index];
      if (!segment.active) {
        continue;
      }

      anyActive = true;

      // inherit initial momentum with decay
      segment.position.add(scratchVector.copy(segment.velocity).multiplyScalar(dt));
      segment.velocity.multiplyScalar(Math.max(0, 1.0 - dt * 3.0));

      // push away from sun via solar wind force
      scratchVector.subVectors(segment.position, APP_SUN_POS).normalize();
      segment.position.add(scratchVector.multiplyScalar(windSpeed * dt));

      // spread out and fade with age
      segment.scale += SOLAR_SYSTEM_COMET_TAIL.spreadRate * dt * 10.0;
      segment.alpha -= dt * 1.5;

      if (segment.alpha <= 0) {
        segment.active = false;
      }
    }

    // spawn a new segment at the Comet position using the ring buffer
    if (!isAnnihilated && !comet?.isDormant && time - lastUpdateRef.current > 0.012) {
      const spawnIndex = headRef.current;
      const newSegment = segments[spawnIndex];

      newSegment.position.copy(cometPosition);
      newSegment.velocity
        .copy(cometVelocity)
        .multiplyScalar(SOLAR_SYSTEM_COMET_TAIL.momentumFactor);

      newSegment.scale = 1.0;
      newSegment.alpha = 1.0;
      newSegment.active = true;

      headRef.current = (spawnIndex + 1) % count;
      lastUpdateRef.current = time;
      anyActive = true;
    }

    // early-out completely when idle so inactive Comet Tails do zero GPU uploads
    if (!anyActive) {
      if (wasActiveRef.current) {
        for (let index = 0; index < count; index++) {
          instancedMesh.setMatrixAt(index, zeroScaleMatrix);
        }
        instancedMesh.instanceMatrix.needsUpdate = true;
        wasActiveRef.current = false;
      }
      instancedMesh.visible = false;
      return;
    }

    // update active segment matrices and colors
    for (let index = 0; index < count; index++) {
      const segment = segments[index];
      if (segment.active) {
        const segmentScale = cometRadius * SOLAR_SYSTEM_COMET_TAIL.startWidth * segment.scale;
        scratchMatrix.makeTranslation(segment.position.x, segment.position.y, segment.position.z);
        scratchMatrix.scale(scratchVector.set(segmentScale, segmentScale, segmentScale));
        instancedMesh.setMatrixAt(index, scratchMatrix);

        instancedMesh.setColorAt(
          index,
          scratchColor.copy(color).multiplyScalar(segment.alpha * SOLAR_SYSTEM_COMET_TAIL.opacity),
        );
      } else {
        instancedMesh.setMatrixAt(index, zeroScaleMatrix);
      }
    }

    instancedMesh.instanceMatrix.needsUpdate = true;
    if (instancedMesh.instanceColor) {
      instancedMesh.instanceColor.needsUpdate = true;
    }

    instancedMesh.visible = true;
    wasActiveRef.current = true;
  });

  return (
    <instancedMesh ref={meshRef} args={[sharedCometTailGeometry, undefined, count]} layers={1}>
      <meshBasicMaterial
        transparent
        blending={AdditiveBlending}
        depthWrite={false}
        toneMapped={false}
      />
    </instancedMesh>
  );
}
