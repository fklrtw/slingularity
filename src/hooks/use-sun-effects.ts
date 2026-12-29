import { useFrame } from '@react-three/fiber';
import type { Scale } from 'chroma-js';
import type React from 'react';
import { useRef } from 'react';
import type { MeshBasicMaterial } from 'three';
import { Color, MathUtils, type Mesh, type PointLight, ShaderMaterial } from 'three';
import { APP_SUN_POS } from '../app.config';
import type { SystemRefData } from '../entities/solar-system';
import { SUN_CORE_SIZE, SUN_GLOW_LAYERS, SUN_LIGHT } from '../entities/sun.config';
import { useGameStore } from '../store';

/**
 * Returns the color of the sun based on its expansion percentage (0-100)
 */
export function getSunColor(percent: number, sunColorScale: Scale): string {
  return sunColorScale(Math.min(100, Math.max(0, percent)) / 100).hex();
}

/**
 * Properties for the useSunEffects hook.
 */
export interface UseSunEffectsProps {
  lightRef: React.RefObject<PointLight | null>;
  coreRef: React.RefObject<Mesh | null>;
  glowRefs: React.RefObject<(Mesh | null)[]>;
  sunColorScale: Scale;
  systemRef?: React.RefObject<SystemRefData>;
}

/**
 * Manages the visual state and growth presentation of the central sun
 *
 * It syncs the authoritative sunRadius (interpolated per frame from `systemRef` when available,
 * falling back to the store) to the 3d model scale and point light distance, updates procedural
 * shader uniforms (time/color), and handles expansion-based color transitions.
 * @param props - hook properties including geometry refs, color scale, and optional system ref
 */
