import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { ShaderMaterial } from 'three';
import { BackSide, Euler, Matrix4, NormalBlending, Vector3 } from 'three';
import {
  BACKGROUND_MILKY_WAY_OPACITY,
  BACKGROUND_RENDER_ORDER_MILKYWAY,
  BACKGROUND_SPHERE_RADIUS_MILKYWAY,
} from '../../components/environment/background.config';
import { useThemeColors } from '../../hooks/use-theme-colors';
import { useGameStore } from '../../store';

/**
 * Milky Way vertex shader
 *
 * Passes the unit sphere local position so the fragment shader can evaluate
 * seamless 3D noise with zero UV seams or polar pinching.
 */
const vertexShader = `
  varying vec3 vLocalPosition;
  void main() {
    vLocalPosition = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Milky Way fragment shader
 *
 * Renders a seamless 360-degree galactic band on an inside-out sphere using
 * domain-warped 3D fBM star clouds, branching Great Rift dark dust lanes that
 * occlude distant galaxies behind them, a warm-to-cool color gradient, and
 * cloud-concentrated star-dust.
 */
const fragmentShader = `
  uniform float opacity;
  uniform vec3 color;
  uniform vec3 coreColor;
  uniform vec3 haloColor;
  uniform vec3 dustColor;
  uniform vec3 spaceColor;
  uniform vec3 seedOffset;
  uniform vec3 coreDirection;
  uniform int octaves;
  uniform float time;
  varying vec3 vLocalPosition;

  // precision-safe 3D hash without sin banding
  float hash31(vec3 inputPoint) {
    vec3 hashedPoint = fract(inputPoint * 0.1031);
    hashedPoint += dot(hashedPoint, hashedPoint.zyx + 31.32);
    return fract((hashedPoint.x + hashedPoint.y) * hashedPoint.z);
  }

  // smooth 3D value noise using cubic hermite interpolation
  float valueNoise3D(vec3 coordinates) {
    vec3 cellIndex = floor(coordinates);
    vec3 cellFraction = fract(coordinates);
    vec3 smoothFraction = cellFraction * cellFraction * (3.0 - 2.0 * cellFraction);

    float corner000 = hash31(cellIndex);
    float corner100 = hash31(cellIndex + vec3(1.0, 0.0, 0.0));
    float corner010 = hash31(cellIndex + vec3(0.0, 1.0, 0.0));
    float corner110 = hash31(cellIndex + vec3(1.0, 1.0, 0.0));
    float corner001 = hash31(cellIndex + vec3(0.0, 0.0, 1.0));
    float corner101 = hash31(cellIndex + vec3(1.0, 0.0, 1.0));
    float corner011 = hash31(cellIndex + vec3(0.0, 1.0, 1.0));
    float corner111 = hash31(cellIndex + vec3(1.0, 1.0, 1.0));

    float blendX00 = mix(corner000, corner100, smoothFraction.x);
    float blendX10 = mix(corner010, corner110, smoothFraction.x);
    float blendX01 = mix(corner001, corner101, smoothFraction.x);
    float blendX11 = mix(corner011, corner111, smoothFraction.x);

    float blendY0 = mix(blendX00, blendX10, smoothFraction.y);
    float blendY1 = mix(blendX01, blendX11, smoothFraction.y);
    return mix(blendY0, blendY1, smoothFraction.z);
  }

  // 3D fractal brownian motion for seamless spherical clouds and dust lanes
  float fractalBrownianMotion3D(vec3 coordinates, int octaveCount) {
    float accumulatedValue = 0.0;
    float amplitude = 0.5;
    float normalization = 0.0;

    for (int octaveIndex = 0; octaveIndex < 5; octaveIndex++) {
      if (octaveIndex >= octaveCount) {
        break;
      }
      accumulatedValue += amplitude * valueNoise3D(coordinates);
      normalization += amplitude;
      coordinates = coordinates.yzx * 2.04 + vec3(13.1, 29.7, 7.3);
      amplitude *= 0.5;
    }

    return accumulatedValue / max(normalization, 0.0001);
  }

  // generates a sparse 3D cell layer of fine star-dust with safe cell margins
  float computeStarLayer3D(vec3 scaledDirection, float densityThreshold, float twinkleSpeed, float radiusScale) {
    vec3 cellIndex = floor(scaledDirection);
    vec3 cellFraction = fract(scaledDirection);
    float cellSeed = hash31(cellIndex);

    if (cellSeed < densityThreshold) {
      return 0.0;
    }

    vec3 starCenter = vec3(
      0.2 + 0.6 * hash31(cellIndex + vec3(13.7, 5.3, 1.9)),
      0.2 + 0.6 * hash31(cellIndex + vec3(29.1, 41.9, 8.7)),
      0.2 + 0.6 * hash31(cellIndex + vec3(3.3, 17.5, 23.1))
    );
    float distanceToCenter = distance(cellFraction, starCenter);
    float brightness = smoothstep(0.24 * radiusScale, 0.02 * radiusScale, distanceToCenter);
    float twinkleFactor = 0.78 + 0.22 * sin(time * twinkleSpeed + cellSeed * 62.8318);
    float magnitudeWeight = 0.45 + 0.55 * hash31(cellIndex + vec3(7.1, 19.3, 11.4));
    return brightness * twinkleFactor * magnitudeWeight;
  }

  void main() {
    vec3 unitDirection = normalize(vLocalPosition);
    float galacticLatitude = asin(clamp(unitDirection.y, -1.0, 1.0));

    // subtle organic bend along the galactic equator
    float lowFrequencyWarp = fractalBrownianMotion3D(unitDirection * 2.2 + seedOffset, 3);
    float bandWave = (lowFrequencyWarp - 0.5) * 0.11;
    float distanceFromPlane = galacticLatitude - bandWave;

    // domain-warped 3D coordinates for billowing star clouds
    vec3 cloudCoordinates = unitDirection * 4.8 + seedOffset;
    float warpFieldX = fractalBrownianMotion3D(cloudCoordinates + vec3(3.1, 7.4, 2.2), 3);
    float warpFieldY = fractalBrownianMotion3D(cloudCoordinates + vec3(11.6, 2.9, 8.1), 3);
    float warpFieldZ = fractalBrownianMotion3D(cloudCoordinates + vec3(5.8, 13.3, 4.7), 3);
    vec3 warpedCoordinates = cloudCoordinates + (vec3(warpFieldX, warpFieldY, warpFieldZ) - 0.5) * 1.3;

    float primaryClouds = fractalBrownianMotion3D(warpedCoordinates, octaves);
    float fineWisps = fractalBrownianMotion3D(warpedCoordinates * 2.3 + vec3(5.2, 9.7, 3.1), octaves);
    float cloudStructure = clamp(primaryClouds * 0.72 + fineWisps * 0.28, 0.0, 1.0);
    float billowShape = smoothstep(0.22, 0.88, cloudStructure);

    // tight bright galactic spine and diffuse outer halo
    float bandCoreProfile = exp(-abs(distanceFromPlane) * 6.5);
    float bandOuterHalo = exp(-abs(distanceFromPlane) * 2.8);

    // warm galactic center bulge oriented toward coreDirection in the visible sky
    float coreAlignment = max(0.0, dot(unitDirection, normalize(coreDirection)));
    float galacticCore = pow(coreAlignment, 8.0) * exp(-abs(distanceFromPlane) * 4.5);

    // branching dark dust lanes carving the Great Rift along the galactic plane
    vec3 dustCoordinates = unitDirection * 8.2 + seedOffset * 1.37;
    float dustWarp = fractalBrownianMotion3D(dustCoordinates * 0.55 + vec3(19.3, 4.1, 6.7), 3);
    vec3 warpedDustCoordinates = dustCoordinates + vec3(dustWarp - 0.5) * 1.25;
    float dustNoise = fractalBrownianMotion3D(warpedDustCoordinates, octaves);
    float ridgedDust = 1.0 - abs(dustNoise * 2.0 - 1.0);
    float dustClumps = fractalBrownianMotion3D(warpedDustCoordinates * 1.9 + vec3(23.7, 14.2, 9.1), 3);
    float dustPlaneMask = exp(-abs(distanceFromPlane) * 9.5);
    float dustFilament = smoothstep(0.52, 0.9, ridgedDust * 0.72 + dustClumps * 0.36);
    float dustOpticalDepth = clamp(dustFilament * dustPlaneMask * 1.25, 0.0, 1.0);
    float dustTransmission = 1.0 - dustOpticalDepth * 0.88;

    // faint warm dust-edge reddening along the rift border
    float dustEdgeReddening = dustOpticalDepth * (1.0 - dustOpticalDepth) * 4.0 * bandCoreProfile;

    // combine halo, star-cloud ridges, and core bulge modulated by dust extinction
    float outerGlow = bandOuterHalo * (0.28 + 0.55 * billowShape);
    float cloudGlow = bandCoreProfile * (0.38 + 0.92 * billowShape) + galacticCore * 0.7;
    float attenuatedGlow = (outerGlow * 0.65 + cloudGlow) * dustTransmission;

    // multi-zone color gradient from cool indigo halo to pale blue-white clouds and warm core
    float coreMixWeight = clamp(galacticCore * 1.25 + bandCoreProfile * billowShape * 0.28, 0.0, 1.0);
    float bandMixWeight = clamp(bandCoreProfile * 1.15 + billowShape * 0.35, 0.0, 1.0);
    vec3 galacticColor = mix(haloColor, color, bandMixWeight);
    galacticColor = mix(galacticColor, coreColor, coreMixWeight * 0.82);
    galacticColor = mix(galacticColor, dustColor, clamp(dustEdgeReddening * 0.38, 0.0, 0.45));

    // high-frequency 3D star-dust concentrated in bright ridges and occluded by dust
    float starMask = smoothstep(0.08, 0.85, cloudGlow) * dustTransmission;
    float mediumStars = computeStarLayer3D(unitDirection * 220.0 + seedOffset, 0.985, 1.8, 1.0);
    float fineStars = computeStarLayer3D(unitDirection * 420.0 + seedOffset * 1.7, 0.99, 2.6, 0.9);
    float starField = (mediumStars * 0.9 + fineStars * 0.65) * starMask;

    vec3 finalColor = galacticColor * (0.85 + 0.35 * billowShape) + mix(color, coreColor, coreMixWeight * 0.5) * starField * 1.15;

    // glow opacity follows post-processing setting while dust occlusion stays independent
    float glowAlpha = clamp((attenuatedGlow * 0.72 + starField * 0.85) * opacity, 0.0, 1.0);
    float dustAlpha = clamp(dustOpticalDepth * 0.88, 0.0, 0.92);

    // composite star-cloud glow over dark dust lanes for normal alpha blending
    float combinedAlpha = clamp(1.0 - (1.0 - dustAlpha) * (1.0 - glowAlpha), 0.0, 1.0);
    vec3 compositedRgb = (spaceColor * dustAlpha * (1.0 - glowAlpha) + finalColor * glowAlpha) / max(combinedAlpha, 0.0001);

    gl_FragColor = vec4(compositedRgb, combinedAlpha);
  }
