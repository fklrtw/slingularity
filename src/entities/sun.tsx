import { useMemo, useRef } from 'react';
import type { Mesh, PointLight } from 'three';
import { AdditiveBlending, CircleGeometry, Color, DoubleSide, SphereGeometry } from 'three';
import { APP_SUN_POS } from '../app.config';
import { useSunEffects } from '../hooks/use-sun-effects';
import { useThemeColors } from '../hooks/use-theme-colors';
import { useGameStore } from '../store';
import type { SystemRefData } from './solar-system';
import { SUN_GLOW_LAYERS, SUN_GLOW_SHADER, SUN_LIGHT, SUN_SHADER } from './sun.config';

/**
 * Sun vertex shader
 */
export const sunVertexShader = `
    varying vec2 vUv;
    varying vec3 vPosition;
    varying vec3 vNormal;
    varying vec3 vViewDir;
    void main() {
        vUv = uv;
        vPosition = position;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
    }
`;

/**
 * Sun fragment shader
 *
 * Renders turbulent 3D fBM solar granulation, subtle sunspot pockets, physically
 * inspired limb darkening, and a soft coronal Fresnel rim.
 */
export const sunFragmentShader = `
    uniform vec3 uColor;
    uniform float time;
    varying vec2 vUv;
    varying vec3 vPosition;
    varying vec3 vNormal;
    varying vec3 vViewDir;

    // precision-safe 3D hash for seamless spherical solar plasma
    float sunHash31(vec3 inputPoint) {
        vec3 hashedPoint = fract(inputPoint * 0.1031);
        hashedPoint += dot(hashedPoint, hashedPoint.zyx + 31.32);
        return fract((hashedPoint.x + hashedPoint.y) * hashedPoint.z);
    }

    float sunNoise3D(vec3 coordinates) {
        vec3 cellIndex = floor(coordinates);
        vec3 cellFraction = fract(coordinates);
        vec3 smoothFraction = cellFraction * cellFraction * (3.0 - 2.0 * cellFraction);

        float corner000 = sunHash31(cellIndex);
        float corner100 = sunHash31(cellIndex + vec3(1.0, 0.0, 0.0));
        float corner010 = sunHash31(cellIndex + vec3(0.0, 1.0, 0.0));
        float corner110 = sunHash31(cellIndex + vec3(1.0, 1.0, 0.0));
        float corner001 = sunHash31(cellIndex + vec3(0.0, 0.0, 1.0));
        float corner101 = sunHash31(cellIndex + vec3(1.0, 0.0, 1.0));
        float corner011 = sunHash31(cellIndex + vec3(0.0, 1.0, 1.0));
        float corner111 = sunHash31(cellIndex + vec3(1.0, 1.0, 1.0));

        float blendX00 = mix(corner000, corner100, smoothFraction.x);
        float blendX10 = mix(corner010, corner110, smoothFraction.x);
        float blendX01 = mix(corner001, corner101, smoothFraction.x);
        float blendX11 = mix(corner011, corner111, smoothFraction.x);

        return mix(
            mix(blendX00, blendX10, smoothFraction.y),
            mix(blendX01, blendX11, smoothFraction.y),
            smoothFraction.z
        );
    }

    float sunFbm3D(vec3 coordinates) {
        float accumulated = 0.0;
        float amplitude = 0.5;
        for (int octaveIndex = 0; octaveIndex < 4; octaveIndex++) {
            accumulated += amplitude * sunNoise3D(coordinates);
            coordinates = coordinates.yzx * 2.08 + vec3(9.3, 17.1, 4.7);
            amplitude *= 0.5;
        }
        return accumulated;
    }

    void main() {
        vec3 unitPosition = normalize(vPosition);
        float flowTime = time * ${SUN_SHADER.band1_speed.toFixed(2)};

        // domain-warped 3D granulation cells and subtle magnetic flare filaments
        vec3 baseCoordinates = unitPosition * ${(SUN_SHADER.band1_freq * 2.1).toFixed(1)} + vec3(flowTime * 0.25, -flowTime * 0.18, flowTime * 0.12);
        float warpField = sunFbm3D(baseCoordinates + vec3(3.1, 5.7, 1.9));
        float granulation = sunFbm3D(baseCoordinates + vec3(warpField * 1.4) - vec3(0.0, flowTime * 0.22, 0.0));
        float fineCells = sunFbm3D(unitPosition * ${(SUN_SHADER.band2_freq * 6.5).toFixed(1)} + vec3(flowTime * 0.35, flowTime * 0.2, -flowTime * 0.28));

        float plasmaIntensity = clamp(granulation * 0.68 + fineCells * 0.32, 0.0, 1.0);
        float hotGranules = smoothstep(0.48, 0.86, plasmaIntensity);
        float coolSpots = smoothstep(0.42, 0.16, granulation);

        // physically inspired solar limb darkening
        float centerFactor = max(0.0, dot(normalize(vNormal), normalize(vViewDir)));
        float limbDarkening = pow(centerFactor, 0.55);

        vec3 hotCoreColor = mix(uColor, vec3(1.0, 0.97, 0.84), 0.68);
        vec3 deepPlasmaColor = uColor * ${SUN_SHADER.shade1.toFixed(2)};
        vec3 surfaceColor = mix(uColor, deepPlasmaColor, coolSpots * 0.72);
        surfaceColor = mix(surfaceColor, hotCoreColor, hotGranules * ${SUN_SHADER.shade2.toFixed(2)});
        surfaceColor *= (0.62 + 0.52 * limbDarkening);

        // soft coronal Fresnel rim glow
        float fresnel = pow(1.0 - centerFactor, ${SUN_SHADER.rim_pow.toFixed(1)});
        vec3 rimColor = mix(uColor, vec3(1.0, 0.96, 0.88), 0.45);
        vec3 rim = rimColor * smoothstep(0.25, 0.92, fresnel) * ${SUN_SHADER.rim_mult.toFixed(1)};

        gl_FragColor = vec4(surfaceColor + rim, 1.0);
    }
`;

