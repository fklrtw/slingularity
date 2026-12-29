import { useEffect, useMemo, useRef } from 'react';
import type { ShaderMaterial } from 'three';
import {
  AdditiveBlending,
  Color,
  DataTexture,
  DoubleSide,
  Euler,
  LinearFilter,
  Matrix4,
  Quaternion,
  RepeatWrapping,
  RGBAFormat,
  Vector2,
  Vector3,
} from 'three';
import {
  BACKGROUND_NEBULA_COUNT,
  BACKGROUND_NEBULA_DENSITY,
  BACKGROUND_NEBULA_FALLOFF,
  BACKGROUND_NEBULA_NOISE_SCALE,
  BACKGROUND_NEBULA_OPACITY,
  BACKGROUND_NEBULA_PLANE_SIZE,
  BACKGROUND_RENDER_ORDER_NEBULAE,
  BACKGROUND_SPHERE_RADIUS_NEBULAE,
} from '../../components/environment/background.config';
import type { NebulaCatalogEntry } from '../../hooks/use-background-effects';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { useGameStore } from '../../store';
import { seededRandom } from '../../utils/random';

/** shared procedural noise textures keyed by texel dimension to avoid regenerating on level resets */
const cachedNoiseTextures = new Map<number, DataTexture>();

/**
 * Returns a cached procedural noise texture for the given square dimension
 * @param textureSize - Texture width and height in texels
 */
export function getCachedNoiseTexture(textureSize: number): DataTexture {
  const existingTexture = cachedNoiseTextures.get(textureSize);
  if (existingTexture) {
    return existingTexture;
  }

  const generatedTexture = generateNoiseTexture(textureSize, seededRandom(777));
  cachedNoiseTextures.set(textureSize, generatedTexture);
  return generatedTexture;
}

/**
 * Generates a procedural noise texture for nebula rendering
 *
 * @param size - Texture width and height in texels
 * @param rng - Seeded pseudo-random number generator
 */
export function generateNoiseTexture(size: number, rng: () => number) {
  const texelCount = size * size;
  const pixelArray = new Uint8Array(texelCount * 4);
  for (let texelIndex = 0; texelIndex < texelCount; texelIndex++) {
    const angle = rng() * Math.PI * 2;
    const gradientX = Math.cos(angle);
    const gradientY = Math.sin(angle);
    pixelArray[texelIndex * 4 + 0] = Math.round(0.5 * (1.0 + gradientX) * 255);
    pixelArray[texelIndex * 4 + 1] = Math.round(0.5 * (1.0 + gradientY) * 255);
    pixelArray[texelIndex * 4 + 2] = 0;
    pixelArray[texelIndex * 4 + 3] = 255;
  }
  const texture = new DataTexture(pixelArray, size, size, RGBAFormat);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Computes an inward-facing Euler rotation for a tangent plane on the nebula sphere
 *
 * @param position - World position on the celestial sphere surface
 * @param rollRadians - Random in-plane rotation angle around the surface normal
 */
function createInwardTangentRotation(position: Vector3, rollRadians: number): Euler {
  const originPoint = new Vector3(0, 0, 0);
  const upVector =
    Math.abs(position.y) > position.length() * 0.95 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0);
  const lookAtMatrix = new Matrix4().lookAt(position, originPoint, upVector);
  const orientationQuaternion = new Quaternion().setFromRotationMatrix(lookAtMatrix);
  const rollQuaternion = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rollRadians);
  orientationQuaternion.multiply(rollQuaternion);
  return new Euler().setFromQuaternion(orientationQuaternion);
}

/**
 * Nebula vertex shader
 */
const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Nebula fragment shader
 */