`;

/**
 * Selects the Milky Way shader opacity for the current post-processing state
 *
 * @param postProcessingEnabled - Whether screen-space post-processing is active
 */
export function getMilkyWayOpacity(postProcessingEnabled: boolean): number {
  // use lower opacity when EffectComposer applies linear-to-sRGB encoding
  return postProcessingEnabled
    ? BACKGROUND_MILKY_WAY_OPACITY.high
    : BACKGROUND_MILKY_WAY_OPACITY.low;
}

/**
 * Selects the fBM octave count for the Milky Way shader based on detail level
 *
 * @param detailLevel - Active graphics detail preset
 */
export function getMilkyWayNoiseOctaves(detailLevel: 'low' | 'medium' | 'high'): number {
  // reduce noise octaves on lower detail levels to save fragment shader work
  return detailLevel === 'high' ? 5 : 3;
}

/**
 * Converts J2000 right ascension and declination in degrees to a unit direction vector
 *
 * Matches the coordinate convention used by sphericalToCartesian in use-background-effects.
 *
 * @param rightAscensionDegrees - J2000 right ascension in degrees
 * @param declinationDegrees - J2000 declination in degrees
 */
function j2000ToUnitVector(rightAscensionDegrees: number, declinationDegrees: number): Vector3 {
  const longitudeRadians = (rightAscensionDegrees * Math.PI) / 180;
  const latitudeRadians = (declinationDegrees * Math.PI) / 180;
  const cosineLatitude = Math.cos(latitudeRadians);
  return new Vector3(
    cosineLatitude * Math.sin(longitudeRadians),
    Math.sin(latitudeRadians),
    -cosineLatitude * Math.cos(longitudeRadians),
  ).normalize();
}

/**
 * Computes the fixed Euler rotation aligning the Milky Way sphere to the J2000 galactic plane
 *
 * Aligns local +Y with the J2000 North Galactic Pole (RA 192.85948, Dec +27.12825)
 * and local -Z with the J2000 Galactic Center (Sagittarius A*, RA 266.405, Dec -28.936).
 */
export function getJ2000GalacticRotation(): Euler {
  const galacticNorthPole = j2000ToUnitVector(192.85948, 27.12825);
  const galacticCenter = j2000ToUnitVector(266.405, -28.936);

  // build orthonormal galactic basis with local -Z pointing toward Sagittarius A*
  const basisZAxis = galacticCenter.clone().negate();
  const basisXAxis = new Vector3().crossVectors(galacticNorthPole, basisZAxis).normalize();
  const basisYAxis = new Vector3().crossVectors(basisZAxis, basisXAxis).normalize();

  const basisMatrix = new Matrix4().makeBasis(basisXAxis, basisYAxis, basisZAxis);
  return new Euler().setFromRotationMatrix(basisMatrix);
}

const MILKY_WAY_ASTRONOMICAL_SEED = new Vector3(11.4, 27.8, 5.2);
const MILKY_WAY_CORE_DIRECTION = new Vector3(0, 0, -1);

/**
 * MilkyWay component
 *
 * Renders a seamless 360-degree galactic band aligned to the J2000 galactic plane
 * with 3D fBM star clouds, Great Rift dark dust occlusion, a warm-to-cool gradient,
 * and fine cloud-concentrated star-dust.
 */
export function MilkyWay() {
  const materialRef = useRef<ShaderMaterial>(null);
  const detailLevel = useGameStore((state) => state.settings.detailLevel);
  const postProcessingEnabled = useGameStore((state) => state.settings.postProcessing);
  const { bgApp, envMilkyWay, envMilkyWayCore, envMilkyWayHalo, envMilkyWayDust } =
    useThemeColors();

  const currentOpacity = getMilkyWayOpacity(postProcessingEnabled);
  const currentOctaves = getMilkyWayNoiseOctaves(detailLevel);

  // align the sphere once to the real J2000 galactic plane; skyRotation moves the whole dome
  const galacticRotation = useMemo(() => getJ2000GalacticRotation(), []);

  // keep uniform object identity stable so setting toggles mutate in place
  const uniforms = useMemo(() => {
    const initialSettings = useGameStore.getState().settings;
    return {
      opacity: { value: getMilkyWayOpacity(initialSettings.postProcessing) },
      color: { value: envMilkyWay },
      coreColor: { value: envMilkyWayCore },
      haloColor: { value: envMilkyWayHalo },
      dustColor: { value: envMilkyWayDust },
      spaceColor: { value: bgApp },
      seedOffset: { value: MILKY_WAY_ASTRONOMICAL_SEED },
      coreDirection: { value: MILKY_WAY_CORE_DIRECTION },
      octaves: { value: getMilkyWayNoiseOctaves(initialSettings.detailLevel) },
      time: { value: 0 },
    };
  }, [bgApp, envMilkyWay, envMilkyWayCore, envMilkyWayHalo, envMilkyWayDust]);

  // sync opacity and noise octaves in place when settings change live
  useEffect(() => {
    if (materialRef.current?.uniforms) {
      materialRef.current.uniforms.opacity.value = currentOpacity;
      materialRef.current.uniforms.octaves.value = currentOctaves;
    }
  }, [currentOpacity, currentOctaves]);

  useFrame(() => {
    if (materialRef.current?.uniforms?.time) {
      materialRef.current.uniforms.time.value = performance.now() / 1000;
    }
  });

  // explicit negative render order keeps the Milky Way behind foreground transparents at high camera zoom
  return (
    <mesh
      rotation={galacticRotation}
      layers={1}
      renderOrder={BACKGROUND_RENDER_ORDER_MILKYWAY}
      frustumCulled={false}
    >
      <sphereGeometry args={[BACKGROUND_SPHERE_RADIUS_MILKYWAY, 64, 32]} />
      <shaderMaterial
        ref={materialRef}
        transparent
        depthWrite={false}
        blending={NormalBlending}
        side={BackSide}
        vertexShader={vertexShader}
        fragmentShader={fragmentShader}
        uniforms={uniforms}
      />
    </mesh>
  );
}
