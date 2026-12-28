import { useEffect, useMemo, useRef } from 'react';
import type { Color, ShaderMaterial, Vector3 } from 'three';
import { AdditiveBlending, DoubleSide, Euler } from 'three';
import {
  BACKGROUND_GALAXY_OPACITY,
  BACKGROUND_RENDER_ORDER_GALAXIES,
} from '../../components/environment/background.config';
import { useGameStore } from '../../store';

/**
 * Galaxy vertex shader
 *
 * Simple pass-through for UV coordinates.
 */
const galaxyVertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Galaxy fragment shader
 *
 * Generates spiral (two-arm with subtle clumpiness), elliptical, and edge-on
 * galaxies using procedural math.
 */
const galaxyFragmentShader = `
  varying vec2 vUv;
  uniform vec3 uColor;
  uniform float opacity;
  uniform int uType; // 0: spiral, 1: elliptical, 2: edge-on

  // lightweight 2D hash for spiral arm clumpiness
  float hash21(vec2 inputPoint) {
    vec3 hashedPoint = fract(vec3(inputPoint.xyx) * 0.1031);
    hashedPoint += dot(hashedPoint, hashedPoint.yzx + 33.33);
    return fract((hashedPoint.x + hashedPoint.y) * hashedPoint.z);
  }

  float valueNoise(vec2 coordinates) {
    vec2 cellIndex = floor(coordinates);
    vec2 cellFraction = fract(coordinates);
    vec2 smoothFraction = cellFraction * cellFraction * (3.0 - 2.0 * cellFraction);

    float bottomLeft = hash21(cellIndex);
    float bottomRight = hash21(cellIndex + vec2(1.0, 0.0));
    float topLeft = hash21(cellIndex + vec2(0.0, 1.0));
    float topRight = hash21(cellIndex + vec2(1.0, 1.0));

    return mix(
      mix(bottomLeft, bottomRight, smoothFraction.x),
      mix(topLeft, topRight, smoothFraction.x),
      smoothFraction.y
    );
  }

  void main() {
    vec2 centeredUv = vUv - 0.5;
    float radius = length(centeredUv);
    float angle = atan(centeredUv.y, centeredUv.x);

    float finalGlow = 0.0;
    vec3 finalColor = uColor;

    if (uType == 0) {
      // two-arm logarithmic spiral with subtle clumpiness and bright core
      float coreGlow = exp(-radius * 14.0);
      float diskGlow = exp(-radius * 5.2) * 0.35;
      float spiralPhase = 2.0 * angle + radius * 14.0;
      float armClump = 0.65 + 0.55 * valueNoise(centeredUv * 18.0 + uColor.rg * 10.0);
      float spiralArms = pow(max(0.0, cos(spiralPhase)), 4.5) * armClump;
      float radialFalloff = smoothstep(0.5, 0.06, radius) * smoothstep(0.02, 0.1, radius);
      finalGlow = coreGlow * 2.4 + (spiralArms * 0.95 + diskGlow) * radialFalloff;
      finalColor = mix(uColor, vec3(1.0, 0.97, 0.92), clamp(coreGlow * 1.15, 0.0, 1.0));
    } else if (uType == 1) {
      // elliptical galaxy with smooth luminous core and soft outer halo
      float coreGlow = exp(-radius * 12.0);
      float diskGlow = exp(-radius * 5.0);
      finalGlow = (coreGlow * 2.2 + diskGlow * 0.75) * smoothstep(0.5, 0.1, radius);
      finalColor = mix(uColor, vec3(1.0, 0.98, 0.94), clamp(coreGlow, 0.0, 1.0));
    } else {
      // edge-on galaxy with bulbous center, thin disk, and subtle midline dust lane
      float squeezedRadius = length(centeredUv * vec2(1.0, 5.2));
      float diskGlow = exp(-squeezedRadius * 4.2);
      float bulgeGlow = exp(-length(centeredUv * vec2(2.4, 2.8)) * 11.0);
      float dustLaneMask = 1.0 - exp(-abs(centeredUv.y) * 52.0) * 0.45 * smoothstep(0.45, 0.05, abs(centeredUv.x));
      finalGlow = (bulgeGlow * 2.5 + diskGlow * 0.95) * dustLaneMask;
      finalGlow *= smoothstep(0.5, 0.1, abs(centeredUv.x));
      finalColor = mix(uColor, vec3(1.0, 0.97, 0.92), clamp(bulgeGlow, 0.0, 1.0));
    }

    if (finalGlow < 0.01) discard;

    gl_FragColor = vec4(finalColor, clamp(finalGlow * opacity, 0.0, 1.0));
  }
`;

/**
 * Data structure defining a single galaxy instance
 */
export interface GalaxyData {
  position: Vector3;
  color: Color;
  size: number;
  rotation?: Euler;
  type: number; // 0: spiral, 1: elliptical, 2: edge-on
}

const defaultGalaxyRotation = new Euler(0, 0, 0);

/**
 * Selects the galaxy shader opacity for the current post-processing state
 *
 * @param postProcessingEnabled - Whether screen-space post-processing is active
 */
export function getGalaxyOpacity(postProcessingEnabled: boolean): number {
  // use lower opacity when EffectComposer applies linear-to-sRGB encoding
  return postProcessingEnabled ? BACKGROUND_GALAXY_OPACITY.high : BACKGROUND_GALAXY_OPACITY.low;
}

/**
 * Galaxies component
 *
 * Renders a collection of procedurally generated distant galaxies on the outer celestial sphere.
 *
 * @param props - Component properties containing an array of galaxy data
 */
export function Galaxies({ data }: { data: GalaxyData[] }) {
  const postProcessingEnabled = useGameStore((state) => state.settings.postProcessing);
  const materialRefs = useRef<(ShaderMaterial | null)[]>([]);
  const currentOpacity = getGalaxyOpacity(postProcessingEnabled);

  // pre-create stable uniform objects so post-processing toggles mutate in place
  const galaxyUniforms = useMemo(() => {
    const initialOpacity = getGalaxyOpacity(useGameStore.getState().settings.postProcessing);
    return data.map((galaxyEntry) => ({
      opacity: { value: initialOpacity },
      uColor: { value: galaxyEntry.color },
      uType: { value: galaxyEntry.type },
    }));
  }, [data]);

  // sync opacity uniform in place when post-processing is toggled live
  useEffect(() => {
    materialRefs.current.length = data.length;
    for (const materialInstance of materialRefs.current) {
      if (materialInstance?.uniforms?.opacity) {
        materialInstance.uniforms.opacity.value = currentOpacity;
      }
    }
  }, [currentOpacity, data]);

  if (!data || data.length === 0) {
    return null;
  }

  return (
    <group layers={1}>
      {data.map((galaxyEntry, galaxyIndex) => (
        <mesh
          key={`${galaxyIndex}-${galaxyEntry.position.x}-${galaxyEntry.position.y}`}
          position={galaxyEntry.position}
          layers={1}
          renderOrder={BACKGROUND_RENDER_ORDER_GALAXIES}
          rotation={galaxyEntry.rotation || defaultGalaxyRotation}
        >
          <planeGeometry args={[galaxyEntry.size, galaxyEntry.size]} />
          <shaderMaterial
            ref={(materialInstance) => {
              materialRefs.current[galaxyIndex] = materialInstance;
            }}
            transparent
            depthWrite={false}
            blending={AdditiveBlending}
            side={DoubleSide}
            vertexShader={galaxyVertexShader}
            fragmentShader={galaxyFragmentShader}
            uniforms={galaxyUniforms[galaxyIndex]}
          />
        </mesh>
      ))}
    </group>
  );
}