export function useSunEffects({
  lightRef,
  coreRef,
  glowRefs,
  sunColorScale,
  systemRef,
}: UseSunEffectsProps) {
  const visualRadiusRef = useRef<number>(0);
  const resetCounter = useGameStore((s) => s.resetCounter);
  const prevResetCounterRef = useRef(resetCounter);

  useFrame((_state, delta) => {
    // pause sun visuals if menu is open
    if (useGameStore.getState().settingsMenuOpen || useGameStore.getState().creditsMenuOpen) {
      return;
    }

    // Access store directly to avoid re-renders
    const {
      sunRadius: storeSunRadius,
      lastPlanetDist,
      sunRemnant,
      sunStatus,
      portalPosition,
      isPortalInitialized,
    } = useGameStore.getState();

    // prefer live interpolated sunRadius from the non-reactive holder so growth stays smooth at full FPS
    const systemData = systemRef?.current;
    const telemetry = systemData?.highFrequencyTelemetry;
    let sunRadius = storeSunRadius;
    if (telemetry) {
      const liveSunRadius = telemetry.sunRadius;
      const physicsAlpha = systemData.physicsAlpha ?? 1;
      if (
        systemData.isFixedTimestepDriven &&
        typeof telemetry.previousSunRadius === 'number' &&
        physicsAlpha < 1
      ) {
        sunRadius = MathUtils.lerp(telemetry.previousSunRadius, liveSunRadius, physicsAlpha);
      } else {
        sunRadius = liveSunRadius;
      }
    }

    // Reset visual radius instantly on level change or game reset
    if (resetCounter !== prevResetCounterRef.current) {
      visualRadiusRef.current = sunRadius;
      prevResetCounterRef.current = resetCounter;
    }

    let targetRadius = sunRadius;
    if (sunStatus === 'remnant' && sunRemnant) {
      if (sunRemnant === 'white-dwarf') {
        targetRadius = SUN_CORE_SIZE * 0.2;
      } else if (sunRemnant === 'neutron-star') {
        targetRadius = SUN_CORE_SIZE * 0.05;
      } else if (sunRemnant === 'black-hole') {
        targetRadius = SUN_CORE_SIZE * 0.1;
      }
    }

    if (visualRadiusRef.current === 0) {
      visualRadiusRef.current = targetRadius;
    } else if (
      sunStatus === 'collapsing' ||
      sunStatus === 'remnant' ||
      sunStatus === 'supernova_flash'
    ) {
      const isSupernova = sunStatus === 'supernova_flash';
      const lerpSpeed = isSupernova ? 15.0 : sunStatus === 'remnant' ? 5.0 : 15.0;
      visualRadiusRef.current = MathUtils.lerp(
        visualRadiusRef.current,
        targetRadius,
        delta * lerpSpeed,
      );
    } else {
      // Direct sync for expansion phases to prevent visual lag
      visualRadiusRef.current = targetRadius;
    }

    const displayRadius = visualRadiusRef.current;

    // scale sun color against the portal's live distance from the sun when initialized
    const activePortalPosition =
      (systemData?.portalPosition?.lengthSq() ?? 0) > 0
        ? systemData?.portalPosition
        : portalPosition;
    const livePortalDistance =
      isPortalInitialized && activePortalPosition
        ? activePortalPosition.distanceTo(APP_SUN_POS)
        : 0;
    const effectivePortalDistance = livePortalDistance > 0 ? livePortalDistance : lastPlanetDist;
    const percent = Math.min(100, (sunRadius / effectivePortalDistance) * 100);
    let colorHex = getSunColor(percent, sunColorScale);

    if (sunStatus === 'supernova_flash') {
      colorHex = '#ffffff';
    } else if (sunStatus === 'remnant' && sunRemnant) {
      if (sunRemnant === 'white-dwarf') {
        colorHex = '#ffffff';
      } else if (sunRemnant === 'neutron-star') {
        colorHex = '#cc00ff';
      } else if (sunRemnant === 'black-hole') {
        colorHex = '#000000';
      }
    }

    const threeColor = new Color(colorHex);
    const time = performance.now() / 1000;

    // update point light
    if (lightRef.current) {
      lightRef.current.color.copy(threeColor);
      lightRef.current.distance = SUN_LIGHT.distance;

      let intensity = SUN_LIGHT.intensity;
      if (sunStatus === 'supernova_flash') {
        intensity = SUN_LIGHT.intensity * 10.0;
      } else if (sunStatus === 'remnant') {
        intensity = SUN_LIGHT.intensity * 0.05;
        if (sunRemnant === 'black-hole') {
          intensity = SUN_LIGHT.intensity * 0.01;
        }
      }
      lightRef.current.intensity = intensity;

      if (lightRef.current.shadow) {
        lightRef.current.shadow.radius = displayRadius;
      }
    }

    // update central core mesh
    if (coreRef.current) {
      coreRef.current.scale.set(displayRadius, displayRadius, displayRadius);
      if (coreRef.current.material instanceof ShaderMaterial) {
        coreRef.current.material.uniforms.uColor.value.copy(threeColor);
        coreRef.current.material.uniforms.time.value = time;
      } else if (coreRef.current.material && 'color' in coreRef.current.material) {
        (coreRef.current.material as MeshBasicMaterial).color.copy(threeColor);
      }
    }

    // update outer glow layers
    const layers = glowRefs.current;
    layers.forEach((mesh, i) => {
      if (!mesh) {
        return;
      }
      const layerConfig = SUN_GLOW_LAYERS[i] || SUN_GLOW_LAYERS[0];
      const scale = displayRadius * (layerConfig.size / SUN_CORE_SIZE);
      mesh.scale.set(scale, scale, scale);

      let glowColor = threeColor;
      if (sunStatus === 'supernova_flash') {
        glowColor = new Color('#ffffff');
      } else if (sunStatus === 'remnant' && sunRemnant) {
        if (sunRemnant === 'white-dwarf') {
          glowColor = new Color('#aaddff');
        } else if (sunRemnant === 'neutron-star') {
          glowColor = new Color('#aa00ff');
        } else if (sunRemnant === 'black-hole') {
          glowColor = new Color('#330055');
        }
      }

      if (mesh.material instanceof ShaderMaterial) {
        mesh.material.uniforms.uColor.value.copy(glowColor);
        mesh.material.uniforms.time.value = time;
      } else if ('color' in mesh.material) {
        (mesh.material as MeshBasicMaterial).color.copy(glowColor);
      }
    });
  });
}
