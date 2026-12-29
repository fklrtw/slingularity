import { useRef } from 'react';
import type { Group, ShaderMaterial } from 'three';
import { AdditiveBlending } from 'three';
import { Galaxies } from '../../entities/background/galaxies';
import { MilkyWay } from '../../entities/background/milky-way';
import { Nebulae } from '../../entities/background/nebulae';
import { useBackgroundEffects } from '../../hooks/use-background-effects';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { useGameStore } from '../../store';
import {
  BACKGROUND_CONSTELLATION_OPACITY,
  BACKGROUND_RENDER_ORDER_CONSTELLATIONS,
  BACKGROUND_RENDER_ORDER_STARS,
} from './background.config';

/**
 * Star point cloud vertex shader
 */
const starVertexShader = `
  attribute float size;
  attribute float sparkle;
  varying vec3 vColor;
  varying float vSparkle;
  uniform float viewportHeight;
  uniform float attenuationDist;
  void main() {
    vColor = color;
    vSparkle = sparkle;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    // size attenuation based on distance and viewport height
    gl_PointSize = max(0.5, size * (viewportHeight / 1080.0) * (attenuationDist / -mvPosition.z));
    gl_Position = projectionMatrix * mvPosition;
  }
`;

/**
 * Star point cloud fragment shader
 */
const starFragmentShader = `
  varying vec3 vColor;
  varying float vSparkle;
  uniform float opacity;
  uniform float time;
  void main() {
    float radius = length(gl_PointCoord - vec2(0.5));
    if (radius > 0.5) discard;

    // time-based twinkling for stars with sparkle attribute > 0
    float twinkle = 1.0;
    if (vSparkle > 0.0) {
      twinkle = 0.6 + 0.4 * sin(time * 3.0 + vSparkle * 10.0);
    }

    float alpha = smoothstep(0.5, 0.1, radius) * opacity * twinkle;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

/**
 * Properties controlling individual deep-sky background layer visibility
 */
export interface BackgroundProps {
  /** whether the starfield point cloud is rendered */
  showStars?: boolean;
  /** whether constellation line segments are rendered */
  showConstellations?: boolean;
  /** whether procedural nebulae are rendered */
  showNebulae?: boolean;
  /** whether the Milky Way galactic band is rendered */
  showMilkyWay?: boolean;
  /** whether background galaxies are rendered */
  showGalaxies?: boolean;
}

/**
 * Background component
 *
 * Renders concentric 3D celestial sphere layers and manages parallax drift by delegating to hooks.
 * @param props - optional visibility flags for individual background layers
 */
export function Background({
  showStars = true,
  showConstellations = true,
  showNebulae = true,
  showMilkyWay = true,
  showGalaxies = true,
}: BackgroundProps = {}) {
  const groupRef = useRef<Group>(null);
  const materialRef = useRef<ShaderMaterial>(null);
  const { themePrimary } = useThemeColors();
  const shaderQuality = useGameStore((state) => state.settings.shaders);
  const detailLevel = useGameStore((state) => state.settings.detailLevel);

  // delegate data loading, 3D sky dome geometry, and parallax motion to the hook
  const { starGeometry, constellationGeometry, galaxyData, nebulaData, starUniforms, skyRotation } =
    useBackgroundEffects({
      groupRef,
      materialRef,
    });

  return (
    <group ref={groupRef}>
      {/* rotate all J2000 sky layers together so stars, Milky Way, nebulae, and galaxies stay aligned */}
      <group rotation={skyRotation}>
        {shaderQuality === 'advanced' && detailLevel !== 'low' && (
          <>
            {showGalaxies && <Galaxies data={galaxyData} />}
            {showMilkyWay && <MilkyWay />}
            {showNebulae && <Nebulae data={nebulaData} />}
          </>
        )}

        {/* explicit negative render orders keep sky dome layers behind foreground transparents at high camera zoom */}
        {showStars && starGeometry && (
          <points
            geometry={starGeometry}
            frustumCulled={false}
            matrixAutoUpdate={false}
            layers={1}
            renderOrder={BACKGROUND_RENDER_ORDER_STARS}
          >
            <shaderMaterial
              ref={materialRef}
              transparent
              vertexColors
              depthWrite={false}
              blending={AdditiveBlending}
              vertexShader={starVertexShader}
              fragmentShader={starFragmentShader}
              uniforms={starUniforms}
            />
          </points>
        )}

        {showConstellations && constellationGeometry && (
          <lineSegments
            geometry={constellationGeometry}
            frustumCulled={false}
            matrixAutoUpdate={false}
            layers={1}
            renderOrder={BACKGROUND_RENDER_ORDER_CONSTELLATIONS}
          >
            <lineBasicMaterial
              color={themePrimary}
              transparent
              opacity={BACKGROUND_CONSTELLATION_OPACITY}
              blending={AdditiveBlending}
              depthWrite={false}
            />
          </lineSegments>
        )}
      </group>
    </group>
  );
}