const fragmentShader = `
  uniform sampler2D tNoise;
  uniform vec3 color;
  uniform vec2 offset;
  uniform float scale;
  uniform float density;
  uniform float falloff;
  uniform float tNoiseSize;
  uniform float opacity;
  uniform int steps;
  varying vec2 vUv;

  float smootherstep(float a, float b, float r) {
    r = clamp(r, 0.0, 1.0);
    r = r * r * r * (r * (6.0 * r - 15.0) + 10.0);
    return mix(a, b, r);
  }

  float perlin_2d(vec2 p) {
    vec2 p0 = floor(p);
    vec2 p1 = p0 + vec2(1.0, 0.0);
    vec2 p2 = p0 + vec2(1.0, 1.0);
    vec2 p3 = p0 + vec2(0.0, 1.0);
    vec2 d0 = texture2D(tNoise, p0/tNoiseSize).rg;
    vec2 d1 = texture2D(tNoise, p1/tNoiseSize).rg;
    vec2 d2 = texture2D(tNoise, p2/tNoiseSize).rg;
    vec2 d3 = texture2D(tNoise, p3/tNoiseSize).rg;
    d0 = 2.0 * d0 - 1.0;
    d1 = 2.0 * d1 - 1.0;
    d2 = 2.0 * d2 - 1.0;
    d3 = 2.0 * d3 - 1.0;
    vec2 p0p = p - p0;
    vec2 p1p = p - p1;
    vec2 p2p = p - p2;
    vec2 p3p = p - p3;
    float dp0 = dot(d0, p0p);
    float dp1 = dot(d1, p1p);
    float dp2 = dot(d2, p2p);
    float dp3 = dot(d3, p3p);
    float fx = p.x - p0.x;
    float fy = p.y - p0.y;
    float m01 = smootherstep(dp0, dp1, fx);
    float m32 = smootherstep(dp3, dp2, fx);
    float m01m32 = smootherstep(m01, m32, fy);
    return m01m32;
  }

  float normalnoise(vec2 p) {
    return perlin_2d(p) * 0.5 + 0.5;
  }

  float noise(vec2 p) {
    p += offset;
    float s = pow(2.0, float(steps));
    float displace = 0.0;
    for (int i = 0; i < 5; i++) {
      if (i >= steps) break;
      displace = normalnoise(p * s + displace);
      s *= 0.5;
    }
    return normalnoise(p + displace);
  }

  void main() {
    float n = noise(vUv * scale);
    n = pow(max(n + density, 0.0), falloff);
    float dist = distance(vUv, vec2(0.5));
    float edgeFade = smoothstep(0.5, 0.3, dist);
    gl_FragColor = vec4(color, n * opacity * edgeFade);
  }
`;

/**
 * Selects the nebula shader opacity for the current post-processing state
 *
 * @param postProcessingEnabled - Whether screen-space post-processing is active
 */
export function getNebulaOpacity(postProcessingEnabled: boolean): number {
  // use the lower opacity when EffectComposer applies linear-to-sRGB encoding
  return postProcessingEnabled ? BACKGROUND_NEBULA_OPACITY.high : BACKGROUND_NEBULA_OPACITY.low;
}

/**
 * Nebulae component
 *
 * Renders layered procedural nebula planes distributed on the celestial sphere shell.
 * When catalog data is provided, places nebulae at real J2000 coordinates.
 *
 * @param props - Optional catalog nebula entries overriding fallback placement
 */