/**
 * Sun glow fragment shader
 */
export const glowFragmentShader = `
    uniform vec3 uColor;
    uniform float time;
    uniform float opacity;
    varying vec2 vUv;
    varying vec3 vPosition;

    void main() {
        float pulse = sin(time * ${SUN_GLOW_SHADER.pulse_speed.toFixed(1)}) * ${SUN_GLOW_SHADER.pulse_intensity.toFixed(2)} + ${SUN_GLOW_SHADER.pulse_base.toFixed(2)};
        
        // Radial falloff for 2D circles
        float dist = length(vPosition.xy);
        float falloff = smoothstep(1.0, 0.0, dist);
        
        // Higher power for smoother, more atmospheric glow transition
        float glow = pow(falloff, 1.5);

        gl_FragColor = vec4(uColor * ${SUN_GLOW_SHADER.bloom_multiplier.toFixed(1)}, opacity * glow * pulse);
    }
`;

/**
 * Properties for the Sun component
 */
export interface SunProps {
  /** optional shared solar system reference for per-frame interpolated sun radius and portal distance */
  systemRef?: React.RefObject<SystemRefData>;
}

/**
 * Sun entity component
 *
 * Manages the central celestial body's visuals, including its expanding core and luminance rings (glow layers).
 * @param props - component props including optional live simulation reference
 */
