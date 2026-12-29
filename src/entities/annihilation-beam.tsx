import { Line } from '@react-three/drei';
import { useMemo } from 'react';
import type { Vector3 } from 'three';
import { AdditiveBlending, Color } from 'three';
import { useThemeColors } from '../hooks/use-theme-colors';
import { useGameStore } from '../store';

interface AnnihilationBeamProps {
  /** World-space endpoints of the active beam, or null when idle */
  points: [Vector3, Vector3] | null;
}

/** non-degenerate placeholder segment kept mounted so ShaderWarmup compiles LineMaterial upfront */
const IDLE_BEAM_POINTS: [[number, number, number], [number, number, number]] = [
  [0, 0, 0],
  [0, 1, 0],
];

/**
 * Renders the planet annihilation laser beam
 *
 * Stays mounted while hidden (`points === null`) so `ShaderWarmup` pre-compiles its
 * `LineMaterial` shader during level load instead of stalling on the first tap.
 * @param props - Active beam endpoints or null when hidden
 */
export function AnnihilationBeam({ points }: AnnihilationBeamProps) {
  const { themeDanger } = useThemeColors();
  const postProcessingEnabled = useGameStore((s) => s.settings.postProcessing);

  const beamColor = useMemo(() => {
    const color = new Color(themeDanger);
    if (postProcessingEnabled) {
      color.multiplyScalar(40.0);
    }
    return color;
  }, [themeDanger, postProcessingEnabled]);

  const resolvedPoints: [[number, number, number], [number, number, number]] = points
    ? [points[0].toArray(), points[1].toArray()]
    : IDLE_BEAM_POINTS;

  return (
    <Line
      visible={points !== null}
      points={resolvedPoints}
      color={beamColor}
      lineWidth={3}
      transparent
      opacity={0.8}
      blending={AdditiveBlending}
      toneMapped={false}
    />
  );
}
