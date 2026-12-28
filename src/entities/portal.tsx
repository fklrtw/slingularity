import { Sphere, Torus } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type React from 'react';
import { useMemo, useRef } from 'react';
import type { Group, Mesh, ShaderMaterial, Vector3 } from 'three';
import { Color, NormalBlending } from 'three';
import { usePortalEffects } from '../hooks/use-portal-effects';
import { useThemeColors } from '../hooks/use-theme-colors';
import { useGameStore } from '../store';
import {
  PORTALS_PORTAL_CORE_SCALE,
  PORTALS_PORTAL_LIGHT,
  PORTALS_PORTAL_RIM_WIDTH,
  PORTALS_PORTAL_SEGMENTS,
  PORTALS_PORTAL_SIZE,
} from './portal.config';
import type { SystemRefData } from './solar-system';

/**
 * Shared vertex shader for portal lensing ring and wormhole core
 */
const portalVertexShader = `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

/**
 * Fragment shader for the animated gravitational-lensing outer ring
 */
const portalRingFragmentShader = `
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  void main() {
    float fresnel = pow(1.0 - max(0.0, dot(normalize(vNormal), normalize(vViewDir))), 2.0);
    float energyPulse = 0.78 + 0.22 * sin(vUv.x * 12.5664 - uTime * 2.0);

    vec3 highlightColor = mix(uColor, vec3(1.0, 0.96, 1.0), 0.5);
    vec3 finalColor = mix(uColor * 0.95, highlightColor * 1.55, fresnel * 0.72) * energyPulse;

    gl_FragColor = vec4(finalColor, 0.94);
  }
`;

/**
 * Fragment shader for the clean dark-centered portal energy core
 */
const portalCoreFragmentShader = `
  uniform vec3 uColor;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;

  void main() {
    vec3 unitNormal = normalize(vNormal);
    vec3 unitView = normalize(vViewDir);
    float facing = max(0.0, dot(unitNormal, unitView));
    float rimFactor = pow(1.0 - facing, 2.2);

    // single gentle radial shimmer matching the clean Spaceship aesthetic
    float radial = length(vUv - 0.5);
    float shimmer = 0.5 + 0.5 * sin(radial * 10.0 - uTime * 1.8);

    vec3 coreColor = vec3(0.02, 0.01, 0.04);
    vec3 lensingColor = mix(uColor, vec3(1.0, 0.96, 1.0), 0.42);
    float glowStrength = rimFactor * 1.25 + shimmer * (1.0 - facing) * 0.28;
    vec3 finalColor = mix(coreColor, lensingColor * 1.4, clamp(glowStrength, 0.0, 1.0));
    float alpha = clamp(0.75 * (1.0 - facing * 0.45) + rimFactor * 0.45, 0.28, 0.92);

    gl_FragColor = vec4(finalColor, alpha);
  }
`;

/**
 * Properties for the Portal component
 */
interface PortalProps {
  /** Type of portal: 'start' for mission origin, 'end' for level goal */
  type: 'start' | 'end';
  /** Shared reference to current system physics data */
  systemRef: React.RefObject<SystemRefData>;
  /** The specific world position where the portal should initially appear (only for start portals) */
  initialPosition?: Vector3;
}

/**
 * Portal entity component
 *
 * The goal (end) or origin (start) of each level.
 * Renders a gravitational wormhole vortex with animated lensing filaments and delegates
 * emergence/collapse animations to usePortalEffects.
 */
export function Portal({ type, systemRef, initialPosition }: PortalProps) {
  const meshRef = useRef<Group>(null);
  const visualsRef = useRef<Group>(null);
  const coreRef = useRef<Mesh>(null);
  const ringMaterialRef = useRef<ShaderMaterial>(null);
  const coreMaterialRef = useRef<ShaderMaterial>(null);
  const resetCounter = useGameStore((state) => state.resetCounter);
  const detailLevel = useGameStore((state) => state.settings.detailLevel);
  const shaderQuality = useGameStore((state) => state.settings.shaders);
  const { themePortal } = useThemeColors();

  // delegate visual logic and animations to the hook
  usePortalEffects({
    type,
    initialPosition,
    systemRef,
    meshRef,
    visualsRef,
    coreRef,
    resetCounter,
  });

  const ringUniforms = useMemo(
    () => ({
      uColor: { value: new Color(themePortal) },
      uTime: { value: 0 },
    }),
    [themePortal],
  );

  const coreUniforms = useMemo(
    () => ({
      uColor: { value: new Color(themePortal) },
      uTime: { value: 0 },
    }),
    [themePortal],
  );

  useFrame(() => {
    const elapsedSeconds = performance.now() / 1000;
    if (ringMaterialRef.current?.uniforms?.uTime) {
      ringMaterialRef.current.uniforms.uTime.value = elapsedSeconds;
    }
    if (coreMaterialRef.current?.uniforms?.uTime) {
      coreMaterialRef.current.uniforms.uTime.value = elapsedSeconds;
    }
  });

  const tubularSegments =
    detailLevel === 'high' ? PORTALS_PORTAL_SEGMENTS[1] : detailLevel === 'medium' ? 64 : 32;
  const radialSegments =
    detailLevel === 'high' ? PORTALS_PORTAL_SEGMENTS[0] : detailLevel === 'medium' ? 12 : 8;
  const sphereSegments = detailLevel === 'high' ? 32 : detailLevel === 'medium' ? 24 : 16;

  return (
    <group ref={meshRef} name={`${type}-portal-group`}>
      <group ref={visualsRef}>
        {/* Outer gravitational lensing ring */}
        <Torus
          args={[PORTALS_PORTAL_SIZE, PORTALS_PORTAL_RIM_WIDTH, radialSegments, tubularSegments]}
        >
          {shaderQuality !== 'off' ? (
            <shaderMaterial
              ref={ringMaterialRef}
              transparent
              uniforms={ringUniforms}
              vertexShader={portalVertexShader}
              fragmentShader={portalRingFragmentShader}
              toneMapped={false}
            />
          ) : (
            <meshStandardMaterial
              color={themePortal}
              emissive={themePortal}
              emissiveIntensity={2}
              toneMapped={false}
            />
          )}
        </Torus>

        {/* Inner wormhole vortex */}
        <Sphere
          ref={coreRef}
          args={[PORTALS_PORTAL_SIZE * PORTALS_PORTAL_CORE_SCALE, sphereSegments, sphereSegments]}
        >
          {shaderQuality !== 'off' ? (
            <shaderMaterial
              ref={coreMaterialRef}
              transparent
              depthWrite={false}
              blending={NormalBlending}
              uniforms={coreUniforms}
              vertexShader={portalVertexShader}
              fragmentShader={portalCoreFragmentShader}
              toneMapped={false}
            />
          ) : (
            <meshBasicMaterial
              color={themePortal}
              transparent
              opacity={0.35}
              depthWrite={false}
              toneMapped={false}
            />
          )}
        </Sphere>
      </group>

      <pointLight
        intensity={PORTALS_PORTAL_LIGHT.intensity}
        distance={PORTALS_PORTAL_LIGHT.distance}
        color={themePortal}
      />
    </group>
  );
}