export function Sun({ systemRef }: SunProps = {}) {
  const lightRef = useRef<PointLight>(null);
  const coreRef = useRef<Mesh>(null);
  const glowRefs = useRef<(Mesh | null)[]>([]);
  const themeColors = useThemeColors();
  const shaderQuality = useGameStore((s) => s.settings.shaders);
  const detailLevel = useGameStore((s) => s.settings.detailLevel);
  const sunRemnant = useGameStore((s) => s.sunRemnant);
  const sunStatus = useGameStore((s) => s.sunStatus);

  const sharedSphereGeo = useMemo(() => {
    const segments = detailLevel === 'high' ? 128 : detailLevel === 'medium' ? 64 : 32;
    const geo = new SphereGeometry(1, segments, segments);
    geo.computeBoundingSphere();
    if (geo.boundingSphere) {
      geo.boundingSphere.radius = 10000;
    }
    return geo;
  }, [detailLevel]);

  const sharedCircleGeo = useMemo(() => {
    const segments = detailLevel === 'high' ? 128 : detailLevel === 'medium' ? 64 : 32;
    const geo = new CircleGeometry(1, segments);
    geo.computeBoundingSphere();
    if (geo.boundingSphere) {
      geo.boundingSphere.radius = 10000;
    }
    return geo;
  }, [detailLevel]);

  // pre-calculate uniforms to avoid object re-creation
  const coreUniforms = useMemo(() => {
    let color: string | Color = themeColors.themeHighlight;
    if (sunRemnant === 'white-dwarf') {
      color = '#ffffff';
    } else if (sunRemnant === 'neutron-star') {
      color = '#cc00ff';
    } else if (sunRemnant === 'black-hole') {
      color = '#000000';
    }

    return {
      uColor: { value: new Color(color) },
      time: { value: 0 },
    };
  }, [themeColors.themeHighlight, sunRemnant]);

  const glowUniformsList = useMemo(
    () =>
      SUN_GLOW_LAYERS.map((layer) => {
        let color: string | Color = themeColors.themeHighlight;
        if (sunRemnant === 'white-dwarf') {
          color = '#aaddff';
        } else if (sunRemnant === 'neutron-star') {
          color = '#aa00ff';
        } else if (sunRemnant === 'black-hole') {
          color = '#330055'; // Dark purple/black hole accretion disk
        }

        return {
          uColor: { value: new Color(color) },
          time: { value: 0 },
          opacity: { value: layer.opacity },
        };
      }),
    [themeColors.themeHighlight, sunRemnant],
  );

  // delegate visual logic to hook
  useSunEffects({
    lightRef,
    coreRef,
    glowRefs,
    sunColorScale: themeColors.sunColorScale,
    systemRef,
  });

  return (
    <group position={APP_SUN_POS}>
      <pointLight
        ref={lightRef}
        intensity={SUN_LIGHT.intensity}
        color={themeColors.themeHighlight}
        decay={SUN_LIGHT.decay}
        distance={SUN_LIGHT.distance}
        castShadow
        shadow-mapSize={[SUN_LIGHT.shadowMapSize, SUN_LIGHT.shadowMapSize]}
        shadow-camera-near={SUN_LIGHT.shadowCameraNear}
        shadow-camera-far={SUN_LIGHT.shadowCameraFar}
        shadow-bias={SUN_LIGHT.shadowBias}
      />

      <mesh ref={coreRef} geometry={sharedSphereGeo}>
        {(() => {
          if (shaderQuality !== 'off') {
            return (
              <shaderMaterial
                uniforms={coreUniforms}
                vertexShader={sunVertexShader}
                fragmentShader={sunFragmentShader}
                precision={detailLevel === 'high' ? 'highp' : 'mediump'}
                toneMapped={false}
              />
            );
          }
          return <meshBasicMaterial color={themeColors.themeHighlight} toneMapped={false} />;
        })()}
      </mesh>

      {/* luminance rings (atmospheric glow layers) */}
      {SUN_GLOW_LAYERS.map((layer, i) => {
        return (
          <mesh key={i} ref={(el) => (glowRefs.current[i] = el)} geometry={sharedCircleGeo}>
            {shaderQuality === 'advanced' ? (
              <shaderMaterial
                transparent
                depthWrite={false}
                blending={AdditiveBlending}
                side={DoubleSide}
                uniforms={glowUniformsList[i]}
                vertexShader={sunVertexShader}
                fragmentShader={glowFragmentShader}
                precision={detailLevel === 'high' ? 'highp' : 'mediump'}
                toneMapped={false}
              />
            ) : (
              <meshBasicMaterial
                color={themeColors.themeHighlight}
                transparent
                opacity={layer.opacity}
                blending={AdditiveBlending}
                depthWrite={false}
                side={DoubleSide}
                toneMapped={false}
              />
            )}
          </mesh>
        );
      })}

      {/* Brilliant system-wide flash overlay for supernova */}
      {sunStatus === 'supernova_flash' && (
        <mesh renderOrder={10000}>
          <circleGeometry args={[10000, 32]} />
          <meshBasicMaterial
            color="#ffffff"
            transparent
            opacity={1}
            depthTest={false}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  );
}