export function Nebulae({ data }: { data?: NebulaCatalogEntry[] } = {}) {
  const resetCounter = useGameStore((state) => state.resetCounter);
  const detailLevel = useGameStore((state) => state.settings.detailLevel);
  const postProcessingEnabled = useGameStore((state) => state.settings.postProcessing);
  const { nebulaPalette } = useThemeColors();

  // store mounted shader materials so opacity can be updated without recreating uniforms
  const materialRefs = useRef<(ShaderMaterial | null)[]>([]);
  const currentOpacity = getNebulaOpacity(postProcessingEnabled);

  const { nebulaeData } = useMemo(() => {
    const randomGenerator = seededRandom(resetCounter + 777);
    const textureSize = detailLevel === 'high' ? 1024 : 512;
    const sharedNoiseTexture = getCachedNoiseTexture(textureSize);
    const noiseSteps = detailLevel === 'high' ? 5 : 3;
    const initialOpacity = getNebulaOpacity(useGameStore.getState().settings.postProcessing);

    if (data && data.length > 0) {
      const catalogNebulae = data.map((entry) => ({
        position: entry.position,
        rotation: entry.rotation,
        size: entry.size,
        uniforms: {
          tNoise: { value: sharedNoiseTexture },
          tNoiseSize: { value: sharedNoiseTexture.image.width },
          color: { value: entry.color },
          offset: { value: entry.noiseOffset },
          scale: { value: BACKGROUND_NEBULA_NOISE_SCALE },
          density: { value: BACKGROUND_NEBULA_DENSITY },
          falloff: { value: BACKGROUND_NEBULA_FALLOFF },
          opacity: { value: initialOpacity },
          steps: { value: noiseSteps },
        },
      }));

      return { nebulaeData: catalogNebulae };
    }

    const generatedNebulae = [];
    const paletteColors = nebulaPalette;
    const targetCount =
      detailLevel === 'high' ? BACKGROUND_NEBULA_COUNT : detailLevel === 'medium' ? 2 : 0;

    for (let nebulaIndex = 0; nebulaIndex < targetCount; nebulaIndex++) {
      // bias nebulae toward the visible -Z sky hemisphere
      const polarAngle = Math.acos(1 - randomGenerator() * (1 - Math.cos((55 * Math.PI) / 180)));
      const azimuthAngle = randomGenerator() * Math.PI * 2;
      const sinePolar = Math.sin(polarAngle);
      const radiusOffset = nebulaIndex * 12;
      const shellRadius = BACKGROUND_SPHERE_RADIUS_NEBULAE + radiusOffset;

      const position = new Vector3(
        shellRadius * sinePolar * Math.cos(azimuthAngle),
        shellRadius * sinePolar * Math.sin(azimuthAngle),
        -shellRadius * Math.cos(polarAngle),
      );
      const rotation = createInwardTangentRotation(position, randomGenerator() * Math.PI * 2);

      const baseColor = paletteColors[Math.floor(randomGenerator() * paletteColors.length)];
      const nebulaColor = new Color(baseColor);
      const noiseOffset = new Vector2(randomGenerator() * 1000.0, randomGenerator() * 1000.0);

      // pre-create stable uniform objects so setting toggles mutate in place
      generatedNebulae.push({
        position,
        rotation,
        size: BACKGROUND_NEBULA_PLANE_SIZE,
        uniforms: {
          tNoise: { value: sharedNoiseTexture },
          tNoiseSize: { value: sharedNoiseTexture.image.width },
          color: { value: nebulaColor },
          offset: { value: noiseOffset },
          scale: { value: BACKGROUND_NEBULA_NOISE_SCALE },
          density: { value: BACKGROUND_NEBULA_DENSITY },
          falloff: { value: BACKGROUND_NEBULA_FALLOFF },
          opacity: { value: initialOpacity },
          steps: { value: noiseSteps },
        },
      });
    }

    return { nebulaeData: generatedNebulae };
  }, [data, resetCounter, nebulaPalette, detailLevel]);

  // sync uniforms in place when level resets or post-processing toggles to avoid shader recompilation
  useEffect(() => {
    materialRefs.current.length = nebulaeData.length;
    for (let nebulaIndex = 0; nebulaIndex < nebulaeData.length; nebulaIndex++) {
      const materialInstance = materialRefs.current[nebulaIndex];
      const targetUniforms = nebulaeData[nebulaIndex].uniforms;
      if (!materialInstance?.uniforms) {
        continue;
      }
      if (materialInstance.uniforms.opacity) {
        materialInstance.uniforms.opacity.value = currentOpacity;
      }
      if (materialInstance.uniforms.color?.value?.copy) {
        materialInstance.uniforms.color.value.copy(targetUniforms.color.value);
      }
      if (materialInstance.uniforms.offset?.value?.copy) {
        materialInstance.uniforms.offset.value.copy(targetUniforms.offset.value);
      }
      if (materialInstance.uniforms.tNoise) {
        materialInstance.uniforms.tNoise.value = targetUniforms.tNoise.value;
      }
      if (materialInstance.uniforms.tNoiseSize) {
        materialInstance.uniforms.tNoiseSize.value = targetUniforms.tNoiseSize.value;
      }
      if (materialInstance.uniforms.steps) {
        materialInstance.uniforms.steps.value = targetUniforms.steps.value;
      }
    }
  }, [currentOpacity, nebulaeData]);

  return (
    <group layers={1}>
      {nebulaeData.map((nebulaEntry, nebulaIndex) => (
        <mesh
          key={`nebula-${nebulaIndex}-${detailLevel}`}
          position={nebulaEntry.position}
          rotation={nebulaEntry.rotation}
          layers={1}
          renderOrder={BACKGROUND_RENDER_ORDER_NEBULAE}
          frustumCulled={false}
        >
          <planeGeometry args={[nebulaEntry.size, nebulaEntry.size]} />
          <shaderMaterial
            ref={(materialInstance) => {
              materialRefs.current[nebulaIndex] = materialInstance;
            }}
            transparent
            depthWrite={false}
            blending={AdditiveBlending}
            side={DoubleSide}
            vertexShader={vertexShader}
            fragmentShader={fragmentShader}
            uniforms={nebulaEntry.uniforms}
          />
        </mesh>
      ))}
    </group>
  );
}
