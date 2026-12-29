import type React from 'react';
import type { Mesh, Vector3 } from 'three';
import type { SystemRefData } from '../entities/solar-system';
import { useDemoPlayer } from './use-demo-player';
import { useSpaceshipEffects } from './use-spaceship-effects';
import { useSpaceshipPhysics } from './use-spaceship-physics';

/**
 * Properties for the useSpaceshipSimulation hook.
 */
export interface UseSpaceshipSimulationProps {
  initialPosition: Vector3;
  initialVelocity: Vector3;
  initialOrbitDirection: number;
  systemRef: React.RefObject<SystemRefData>;
  spaceshipRef: React.RefObject<Mesh | null>;
  resetCounter: number;
}

/**
 * Custom hook to handle spaceship physics, state synchronization, and simulation.
 * Delegates to specialized hooks for physics and visual effects.
 */
export function useSpaceshipSimulation(props: UseSpaceshipSimulationProps) {
  const {
    posRef,
    prevPosRef,
    velRef,
    orbitAngleRef,
    orbitDirectionRef,
    capturedSpeedRef,
    currentOrbitRadiusRef,
    entrySpeedRef,
    entryRadiusRef,
    triggerBoostRef,
  } = useSpaceshipPhysics(props);

  useDemoPlayer({
    positionRef: posRef,
    velocityRef: velRef,
    orbitAngleRef,
    orbitDirectionRef,
    capturedSpeedRef,
    currentOrbitRadiusRef,
    entrySpeedRef,
    entryRadiusRef,
    systemRef: props.systemRef,
    resetCounter: props.resetCounter,
  });

  const {
    shockwaveRef,
    spaceshipMeshRef,
    trailRef,
    laserPoints,
    boostIntensityRef,
    boostEventCounterRef,
    boostPlumesGroupRef,
    boostPlumeOuterMaterialRef,
    boostPlumeInnerMaterialRef,
  } = useSpaceshipEffects({
    posRef,
    prevPosRef,
    velRef,
    systemRef: props.systemRef,
    spaceshipRef: props.spaceshipRef,
    currentOrbitRadiusRef,
    triggerBoostRef,
    resetCounter: props.resetCounter,
  });

  return {
    shockwaveRef,
    spaceshipMeshRef,
    laserPoints,
    trailRef,
    boostIntensityRef,
    boostEventCounterRef,
    boostPlumesGroupRef,
    boostPlumeOuterMaterialRef,
    boostPlumeInnerMaterialRef,
  };
}
